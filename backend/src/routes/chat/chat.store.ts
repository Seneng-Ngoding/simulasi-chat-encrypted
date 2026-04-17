import crypto from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { readUsers } from "../../utils/general";
import type { StoredChatMessage } from "./chat.types";

const CHAT_MESSAGES_PATH = path.resolve(
  process.cwd(),
  "data",
  "chat-messages.json",
);

let writeQueue: Promise<void> = Promise.resolve();

function enqueueWrite(fn: () => Promise<void>): Promise<void> {
  const next = writeQueue.then(fn);
  writeQueue = next.catch(() => {
    /* error handled by caller */
  });
  return next;
}

async function ensureChatMessagesFile(): Promise<void> {
  const dir = path.dirname(CHAT_MESSAGES_PATH);
  await mkdir(dir, { recursive: true });
  try {
    await readFile(CHAT_MESSAGES_PATH, "utf8");
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code !== "ENOENT") {
      throw error;
    }
    await writeFile(CHAT_MESSAGES_PATH, "[]", "utf8");
  }
}

export function makeRoomId(userIdA: string, userIdB: string): string {
  return [userIdA, userIdB].sort().join("::");
}

/** Parse `roomId` dari `makeRoomId` menjadi dua UUID. */
export function parseRoomParticipants(roomId: string): [string, string] | null {
  const parts = roomId.split("::");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return null;
  }
  return [parts[0], parts[1]];
}

function isNewerMessage(a: StoredChatMessage, b: StoredChatMessage): boolean {
  const t = a.sentAt.localeCompare(b.sentAt);
  if (t !== 0) {
    return t > 0;
  }
  return a.id.localeCompare(b.id) > 0;
}

/** Ringkasan room untuk mode hacker (mengintip percakapan orang lain). */
export type ObservedRoomSummary = {
  roomId: string;
  participantA: string;
  participantB: string;
  participantAUsername: string;
  participantBUsername: string;
  lastSentAt: string;
  messageCount: number;
};

/**
 * Semua room yang punya minimal satu pesan, dengan metadata untuk UI hacker.
 * Isi pesan tetap ciphertext (E2EE).
 */
export async function listObservedRoomsForHacker(): Promise<ObservedRoomSummary[]> {
  const all = await readAllMessages();
  const users = await readUsers();
  const nameById = new Map(users.map((u) => [u.id, u.username]));

  const byRoom = new Map<string, { count: number; last: StoredChatMessage }>();

  for (const m of all) {
    const cur = byRoom.get(m.roomId);
    if (!cur) {
      byRoom.set(m.roomId, { count: 1, last: m });
    } else {
      cur.count += 1;
      if (isNewerMessage(m, cur.last)) {
        cur.last = m;
      }
    }
  }

  const out: ObservedRoomSummary[] = [];
  for (const [roomId, agg] of byRoom) {
    const pair = parseRoomParticipants(roomId);
    if (!pair) {
      continue;
    }
    const [a, b] = pair;
    out.push({
      roomId,
      participantA: a,
      participantB: b,
      participantAUsername: nameById.get(a) ?? "?",
      participantBUsername: nameById.get(b) ?? "?",
      lastSentAt: agg.last.sentAt,
      messageCount: agg.count,
    });
  }

  out.sort((x, y) => y.lastSentAt.localeCompare(x.lastSentAt));
  return out;
}

export async function readAllMessages(): Promise<StoredChatMessage[]> {
  await ensureChatMessagesFile();
  const raw = await readFile(CHAT_MESSAGES_PATH, "utf8");
  if (!raw.trim()) {
    return [];
  }
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) {
    return [];
  }
  return parsed as StoredChatMessage[];
}

export async function appendMessage(
  record: Omit<StoredChatMessage, "id">,
): Promise<StoredChatMessage> {
  const message: StoredChatMessage = {
    ...record,
    id: crypto.randomUUID(),
  };

  await enqueueWrite(async () => {
    const all = await readAllMessages();
    all.push(message);
    await writeFile(
      CHAT_MESSAGES_PATH,
      JSON.stringify(all, null, 2),
      "utf8",
    );
  });

  return message;
}

export async function getMessagesByRoomId(
  roomId: string,
): Promise<StoredChatMessage[]> {
  const all = await readAllMessages();
  return all
    .filter((m) => m.roomId === roomId)
    .sort((a, b) => a.sentAt.localeCompare(b.sentAt));
}

/** Ringkasan untuk sidebar — server tidak membaca isi E2EE. */
export function previewTextFromStored(_m: StoredChatMessage): string {
  return "[Pesan terenkripsi]";
}

/**
 * Untuk setiap peer: pesan terakhir di room viewer↔peer (satu pass file pesan).
 */
export async function getLastChatByPeerForViewer(
  viewerId: string,
  peerIds: string[],
): Promise<
  Record<string, { preview: string; sentAt: string; messageId: string }>
> {
  if (peerIds.length === 0) {
    return {};
  }
  const all = await readAllMessages();
  const newestByRoom = new Map<string, StoredChatMessage>();
  for (const m of all) {
    const cur = newestByRoom.get(m.roomId);
    if (!cur || isNewerMessage(m, cur)) {
      newestByRoom.set(m.roomId, m);
    }
  }
  const out: Record<string, { preview: string; sentAt: string; messageId: string }> =
    {};
  for (const peerId of peerIds) {
    const roomId = makeRoomId(viewerId, peerId);
    const last = newestByRoom.get(roomId);
    if (last) {
      out[peerId] = {
        preview: previewTextFromStored(last),
        sentAt: last.sentAt,
        messageId: last.id,
      };
    }
  }
  return out;
}
