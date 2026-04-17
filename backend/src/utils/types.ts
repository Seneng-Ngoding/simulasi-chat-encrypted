export type UserRole = "user" | "hacker";

export interface UserRecord {
  id: string;
  username: string;
  role: UserRole;
  passwordHash: string;
  salt: string;
  createdAt: string;
  /** Kunci publik X25519 (raw 32 byte, base64). Tanpa private key — hanya di klien. */
  publicKey: string;
  /** Blob AES-GCM opak: label kontak per peer; hanya klien yang mendekripsi. */
  encryptedContactBook?: string | null;
}

export interface AuthRequestBody {
  username?: string;
  password?: string;
  role?: string;
  /** Base64 raw 32-byte X25519 public key (wajib untuk E2EE). */
  publicKey?: string;
}

export interface PublicUser {
  id: string;
  username: string;
  role: UserRole;
  createdAt: string;
  publicKey: string;
}
