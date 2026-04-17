import type { PublicUser } from "./auth-api";
import type { E2eeEnvelopeWire } from "./e2ee-crypto";

const getApiBase = () =>
  (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://127.0.0.1:3001").replace(
    /\/$/,
    "",
  );

/** Selaras backend `ContactWithPresence`: pratinjau pesan terakhir per room 1:1. */
export type LastChatSummary = {
  preview: string;
  sentAt: string;
  messageId: string;
} | null;

export type ContactWithPresence = PublicUser & {
  online: boolean;
  lastChat: LastChatSummary;
};

/** Selaras dengan backend StoredChatMessage (hanya ciphertext). */
export type StoredChatMessage = {
  id: string;
  roomId: string;
  fromUserId: string;
  fromUsername: string;
  toUserId: string;
  sentAt: string;
  e2ee: E2eeEnvelopeWire;
};

export type ChatMessageView = {
  id: string;
  fromUserId: string;
  fromUsername: string;
  sentAt: string;
  isOwn: boolean;
  /** Teks terdekripsi untuk tampilan */
  text: string;
  /** Object URL gambar terdekripsi — revoke oleh pemilik */
  imageObjectUrl?: string;
  /** Pesan kita yang sudah dibaca lawan (dari read receipt). */
  readByPeer?: boolean;
  /** Gagal dekripsi (tampilan error) */
  decryptError?: string;
};

export async function fetchUnreadCounts(userId: string): Promise<Record<string, number>> {
  const response = await fetch(
    `${getApiBase()}/chat/unread?userId=${encodeURIComponent(userId)}`,
  );
  const data = (await response.json()) as {
    message?: string;
    counts?: Record<string, number>;
  };
  if (!response.ok) {
    throw new Error(data.message ?? "Gagal memuat unread");
  }
  return data.counts ?? {};
}

export type PeerReadStatus = {
  lastReadMessageId: string;
  lastReadSentAt: string;
} | null;

export async function fetchReadStatus(
  userId: string,
): Promise<Record<string, PeerReadStatus>> {
  const response = await fetch(
    `${getApiBase()}/chat/read-status?userId=${encodeURIComponent(userId)}`,
  );
  const data = (await response.json()) as {
    message?: string;
    byPeer?: Record<string, PeerReadStatus>;
  };
  if (!response.ok) {
    throw new Error(data.message ?? "Gagal memuat status baca");
  }
  return data.byPeer ?? {};
}

export async function postMarkRead(
  userId: string,
  withUserId: string,
): Promise<void> {
  const response = await fetch(`${getApiBase()}/chat/read`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId, withUserId }),
  });
  const data = (await response.json()) as { message?: string };
  if (!response.ok) {
    throw new Error(data.message ?? "Gagal menandai dibaca");
  }
}

export async function fetchContacts(userId: string): Promise<ContactWithPresence[]> {
  const response = await fetch(
    `${getApiBase()}/chat/contacts?userId=${encodeURIComponent(userId)}`,
  );
  const data = (await response.json()) as {
    message?: string;
    contacts?: ContactWithPresence[];
  };
  if (!response.ok) {
    throw new Error(data.message ?? "Gagal memuat kontak");
  }
  if (!data.contacts) {
    throw new Error("Respons kontak tidak valid");
  }
  return data.contacts;
}

export async function fetchPublicUser(userId: string): Promise<PublicUser> {
  const response = await fetch(
    `${getApiBase()}/chat/public-user?userId=${encodeURIComponent(userId)}`,
  );
  const data = (await response.json()) as { message?: string; user?: PublicUser };
  if (!response.ok) {
    throw new Error(data.message ?? "Gagal memuat pengguna");
  }
  if (!data.user) {
    throw new Error("Respons pengguna tidak valid");
  }
  return data.user;
}

export function getChatWebSocketUrl(userId: string): string {
  const base = getApiBase().replace(/^http/, "ws");
  return `${base}/chat?userId=${encodeURIComponent(userId)}`;
}

