import crypto from "node:crypto";
import {
  hashPassword,
  normalizeUsername,
  readUsers,
  writeUsers,
} from "../../utils/general";
import {
  type PublicUser,
  type UserRecord,
  type UserRole,
} from "../../utils/types";

export class AuthError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = "AuthError";
    this.statusCode = statusCode;
  }
}

/** Validasi kunci publik X25519 (raw 32 byte) sebagai base64 standar. */
export function assertValidX25519PublicKeyBase64(publicKey: string): void {
  const trimmed = publicKey.trim();
  if (trimmed === "") {
    throw new AuthError("publicKey is required for end-to-end encryption", 400);
  }
  let buf: Buffer;
  try {
    buf = Buffer.from(trimmed, "base64");
  } catch {
    throw new AuthError("publicKey must be valid base64", 400);
  }
  if (buf.length !== 32) {
    throw new AuthError("publicKey must be 32 bytes (X25519 raw) encoded as base64", 400);
  }
}

function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    createdAt: user.createdAt,
    publicKey: user.publicKey,
  };
}

export async function registerUser(
  username: string,
  password: string,
  role: UserRole,
  publicKey: string,
): Promise<PublicUser> {
  assertValidX25519PublicKeyBase64(publicKey);
  const normalizedUsername = normalizeUsername(username);
  const users = await readUsers();
  const isAlreadyRegistered = users.some(
    (user) => user.username === normalizedUsername,
  );

  if (isAlreadyRegistered) {
    throw new AuthError("username already exists", 409);
  }

  const salt = crypto.randomBytes(16).toString("hex");
  const passwordHash = await hashPassword(password, salt);
  const user: UserRecord = {
    id: crypto.randomUUID(),
    username: normalizedUsername,
    role,
    passwordHash,
    salt,
    createdAt: new Date().toISOString(),
    publicKey: publicKey.trim(),
    encryptedContactBook: null,
  };

  users.push(user);
  await writeUsers(users);

  return toPublicUser(user);
}

export async function loginUser(
  username: string,
  password: string,
): Promise<PublicUser> {
  const normalizedUsername = normalizeUsername(username);
  const users = await readUsers();
  const user = users.find((item) => item.username === normalizedUsername);

  if (!user) {
    throw new AuthError("invalid username or password", 401);
  }

  const incomingPasswordHash = await hashPassword(password, user.salt);
  const isPasswordValid = crypto.timingSafeEqual(
    Buffer.from(incomingPasswordHash, "hex"),
    Buffer.from(user.passwordHash, "hex"),
  );

  if (!isPasswordValid) {
    throw new AuthError("invalid username or password", 401);
  }

  return toPublicUser(user);
}

export async function getEncryptedContactBook(
  userId: string,
): Promise<string | null> {
  const users = await readUsers();
  const u = users.find((x) => x.id === userId);
  if (!u) {
    return null;
  }
  return u.encryptedContactBook ?? null;
}

export async function setEncryptedContactBook(
  userId: string,
  encryptedContactBook: string | null,
): Promise<void> {
  const users = await readUsers();
  const idx = users.findIndex((x) => x.id === userId);
  if (idx === -1) {
    throw new AuthError("user not found", 404);
  }
  users[idx] = {
    ...users[idx],
    encryptedContactBook,
  };
  await writeUsers(users);
}
