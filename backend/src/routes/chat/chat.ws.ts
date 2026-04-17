import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import type { Server as HttpServer } from "node:http";
import { markConversationReadIfValid } from "./chat.read";
import { appendMessage, makeRoomId } from "./chat.store";
import {
  broadcastObservedChatToHackers,
  ChatHub,
  findPublicUserById,
  isHacker,
  listContactsWithPresence,
  userIdExists,
} from "./chat.service";
import type { PublicUser } from "../../utils/types";
import type {
  ClientToServerMessage,
  E2eeEnvelope,
  ServerChatRelayMessage,
  ServerErrorMessage,
} from "./chat.types";

const MAX_E2EE_CIPHERTEXT_BYTES = 10 * 1024 * 1024;

const allowedOrigins = new Set([
  "http://localhost:3000",
  "http://127.0.0.1:3000",
]);

type RequestWithChatUser = IncomingMessage & { chatUser?: PublicUser };

function parseUserIdFromUrl(request: IncomingMessage): string | null {
  const host = request.headers.host ?? "localhost";
  const proto = "http";
  const url = new URL(request.url ?? "/", `${proto}://${host}`);
  const userId = url.searchParams.get("userId");
  if (!userId || userId.trim() === "") {
    return null;
  }
  return userId.trim();
}