export async function fetchChatMessages(
  userId: string,
  withUserId: string,
): Promise<{ roomId: string; messages: StoredChatMessage[] }> {
  const params = new URLSearchParams({
    userId,
    withUserId,
  });
  const response = await fetch(`${getApiBase()}/chat/messages?${params.toString()}`);
  const data = (await response.json()) as {
    message?: string;
    roomId?: string;
    messages?: StoredChatMessage[];
  };
  if (!response.ok) {
    throw new Error(data.message ?? "Gagal memuat pesan");
  }
  if (!data.messages || !data.roomId) {
    throw new Error("Respons pesan tidak valid");
  }
  return { roomId: data.roomId, messages: data.messages };
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string): boolean {
  return UUID_RE.test(value.trim());
}

/** Selaras backend `makeRoomId` — urutkan UUID lalu gabung dengan `::`. */
export function makeRoomId(userIdA: string, userIdB: string): string {
  return [userIdA, userIdB].sort().join("::");
}

/** URL absolut untuk mengambil blob biner dari /uploads/... */
export function mediaUrl(publicPath: string): string {
  if (publicPath.startsWith("http://") || publicPath.startsWith("https://")) {
    return publicPath;
  }
  const base = getApiBase();
  const path = publicPath.startsWith("/") ? publicPath : `/${publicPath}`;
  return `${base}${path}`;
}

/** Selaras backend `ObservedRoomSummary` (mode hacker). */
export type ObservedRoomSummary = {
  roomId: string;
  participantA: string;
  participantB: string;
  participantAUsername: string;
  participantBUsername: string;
  lastSentAt: string;
  messageCount: number;
  /** Ringkas untuk sidebar; diisi dari WebSocket realtime */
  lastPreview?: string;
};

export async function fetchHackerObservedRooms(
  userId: string,
): Promise<ObservedRoomSummary[]> {
  const response = await fetch(
    `${getApiBase()}/chat/hacker/observed-rooms?userId=${encodeURIComponent(userId)}`,
  );
  const data = (await response.json()) as { message?: string; rooms?: ObservedRoomSummary[] };
  if (!response.ok) {
    throw new Error(data.message ?? "Gagal memuat daftar room");
  }
  return data.rooms ?? [];
}

export async function fetchHackerRoomMessages(
  hackerId: string,
  participantA: string,
  participantB: string,
): Promise<{ roomId: string; messages: StoredChatMessage[] }> {
  const params = new URLSearchParams({
    userId: hackerId,
    participantA,
    participantB,
  });
  const response = await fetch(`${getApiBase()}/chat/hacker/messages?${params.toString()}`);
  const data = (await response.json()) as {
    message?: string;
    roomId?: string;
    messages?: StoredChatMessage[];
  };
  if (!response.ok) {
    throw new Error(data.message ?? "Gagal memuat pesan");
  }
  if (!data.messages || !data.roomId) {
    throw new Error("Respons tidak valid");
  }
  return { roomId: data.roomId, messages: data.messages };
}

export async function uploadEncryptedBlob(
  userId: string,
  blob: Blob,
): Promise<{ imageUrl: string }> {
  const form = new FormData();
  form.append(
    "file",
    new File([blob], "cipher.enc.bin", { type: "application/octet-stream" }),
  );
  const response = await fetch(
    `${getApiBase()}/chat/upload-encrypted?userId=${encodeURIComponent(userId)}`,
    {
      method: "POST",
      body: form,
    },
  );
  let data: { message?: string; imageUrl?: string } = {};
  try {
    data = (await response.json()) as { message?: string; imageUrl?: string };
  } catch {
    /* ignore */
  }
  if (!response.ok) {
    throw new Error(data.message ?? "Gagal mengunggah berkas terenkripsi");
  }
  if (!data.imageUrl) {
    throw new Error("Respons unggah tidak valid");
  }
  return { imageUrl: data.imageUrl };
}
