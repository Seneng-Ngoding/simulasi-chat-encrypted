import type { PublicUser, UserRole } from "../../utils/types";

/**
 * Envelope E2EE: ECDH statis X25519 (kunci jangka panjang) + HKDF + AES-256-GCM.
 * Pengirim dan penerima mendapat shared secret yang sama; server tidak memegang plaintext.
 */
export interface E2eeEnvelopeV1 {
  v: 1;
  /** Salt HKDF-SHA-256, base64 */
  hkdfSalt: string;
  /** Nonce AES-GCM, base64 */
  nonce: string;
  /** Ciphertext + tag, base64 */
  ciphertext: string;
}

export interface E2eeEnvelopeV2 {
  v: 2;
  /** Room ID terurut `<uuid>::<uuid>` untuk kunci simetris per-room. */
  roomId: string;
  /** Nonce AES-GCM, base64 */
  nonce: string;
  /** Ciphertext + tag, base64 */
  ciphertext: string;
}

export type E2eeEnvelope = E2eeEnvelopeV1 | E2eeEnvelopeV2;

/** Pesan dari klien ke server (hanya ciphertext). */
export interface ClientChatMessage {
  type: "chat";
  toUserId: string;
  e2ee: E2eeEnvelope;
}

/** Klien menandai percakapan dengan peer sudah dibaca (sama efeknya dengan POST /chat/read). */
export interface ClientReadMessage {
  type: "read";
  peerUserId: string;
}

export type ClientToServerMessage = ClientChatMessage | ClientReadMessage;

/** Pesan dari server ke klien */
export interface ServerConnectedMessage {
  type: "connected";
  user: PublicUser;
}

export interface ServerChatRelayMessage {
  type: "chat";
  /** ID persisten di `chat-messages.json`. */
  messageId: string;
  fromUserId: string;
  fromUsername: string;
  sentAt: string;
  e2ee: E2eeEnvelope;
}

/** Echo ke pengirim agar ID pesan selaras dengan server (read receipt / dedup). */
export interface ServerChatAckMessage {
  type: "chat_ack";
  messageId: string;
  toUserId: string;
  sentAt: string;
}

export interface ServerReadReceiptMessage {
  type: "read_receipt";
  roomId: string;
  readByUserId: string;
  lastReadMessageId: string;
  lastReadSentAt: string;
}

export interface ServerErrorMessage {
  type: "error";
  message: string;
  code?: string;
}

export interface ServerDirectorySnapshotMessage {
  type: "directory_snapshot";
  contacts: Array<{
    id: string;
    username: string;
    role: UserRole;
    createdAt: string;
    publicKey: string;
    online: boolean;
    lastChat: { preview: string; sentAt: string; messageId: string } | null;
  }>;
}

export interface ServerPresenceMessage {
  type: "presence";
  event: "online" | "offline";
  user?: PublicUser;
  userId?: string;
}

export interface ServerDirectoryUserRegisteredMessage {
  type: "directory";
  event: "user_registered";
  user: PublicUser;
}

/** Push ke klien ber-role hacker: ciphertext room 1:1 (bukan relay ke peserta). */
export interface ServerObservedChatMessage {
  type: "observed_chat";
  roomId: string;
  participantA: string;
  participantB: string;
  participantAUsername: string;
  participantBUsername: string;
  toUserId: string;
  messageId: string;
  fromUserId: string;
  fromUsername: string;
  sentAt: string;
  e2ee: E2eeEnvelope;
}

export type ServerToClientMessage =
  | ServerConnectedMessage
  | ServerChatRelayMessage
  | ServerChatAckMessage
  | ServerReadReceiptMessage
  | ServerErrorMessage
  | ServerDirectorySnapshotMessage
  | ServerPresenceMessage
  | ServerDirectoryUserRegisteredMessage
  | ServerObservedChatMessage;

/** Pesan tersimpan di data/chat-messages.json */
export interface StoredChatMessage {
  id: string;
  roomId: string;
  fromUserId: string;
  fromUsername: string;
  toUserId: string;
  sentAt: string;
  e2ee: E2eeEnvelope;
}
