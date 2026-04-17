/**
 * E2EE: ECDH statis X25519 + HKDF-SHA-256 + AES-256-GCM.
 * Shared secret sama untuk kedua pihak dalam room 1:1; private key hanya di klien.
 */

const HKDF_MSG_INFO = new TextEncoder().encode("simulasi-chat-e2ee-msg-v1");
const CONTACT_INFO = new TextEncoder().encode("simulasi-chat-contact-book-v1");

/** Kunci localStorage untuk PKCS8 private key X25519 per user. */
export function e2eePrivateKeyStorageKey(userId: string): string {
  return `simulasi-e2ee-pkcs8-${userId}`;
}

function toB64(buf: ArrayBuffer | Uint8Array): string {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < u8.length; i++) {
    s += String.fromCharCode(u8[i]);
  }
  return btoa(s);
}

function fromB64(b64: string): Uint8Array {
  const bin = atob(b64.trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function randomBytes(n: number): Uint8Array {
  const u = new Uint8Array(n);
  crypto.getRandomValues(u);
  return u;
}

function asIv(u: Uint8Array): BufferSource {
  return u as BufferSource;
}

function asBuf(u: Uint8Array): BufferSource {
  return u as BufferSource;
}

export async function generateIdentityKeyPair(): Promise<{
  publicKeyB64: string;
  privateKeyPkcs8B64: string;
}> {
  const pair = (await crypto.subtle.generateKey({ name: "X25519" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const pubRaw = await crypto.subtle.exportKey("raw", pair.publicKey);
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
  return {
    publicKeyB64: toB64(pubRaw),
    privateKeyPkcs8B64: toB64(pkcs8),
  };
}

async function importX25519PublicFromRawB64(b64: string): Promise<CryptoKey> {
  const raw = fromB64(b64);
  if (raw.length !== 32) {
    throw new Error("Kunci publik peer tidak valid");
  }
  return crypto.subtle.importKey(
    "raw",
    asIv(raw),
    { name: "X25519" },
    false,
    [],
  );
}

export async function importIdentityPrivateFromPkcs8B64(
  pkcs8B64: string,
): Promise<CryptoKey> {
  const pkcs8 = fromB64(pkcs8B64);
  return crypto.subtle.importKey(
    "pkcs8",
    asIv(pkcs8),
    { name: "X25519" },
    true,
    ["deriveBits"],
  );
}

/** Kunci AES pesan dari ECDH(privat sendiri, publik pihak lain) + HKDF. */
async function deriveStaticMessageKey(
  ownPrivate: CryptoKey,
  otherPartyPublicB64: string,
  hkdfSalt: Uint8Array,
): Promise<CryptoKey> {
  const otherPub = await importX25519PublicFromRawB64(otherPartyPublicB64);
  const shared = await crypto.subtle.deriveBits(
    { name: "X25519", public: otherPub },
    ownPrivate,
    256,
  );
  const ikm = await crypto.subtle.importKey(
    "raw",
    shared,
    { name: "HKDF" },
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: asIv(hkdfSalt),
      info: HKDF_MSG_INFO,
    },
    ikm,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export type ChatInnerWire = {
  t?: string;
  i?: string;
  in?: string;
};

export type E2eeEnvelopeWireV1 = {
  v: 1;
  hkdfSalt: string;
  nonce: string;
  ciphertext: string;
};

export type E2eeEnvelopeWireV2 = {
  v: 2;
  roomId: string;
  nonce: string;
  ciphertext: string;
};

export type E2eeEnvelopeWire = E2eeEnvelopeWireV1 | E2eeEnvelopeWireV2;

async function deriveRoomKeyMaterial(
  ownPrivate: CryptoKey,
  otherPartyPublicB64: string,
  roomId: string,
): Promise<Uint8Array> {
  const otherPub = await importX25519PublicFromRawB64(otherPartyPublicB64);
  const shared = await crypto.subtle.deriveBits(
    { name: "X25519", public: otherPub },
    ownPrivate,
    256,
  );
  const roomBytes = new TextEncoder().encode(roomId);
  const merged = new Uint8Array(shared.byteLength + roomBytes.byteLength);
  merged.set(new Uint8Array(shared), 0);
  merged.set(roomBytes, shared.byteLength);
  const digest = await crypto.subtle.digest("SHA-256", merged as BufferSource);
  return new Uint8Array(digest);
}

async function importAesKeyFromRaw(rawKey: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    rawKey as BufferSource,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function deriveRoomPrivateKeyB64(
  ownPrivateKeyPkcs8B64: string,
  otherPartyPublicB64: string,
  roomId: string,
): Promise<string> {
  const ownPrivate = await importIdentityPrivateFromPkcs8B64(ownPrivateKeyPkcs8B64);
  const keyRaw = await deriveRoomKeyMaterial(ownPrivate, otherPartyPublicB64, roomId);
  return toB64(keyRaw);
}

export async function encryptChatForPeerComplete(
  ownPrivateKeyPkcs8B64: string,
  recipientPublicKeyB64: string,
  roomId: string,
  currentUserId: string,
  opts: { text?: string; imageFile?: File | null },
  uploadEncrypted: (
    userId: string,
    blob: Blob,
  ) => Promise<{ imageUrl: string }>,
): Promise<E2eeEnvelopeWire> {
  const ownPrivate = await importIdentityPrivateFromPkcs8B64(ownPrivateKeyPkcs8B64);
  const roomKeyRaw = await deriveRoomKeyMaterial(ownPrivate, recipientPublicKeyB64, roomId);
  const msgKey = await importAesKeyFromRaw(roomKeyRaw);

  const text = opts.text?.trim() ?? "";
  let inner: ChatInnerWire;

  if (opts.imageFile) {
    const buf = await opts.imageFile.arrayBuffer();
    const imgNonce = randomBytes(12);
    const imgCt = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: asIv(imgNonce) },
      msgKey,
      buf,
    );
    const { imageUrl } = await uploadEncrypted(
      currentUserId,
      new Blob([imgCt], { type: "application/octet-stream" }),
    );
    inner = {
      t: text || undefined,
      i: imageUrl,
      in: toB64(imgNonce),
    };
  } else {
    inner = { t: text || undefined };
  }

  if (!inner.t && !inner.i) {
    throw new Error("Pesan kosong");
  }

  const innerBytes = new TextEncoder().encode(JSON.stringify(inner));
  const msgNonce = randomBytes(12);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: asIv(msgNonce) },
    msgKey,
    innerBytes,
  );
  return {
    v: 2,
    roomId,
    nonce: toB64(msgNonce),
    ciphertext: toB64(ciphertext),
  };
}

export type DecryptedChatDisplay = {
  text: string;
  imageObjectUrl?: string;
};

async function decryptWithMessageKey(
  msgKey: CryptoKey,
  envelope: E2eeEnvelopeWire,
  fetchBinary: (publicPath: string) => Promise<ArrayBuffer>,
): Promise<DecryptedChatDisplay> {
  const msgNonce = fromB64(envelope.nonce);
  const ct = fromB64(envelope.ciphertext);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: asIv(msgNonce) },
    msgKey,
    asBuf(ct),
  );
  const inner = JSON.parse(new TextDecoder().decode(plain)) as ChatInnerWire;

  let imageObjectUrl: string | undefined;
  if (inner.i && inner.in) {
    const imgNonce = fromB64(inner.in);
    const fileBuf = await fetchBinary(inner.i);
    const imgPt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: asIv(imgNonce) },
      msgKey,
      fileBuf,
    );
    const mime = sniffImageMime(new Uint8Array(imgPt));
    imageObjectUrl = URL.createObjectURL(new Blob([imgPt], { type: mime }));
  }

  return {
    text: inner.t ?? "",
    imageObjectUrl,
  };
}

