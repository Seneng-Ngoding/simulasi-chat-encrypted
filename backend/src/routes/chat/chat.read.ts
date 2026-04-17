import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { readUsers } from "../../utils/general";
import { makeRoomId, readAllMessages } from "./chat.store";
import type { ChatHub } from "./chat.service";
import { getUserRole, userIdExists } from "./chat.service";
import type { StoredChatMessage } from "./chat.types";

const READ_STATE_PATH = path.resolve(
  process.cwd(),
  "data",
  "chat-read-state.json",
);

export interface ReadStateRow {
  roomId: string;
  /** Pengguna yang membaca (menerima pesan dari lawan). */
  readerUserId: string;
  /** ID pesan terakhir dari lawan yang sudah dibaca `readerUserId`. */
  lastReadIncomingMessageId: string | null;
}

let writeQueue: Promise<void> = Promise.resolve();

function enqueueWrite(fn: () => Promise<void>): Promise<void> {
  const next = writeQueue.then(fn);
  writeQueue = next.catch(() => {
    /* handled by caller */
  });
  return next;
}

async function ensureReadStateFile(): Promise<void> {
  const dir = path.dirname(READ_STATE_PATH);
  await mkdir(dir, { recursive: true });
  try {
    await readFile(READ_STATE_PATH, "utf8");
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code !== "ENOENT") {
      throw error;
    }
    await writeFile(READ_STATE_PATH, "[]", "utf8");
  }
}

async function readAllRows(): Promise<ReadStateRow[]> {
  await ensureReadStateFile();
  const raw = await readFile(READ_STATE_PATH, "utf8");
  if (!raw.trim()) {
    return [];
  }
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) {
    return [];
  }
  return parsed as ReadStateRow[];
}

async function writeAllRows(rows: ReadStateRow[]): Promise<void> {
  await writeFile(READ_STATE_PATH, JSON.stringify(rows, null, 2), "utf8");
}

function rowKey(roomId: string, readerUserId: string): string {
  return `${roomId}::${readerUserId}`;
}

export async function getLastReadIncoming(
  roomId: string,
  readerUserId: string,
): Promise<string | null> {
  const rows = await readAllRows();
  const row = rows.find(
    (r) => r.roomId === roomId && r.readerUserId === readerUserId,
  );
  return row?.lastReadIncomingMessageId ?? null;
}

export async function setLastReadIncoming(
  roomId: string,
  readerUserId: string,
  messageId: string | null,
): Promise<void> {
  await enqueueWrite(async () => {
    const rows = await readAllRows();
    const key = rowKey(roomId, readerUserId);
    const idx = rows.findIndex(
      (r) => rowKey(r.roomId, r.readerUserId) === key,
    );
    if (messageId === null) {
      if (idx !== -1) {
        rows.splice(idx, 1);
      }
    } else if (idx === -1) {
      rows.push({ roomId, readerUserId, lastReadIncomingMessageId: messageId });
    } else {
      rows[idx] = {
        ...rows[idx],
        lastReadIncomingMessageId: messageId,
      };
    }
    await writeAllRows(rows);
  });
}

function sortIncoming(a: StoredChatMessage, b: StoredChatMessage): number {
  const t = a.sentAt.localeCompare(b.sentAt);
  if (t !== 0) {
    return t;
  }
  return a.id.localeCompare(b.id);
}

function incomingFromPeer(
  roomId: string,
  peerUserId: string,
  readerUserId: string,
  all: StoredChatMessage[],
): StoredChatMessage[] {
  return all
    .filter(
      (m) =>
        m.roomId === roomId &&
        m.fromUserId === peerUserId &&
        m.toUserId === readerUserId,
    )
    .sort(sortIncoming);
}

export async function countUnreadFromPeer(
  roomId: string,
  readerUserId: string,
  peerUserId: string,
): Promise<number> {
  const all = await readAllMessages();
  const incoming = incomingFromPeer(roomId, peerUserId, readerUserId, all);
  if (incoming.length === 0) {
    return 0;
  }
  const lastReadId = await getLastReadIncoming(roomId, readerUserId);
  if (!lastReadId) {
    return incoming.length;
  }
  const idx = incoming.findIndex((m) => m.id === lastReadId);
  if (idx === -1) {
    return incoming.length;
  }
  return Math.max(0, incoming.length - idx - 1);
}