function sendError(ws: WebSocket, message: string, code?: string): void {
  const payload: ServerErrorMessage = { type: "error", message, code };
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function decodeBase64Length(data: string): number | null {
  const t = data.trim();
  if (t === "") {
    return null;
  }
  try {
    return Buffer.from(t, "base64").length;
  } catch {
    return null;
  }
}

function isValidE2eeEnvelope(env: unknown): env is E2eeEnvelope {
  if (typeof env !== "object" || env === null) {
    return false;
  }
  const o = env as Record<string, unknown>;
  if (o.v !== 1 && o.v !== 2) {
    return false;
  }
  const nonce = typeof o.nonce === "string" ? o.nonce : "";
  const ciphertext = typeof o.ciphertext === "string" ? o.ciphertext : "";
  const nonceLen = decodeBase64Length(nonce);
  const ctLen = decodeBase64Length(ciphertext);
  if (nonceLen !== 12) {
    return false;
  }
  if (ctLen === null || ctLen < 1 || ctLen > MAX_E2EE_CIPHERTEXT_BYTES) {
    return false;
  }
  if (o.v === 1) {
    const hkdfSalt = typeof o.hkdfSalt === "string" ? o.hkdfSalt : "";
    const saltLen = decodeBase64Length(hkdfSalt);
    if (saltLen === null || saltLen < 16 || saltLen > 64) {
      return false;
    }
    return true;
  }
  const roomId = typeof o.roomId === "string" ? o.roomId.trim() : "";
  if (!roomId || !roomId.includes("::")) {
    return false;
  }
  return true;
}

function isClientChatMessage(value: unknown): value is Extract<
  ClientToServerMessage,
  { type: "chat" }
> {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const o = value as Record<string, unknown>;
  if (o.type !== "chat" || typeof o.toUserId !== "string") {
    return false;
  }
  return isValidE2eeEnvelope(o.e2ee);
}

function isClientReadMessage(value: unknown): value is { type: "read"; peerUserId: string } {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const o = value as Record<string, unknown>;
  return o.type === "read" && typeof o.peerUserId === "string";
}

export function attachChatWebSocket(server: HttpServer): ChatHub {
  const hub = new ChatHub();

  const wss = new WebSocketServer({
    noServer: true,
  });

  server.on(
    "upgrade",
    (request: IncomingMessage, socket: Duplex, head: Buffer) => {
      const host = request.headers.host ?? "localhost";
      const url = new URL(request.url ?? "/", `http://${host}`);
      if (url.pathname !== "/chat") {
        return;
      }

      const origin = request.headers.origin;
      if (origin && !allowedOrigins.has(origin)) {
        socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
        socket.destroy();
        return;
      }

      void (async () => {
        const userId = parseUserIdFromUrl(request);
        if (!userId) {
          socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
          socket.destroy();
          return;
        }

        const user = await findPublicUserById(userId);
        if (!user) {
          socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
          socket.destroy();
          return;
        }

        (request as RequestWithChatUser).chatUser = user;

        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit("connection", ws, request);
        });
      })().catch(() => {
        try {
          socket.write("HTTP/1.1 500 Internal Server Error\r\n\r\n");
        } catch {
          /* ignore */
        }
        socket.destroy();
      });
    },
  );

  wss.on("connection", (ws: WebSocket, request: IncomingMessage) => {
    const user = (request as RequestWithChatUser).chatUser;
    if (!user) {
      ws.close(1011, "missing user context");
      return;
    }

    hub.register(user.id, ws);
    ws.send(
      JSON.stringify({
        type: "connected",
        user,
      }),
    );

    void (async () => {
      const contacts = await listContactsWithPresence(user.id, hub);
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: "directory_snapshot",
            contacts,
          }),
        );
      }
      hub.broadcastJson(
        { type: "presence", event: "online", user },
        { exceptUserId: user.id },
      );
    })();

    let disconnected = false;
    const onDisconnect = () => {
      if (disconnected) {
        return;
      }
      disconnected = true;
      hub.broadcastJson(
        { type: "presence", event: "offline", userId: user.id },
        { exceptUserId: user.id },
      );
      hub.unregister(user.id, ws);
    };

    ws.on("message", (raw) => {
      void (async () => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw.toString());
        } catch {
          sendError(ws, "body must be valid JSON");
          return;
        }

        if (isClientReadMessage(parsed)) {
          if (await isHacker(user.id)) {
            sendError(ws, "Akun hacker tidak menandai percakapan dibaca", "hacker_forbidden");
            return;
          }
          const peerUserId = parsed.peerUserId.trim();
          if (!peerUserId) {
            sendError(ws, "peerUserId is required", "invalid_read");
            return;
          }
          const { ok } = await markConversationReadIfValid(hub, user.id, peerUserId);
          if (!ok) {
            sendError(ws, "cannot mark conversation read", "read_failed");
          }
          return;
        }

        if (!isClientChatMessage(parsed)) {
          sendError(ws, "unknown or invalid message shape", "invalid_message");
          return;
        }

        if (await isHacker(user.id)) {
          sendError(ws, "Akun hacker tidak dapat mengirim pesan chat", "hacker_forbidden");
          return;
        }

        const toUserId = parsed.toUserId.trim();
        if (!toUserId) {
          sendError(ws, "toUserId is required", "invalid_recipient");
          return;
        }

        if (toUserId === user.id) {
          sendError(ws, "cannot send chat to yourself", "self_send");
          return;
        }

        const recipientExists = await userIdExists(toUserId);
        if (!recipientExists) {
          sendError(ws, "recipient not found", "unknown_recipient");
          return;
        }

        const sentAt = new Date().toISOString();
        const roomId = makeRoomId(user.id, toUserId);
        if (parsed.e2ee.v === 2 && parsed.e2ee.roomId !== roomId) {
          sendError(ws, "roomId tidak sesuai peserta chat", "invalid_room_id");
          return;
        }
        const saved = await appendMessage({
          roomId,
          fromUserId: user.id,
          fromUsername: user.username,
          toUserId,
          sentAt,
          e2ee: parsed.e2ee,
        });

        const relay: ServerChatRelayMessage = {
          type: "chat",
          messageId: saved.id,
          fromUserId: user.id,
          fromUsername: user.username,
          sentAt,
          e2ee: saved.e2ee,
        };

        hub.sendJson(user.id, {
          type: "chat_ack",
          messageId: saved.id,
          toUserId,
          sentAt: saved.sentAt,
        });

        const delivered = hub.sendJson(toUserId, relay);
        if (!delivered) {
          sendError(
            ws,
            "recipient is offline",
            "recipient_offline",
          );
        }
        void broadcastObservedChatToHackers(hub, saved);
      })().catch(() => {
        sendError(ws, "failed to process message", "internal");
      });
    });

    ws.on("close", onDisconnect);

    ws.on("error", onDisconnect);
  });

  return hub;
}
