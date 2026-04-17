import { Router, type Request, type Response } from "express";
import {
  encryptedBlobUpload,
  imageUpload,
} from "./chat.image";
import {
  getMyMessagesReadStatusByPeer,
  getUnreadCountsForUser,
  markConversationReadIfValid,
} from "./chat.read";
import {
  getMessagesByRoomId,
  listObservedRoomsForHacker,
  makeRoomId,
} from "./chat.store";
import {
  type ChatHub,
  findPublicUserById,
  isHacker,
  listContactsWithPresence,
  userIdExists,
} from "./chat.service";

export function createChatRouter(hub: ChatHub) {
  const router = Router();

  router.get("/status", (_request: Request, response: Response) => {
    response.json({
      websocketPath: "/chat",
      websocketQuery: { userId: "UUID pengguna dari data/users.json (wajib)" },
      messagesEndpoint:
        "GET /chat/messages?userId=<uuid>&withUserId=<uuid-peer> — riwayat 1:1 (E2EE ciphertext)",
      logoutEndpoint:
        "POST /auth/logout — body JSON { userId } memutus WebSocket chat (offline)",
      contactsEndpoint:
        "GET /chat/contacts?userId=<uuid> — daftar kontak + online + lastChat + publicKey",
      contactBookEndpoints:
        "GET/PUT /auth/contact-book — blob kontak terenkripsi (hanya klien yang mendekripsi)",
      unreadEndpoint:
        "GET /chat/unread?userId=<uuid> — jumlah pesan belum dibaca per peer",
      readStatusEndpoint:
        "GET /chat/read-status?userId=<uuid> — pesan terakhir dari saya yang dibaca tiap peer",
      readPostEndpoint:
        "POST /chat/read — body { userId, withUserId } tandai percakapan dibaca + kirim receipt WS",
      uploadEndpoint:
        "POST /chat/upload?userId=<uuid> — multipart field image (legacy / tidak dipakai E2EE)",
      uploadEncryptedEndpoint:
        "POST /chat/upload-encrypted?userId=<uuid> — multipart field file (application/octet-stream), simpan .enc.bin",
      hackerObservedRooms:
        "GET /chat/hacker/observed-rooms?userId=<hacker-uuid> — daftar room (metadata saja; ciphertext)",
      hackerObserveMessages:
        "GET /chat/hacker/messages?userId=<hacker-uuid>&participantA=<uuid>&participantB=<uuid> — isi ciphertext antar dua user",
      storageFile: "data/chat-messages.json",
      onlineCount: hub.getOnlineCount(),
      onlineUserIds: hub.getOnlineUserIds(),
    });
  });

  router.get("/messages", async (request: Request, response: Response) => {
    const userId =
      typeof request.query.userId === "string" ? request.query.userId.trim() : "";
    const withUserId =
      typeof request.query.withUserId === "string"
        ? request.query.withUserId.trim()
        : "";

    if (!userId || !withUserId) {
      response.status(400).json({
        message: "userId and withUserId query parameters are required",
      });
      return;
    }

    if (userId === withUserId) {
      response.status(400).json({
        message: "withUserId must be different from userId",
      });
      return;
    }

    const [viewerOk, peerOk] = await Promise.all([
      userIdExists(userId),
      userIdExists(withUserId),
    ]);

    if (!viewerOk || !peerOk) {
      response.status(404).json({ message: "user not found" });
      return;
    }

    const roomId = makeRoomId(userId, withUserId);
    const messages = await getMessagesByRoomId(roomId);
    response.json({ roomId, messages });
  });

  /** Hacker: daftar semua room yang punya pesan (tanpa dekripsi). */
  router.get("/hacker/observed-rooms", async (request: Request, response: Response) => {
    const userId =
      typeof request.query.userId === "string" ? request.query.userId.trim() : "";
    if (!userId) {
      response.status(400).json({ message: "userId query parameter is required" });
      return;
    }
    if (!(await userIdExists(userId))) {
      response.status(404).json({ message: "user not found" });
      return;
    }
    if (!(await isHacker(userId))) {
      response.status(403).json({ message: "hacker role required" });
      return;
    }
    const rooms = await listObservedRoomsForHacker();
    response.json({ rooms });
  });

  /** Hacker: baca riwayat ciphertext untuk room antara dua partisipan (bukan room hacker↔korban). */
  router.get("/hacker/messages", async (request: Request, response: Response) => {
    const userId =
      typeof request.query.userId === "string" ? request.query.userId.trim() : "";
    const participantA =
      typeof request.query.participantA === "string" ? request.query.participantA.trim() : "";
    const participantB =
      typeof request.query.participantB === "string" ? request.query.participantB.trim() : "";

    if (!userId || !participantA || !participantB) {
      response.status(400).json({
        message: "userId, participantA, and participantB query parameters are required",
      });
      return;
    }
    if (participantA === participantB) {
      response.status(400).json({ message: "participants must be distinct" });
      return;
    }
    if (!(await userIdExists(userId))) {
      response.status(404).json({ message: "user not found" });
      return;
    }
    if (!(await isHacker(userId))) {
      response.status(403).json({ message: "hacker role required" });
      return;
    }
    const [existsA, existsB] = await Promise.all([
      userIdExists(participantA),
      userIdExists(participantB),
    ]);
    if (!existsA || !existsB) {
      response.status(404).json({ message: "participant not found" });
      return;
    }

    const roomId = makeRoomId(participantA, participantB);
    const messages = await getMessagesByRoomId(roomId);
    response.json({ roomId, participantA, participantB, messages });
  });

  router.get("/contacts", async (request: Request, response: Response) => {
    const userId =
      typeof request.query.userId === "string" ? request.query.userId.trim() : "";

    if (!userId) {
      response.status(400).json({ message: "userId query parameter is required" });
      return;
    }

    const exists = await userIdExists(userId);
    if (!exists) {
      response.status(404).json({ message: "user not found" });
      return;
    }

    const contacts = await listContactsWithPresence(userId, hub);
    response.json({ contacts });
  });

  router.get("/public-user", async (request: Request, response: Response) => {
    const userId =
      typeof request.query.userId === "string" ? request.query.userId.trim() : "";
    if (!userId) {
      response.status(400).json({ message: "userId query parameter is required" });
      return;
    }
    const user = await findPublicUserById(userId);
    if (!user) {
      response.status(404).json({ message: "user not found" });
      return;
    }
    response.json({ user });
  });

  router.get("/unread", async (request: Request, response: Response) => {
    const userId =
      typeof request.query.userId === "string" ? request.query.userId.trim() : "";

    if (!userId) {
      response.status(400).json({ message: "userId query parameter is required" });
      return;
    }

    const exists = await userIdExists(userId);
    if (!exists) {
      response.status(404).json({ message: "user not found" });
      return;
    }

    const counts = await getUnreadCountsForUser(userId);
    response.json({ counts });
  });

  router.get("/read-status", async (request: Request, response: Response) => {
    const userId =
      typeof request.query.userId === "string" ? request.query.userId.trim() : "";

    if (!userId) {
      response.status(400).json({ message: "userId query parameter is required" });
      return;
    }

    const exists = await userIdExists(userId);
    if (!exists) {
      response.status(404).json({ message: "user not found" });
      return;
    }

    const byPeer = await getMyMessagesReadStatusByPeer(userId);
    response.json({ byPeer });
  });

  router.post("/read", async (request: Request, response: Response) => {
    try {
      const { userId, withUserId } = request.body as {
        userId?: string;
        withUserId?: string;
      };

      if (!userId || typeof userId !== "string" || userId.trim() === "") {
        response.status(400).json({ message: "userId is required" });
        return;
      }
      if (!withUserId || typeof withUserId !== "string" || withUserId.trim() === "") {
        response.status(400).json({ message: "withUserId is required" });
        return;
      }

      const reader = userId.trim();
      const peer = withUserId.trim();

      const { ok, result } = await markConversationReadIfValid(hub, reader, peer);
      if (!ok) {
        response.status(404).json({ message: "user not found" });
        return;
      }

      response.status(200).json({
        message: "read",
        lastReadMessageId: result?.lastReadMessageId ?? null,
        lastReadSentAt: result?.lastReadSentAt ?? null,
      });
    } catch {
      response.status(500).json({ message: "internal server error" });
    }
  });

  router.post(
    "/upload",
    async (request: Request, response: Response, next) => {
      const userId =
        typeof request.query.userId === "string" ? request.query.userId.trim() : "";

      if (!userId) {
        response.status(400).json({ message: "userId query parameter is required" });
        return;
      }

      const exists = await userIdExists(userId);
      if (!exists) {
        response.status(404).json({ message: "user not found" });
        return;
      }
      if (await isHacker(userId)) {
        response.status(403).json({ message: "Akun hacker tidak mengunggah media" });
        return;
      }

      next();
    },
    (request: Request, response: Response, next) => {
      imageUpload.single("image")(request, response, (err: unknown) => {
        if (err) {
          const message = err instanceof Error ? err.message : "upload failed";
          response.status(400).json({ message });
          return;
        }
        next();
      });
    },
    (request: Request, response: Response) => {
      const file = request.file;
      if (!file) {
        response.status(400).json({ message: "image file is required (field: image)" });
        return;
      }
      response.status(201).json({ imageUrl: `/uploads/${file.filename}` });
    },
  );

  router.post(
    "/upload-encrypted",
    async (request: Request, response: Response, next) => {
      const userId =
        typeof request.query.userId === "string" ? request.query.userId.trim() : "";

      if (!userId) {
        response.status(400).json({ message: "userId query parameter is required" });
        return;
      }

      const exists = await userIdExists(userId);
      if (!exists) {
        response.status(404).json({ message: "user not found" });
        return;
      }
      if (await isHacker(userId)) {
        response.status(403).json({ message: "Akun hacker tidak mengunggah media" });
        return;
      }

      next();
    },
    (request: Request, response: Response, next) => {
      encryptedBlobUpload.single("file")(request, response, (err: unknown) => {
        if (err) {
          const message = err instanceof Error ? err.message : "upload failed";
          response.status(400).json({ message });
          return;
        }
        next();
      });
    },
    (request: Request, response: Response) => {
      const file = request.file;
      if (!file) {
        response.status(400).json({
          message: "encrypted file is required (field: file, type application/octet-stream)",
        });
        return;
      }
      response.status(201).json({ imageUrl: `/uploads/${file.filename}` });
    },
  );

  return router;
}