/** Setelah `readerUserId` membaca semua pesan masuk terbaru dari `peerUserId`. Mengirim receipt ke pengirim jika ada. */
export async function markReadLatestFromPeer(
  hub: ChatHub,
  roomId: string,
  readerUserId: string,
  peerUserId: string,
): Promise<{ lastReadMessageId: string; lastReadSentAt: string } | null> {
  const all = await readAllMessages();
  const incoming = incomingFromPeer(roomId, peerUserId, readerUserId, all);
  if (incoming.length === 0) {
    return null;
  }
  const latest = incoming[incoming.length - 1];
  await setLastReadIncoming(roomId, readerUserId, latest.id);

  hub.sendJson(peerUserId, {
    type: "read_receipt",
    roomId,
    readByUserId: readerUserId,
    lastReadMessageId: latest.id,
    lastReadSentAt: latest.sentAt,
  });

  return { lastReadMessageId: latest.id, lastReadSentAt: latest.sentAt };
}

export async function getUnreadCountsForUser(
  viewerId: string,
): Promise<Record<string, number>> {
  const role = await getUserRole(viewerId);
  if (role === "hacker") {
    return {};
  }
  const users = await readUsers();
  const counts: Record<string, number> = {};
  for (const u of users) {
    if (u.id === viewerId) {
      continue;
    }
    if (role === "user" && u.role === "hacker") {
      continue;
    }
    const roomId = makeRoomId(viewerId, u.id);
    counts[u.id] = await countUnreadFromPeer(roomId, viewerId, u.id);
  }
  return counts;
}

/** Untuk tiap peer P: batas terakhir pesan dari *saya* yang sudah dibaca P (reader = P). */
export async function getMyMessagesReadStatusByPeer(
  myUserId: string,
): Promise<
  Record<string, { lastReadMessageId: string; lastReadSentAt: string } | null>
> {
  const myRole = await getUserRole(myUserId);
  if (myRole === "hacker") {
    return {};
  }
  const users = await readUsers();
  const all = await readAllMessages();
  const out: Record<
    string,
    { lastReadMessageId: string; lastReadSentAt: string } | null
  > = {};

  for (const u of users) {
    if (u.id === myUserId) {
      continue;
    }
    if (myRole === "user" && u.role === "hacker") {
      continue;
    }
    const roomId = makeRoomId(myUserId, u.id);
    const lastId = await getLastReadIncoming(roomId, u.id);
    if (!lastId) {
      out[u.id] = null;
      continue;
    }
    const msg = all.find((m) => m.id === lastId);
    if (!msg || msg.fromUserId !== myUserId) {
      out[u.id] = null;
      continue;
    }
    out[u.id] = {
      lastReadMessageId: msg.id,
      lastReadSentAt: msg.sentAt,
    };
  }
  return out;
}

/** Validasi UUID, lalu tandai dibaca; mengirim `read_receipt` ke lawan jika ada pesan. */
export async function markConversationReadIfValid(
  hub: ChatHub,
  readerUserId: string,
  peerUserId: string,
): Promise<{
  ok: boolean;
  result: { lastReadMessageId: string; lastReadSentAt: string } | null;
}> {
  if (readerUserId === peerUserId) {
    return { ok: false, result: null };
  }
  const [a, b] = await Promise.all([
    userIdExists(readerUserId),
    userIdExists(peerUserId),
  ]);
  if (!a || !b) {
    return { ok: false, result: null };
  }
  const readerRole = await getUserRole(readerUserId);
  if (readerRole === "hacker") {
    return { ok: false, result: null };
  }
  const roomId = makeRoomId(readerUserId, peerUserId);
  const result = await markReadLatestFromPeer(hub, roomId, readerUserId, peerUserId);
  return { ok: true, result };
}
