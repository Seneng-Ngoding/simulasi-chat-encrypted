import { readUsers } from "../../utils/general";
import type { PublicUser, UserRole } from "../../utils/types";
import { WebSocket } from "ws";
import {
  getLastChatByPeerForViewer,
  parseRoomParticipants,
} from "./chat.store";
import type { StoredChatMessage } from "./chat.types";

/** Pratinjau pesan terakhir di room 1:1 dengan kontak (untuk sidebar). */
export type LastChatSummary = {
  preview: string;
  sentAt: string;
  messageId: string;
} | null;

export type ContactWithPresence = PublicUser & {
  online: boolean;
  lastChat: LastChatSummary;
};

export async function findPublicUserById(
  id: string,
): Promise<PublicUser | null> {
  const users = await readUsers();
  const record = users.find((u) => u.id === id);
  if (!record) {
    return null;
  }
  return {
    id: record.id,
    username: record.username,
    role: record.role,
    createdAt: record.createdAt,
    publicKey: record.publicKey,
  };
}

export async function userIdExists(userId: string): Promise<boolean> {
  const users = await readUsers();
  return users.some((u) => u.id === userId);
}

export async function getUserRole(userId: string): Promise<UserRole | null> {
  const users = await readUsers();
  return users.find((u) => u.id === userId)?.role ?? null;
}

export async function isHacker(userId: string): Promise<boolean> {
  const role = await getUserRole(userId);
  return role === "hacker";
}

/**
 * Daftar kontak untuk sidebar:
 * - User biasa: tidak melihat akun ber-role hacker.
 * - Hacker: tidak punya daftar kontak klasik (kosong); mereka memakai endpoint observed-rooms.
 */
export async function listContactsWithPresence(
  viewerId: string,
  hub: ChatHub,
): Promise<ContactWithPresence[]> {
  const users = await readUsers();
  const viewer = users.find((u) => u.id === viewerId);
  if (!viewer) {
    return [];
  }

  if (viewer.role === "hacker") {
    return [];
  }

  let others = users.filter((u) => u.id !== viewerId);
  others = others.filter((u) => u.role !== "hacker");

  const peerIds = others.map((u) => u.id);
  const lastByPeer = await getLastChatByPeerForViewer(viewerId, peerIds);
  return others.map((u) => ({
    id: u.id,
    username: u.username,
    role: u.role,
    createdAt: u.createdAt,
    publicKey: u.publicKey,
    online: hub.isOnline(u.id),
    lastChat: lastByPeer[u.id] ?? null,
  }));
}

export class ChatHub {
  private readonly sockets = new Map<string, WebSocket>();

  register(userId: string, socket: WebSocket): void {
    const previous = this.sockets.get(userId);
    if (previous && previous !== socket) {
      try {
        previous.close(4000, "replaced by new connection");
      } catch {
        /* ignore */
      }
    }
    this.sockets.set(userId, socket);
  }

  unregister(userId: string, socket: WebSocket): void {
    if (this.sockets.get(userId) === socket) {
      this.sockets.delete(userId);
    }
  }

  /** Tutup koneksi chat pengguna (mis. saat logout) agar presence menjadi offline. */
  disconnectUser(userId: string): boolean {
    const ws = this.sockets.get(userId);
    if (!ws) {
      return false;
    }
    if (ws.readyState !== WebSocket.OPEN) {
      this.sockets.delete(userId);
      return false;
    }
    try {
      ws.close(4001, "logout");
    } catch {
      return false;
    }
    return true;
  }

  isOnline(userId: string): boolean {
    const ws = this.sockets.get(userId);
    return ws !== undefined && ws.readyState === WebSocket.OPEN;
  }

  sendJson(userId: string, payload: unknown): boolean {
    const ws = this.sockets.get(userId);
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    ws.send(JSON.stringify(payload));
    return true;
  }

  getOnlineUserIds(): string[] {
    return [...this.sockets.keys()];
  }

  getOnlineCount(): number {
    return this.sockets.size;
  }

  broadcastJson(
    payload: unknown,
    options?: { exceptUserId?: string },
  ): void {
    const data = JSON.stringify(payload);
    const exceptUserId = options?.exceptUserId;
    for (const [userId, socket] of this.sockets) {
      if (exceptUserId !== undefined && userId === exceptUserId) {
        continue;
      }
      if (socket.readyState !== WebSocket.OPEN) {
        continue;
      }
      try {
        socket.send(data);
      } catch {
        /* ignore */
      }
    }
  }

  /** Kirim payload JSON hanya ke userId yang ada dalam daftar (koneksi aktif). */
  broadcastJsonToUserIds(userIds: Set<string>, payload: unknown): void {
    const data = JSON.stringify(payload);
    for (const [userId, socket] of this.sockets) {
      if (!userIds.has(userId)) {
        continue;
      }
      if (socket.readyState !== WebSocket.OPEN) {
        continue;
      }
      try {
        socket.send(data);
      } catch {
        /* ignore */
      }
    }
  }
}

/** Siarkan ciphertext ke semua hacker online (simulasi wiretap; tanpa plaintext). */
export async function broadcastObservedChatToHackers(
  hub: ChatHub,
  saved: StoredChatMessage,
): Promise<void> {
  const pair = parseRoomParticipants(saved.roomId);
  if (!pair) {
    return;
  }
  const [participantA, participantB] = pair;
  const users = await readUsers();
  const nameById = new Map(users.map((u) => [u.id, u.username]));
  const hackerIds = new Set(
    users.filter((u) => u.role === "hacker").map((u) => u.id),
  );
  if (hackerIds.size === 0) {
    return;
  }
  const payload = {
    type: "observed_chat" as const,
    roomId: saved.roomId,
    participantA,
    participantB,
    participantAUsername: nameById.get(participantA) ?? "?",
    participantBUsername: nameById.get(participantB) ?? "?",
    toUserId: saved.toUserId,
    messageId: saved.id,
    fromUserId: saved.fromUserId,
    fromUsername: saved.fromUsername,
    sentAt: saved.sentAt,
    e2ee: saved.e2ee,
  };
  for (const hid of hub.getOnlineUserIds()) {
    if (hackerIds.has(hid)) {
      hub.sendJson(hid, payload);
    }
  }
}