export async function decryptChatEnvelope(
  ownPrivateKeyPkcs8B64: string,
  otherPartyPublicKeyB64: string,
  envelope: E2eeEnvelopeWire,
  fetchBinary: (publicPath: string) => Promise<ArrayBuffer>,
): Promise<DecryptedChatDisplay> {
  const ownPrivate = await importIdentityPrivateFromPkcs8B64(ownPrivateKeyPkcs8B64);
  const msgKey =
    envelope.v === 1
      ? await deriveStaticMessageKey(
          ownPrivate,
          otherPartyPublicKeyB64,
          fromB64(envelope.hkdfSalt),
        )
      : await importAesKeyFromRaw(
          await deriveRoomKeyMaterial(ownPrivate, otherPartyPublicKeyB64, envelope.roomId),
        );
  return decryptWithMessageKey(msgKey, envelope, fetchBinary);
}

export async function decryptChatEnvelopeWithRoomPrivateKey(
  roomPrivateKeyB64: string,
  envelope: E2eeEnvelopeWire,
  fetchBinary: (publicPath: string) => Promise<ArrayBuffer>,
): Promise<DecryptedChatDisplay> {
  if (envelope.v !== 2) {
    throw new Error("Envelope versi ini memerlukan private key participant.");
  }
  const raw = fromB64(roomPrivateKeyB64);
  if (raw.length !== 32) {
    throw new Error("Room private key tidak valid.");
  }
  const msgKey = await importAesKeyFromRaw(raw);
  return decryptWithMessageKey(msgKey, envelope, fetchBinary);
}

function sniffImageMime(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46
  ) {
    return "image/webp";
  }
  return "application/octet-stream";
}

async function deriveContactBookAesKey(
  privateKeyPkcs8B64: string,
): Promise<CryptoKey> {
  const pkcs8 = fromB64(privateKeyPkcs8B64);
  const material = new Uint8Array(pkcs8.length + CONTACT_INFO.length);
  material.set(pkcs8, 0);
  material.set(CONTACT_INFO, pkcs8.length);
  const digest = await crypto.subtle.digest("SHA-256", asIv(material));
  return crypto.subtle.importKey(
    "raw",
    digest as BufferSource,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export type ContactLabels = Record<string, string>;

export async function encryptContactBook(
  privateKeyPkcs8B64: string,
  labels: ContactLabels,
): Promise<string> {
  const key = await deriveContactBookAesKey(privateKeyPkcs8B64);
  const nonce = randomBytes(12);
  const pt = new TextEncoder().encode(JSON.stringify({ v: 1, labels }));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: asIv(nonce) },
    key,
    pt,
  );
  const payload = {
    v: 1 as const,
    nonce: toB64(nonce),
    ciphertext: toB64(ct),
  };
  return toB64(new TextEncoder().encode(JSON.stringify(payload)));
}

export async function decryptContactBook(
  privateKeyPkcs8B64: string,
  blobB64: string,
): Promise<ContactLabels> {
  const raw = new TextDecoder().decode(fromB64(blobB64));
  const payload = JSON.parse(raw) as { v: number; nonce: string; ciphertext: string };
  if (payload.v !== 1) {
    return {};
  }
  const key = await deriveContactBookAesKey(privateKeyPkcs8B64);
  const nonce = fromB64(payload.nonce);
  const ct = fromB64(payload.ciphertext);
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: asIv(nonce) },
    key,
    asBuf(ct),
  );
  const inner = JSON.parse(new TextDecoder().decode(pt)) as {
    v: number;
    labels: ContactLabels;
  };
  return inner.labels ?? {};
}
