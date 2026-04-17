import crypto from "node:crypto";
import { mkdirSync } from "node:fs";
import { access } from "node:fs/promises";
import path from "node:path";
import multer from "multer";

export const UPLOADS_PUBLIC_DIR = path.resolve(
  process.cwd(),
  "public",
  "uploads",
);

function extensionForMimetype(mimetype: string): string | null {
  const map: Record<string, string> = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/gif": ".gif",
    "image/webp": ".webp",
  };
  return map[mimetype] ?? null;
}

function buildFilename(mimetype: string): string | null {
  const ext = extensionForMimetype(mimetype);
  if (!ext) {
    return null;
  }
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, "0");
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const yyyy = String(now.getFullYear());
  const datePart = `${dd}${mm}${yyyy}`;
  return `${crypto.randomUUID()}_${datePart}${ext}`;
}

const maxBytes = 8 * 1024 * 1024;

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    mkdirSync(UPLOADS_PUBLIC_DIR, { recursive: true });
    cb(null, UPLOADS_PUBLIC_DIR);
  },
  filename: (_req, file, cb) => {
    const name = buildFilename(file.mimetype);
    if (!name) {
      cb(new Error("unsupported image type"), "");
      return;
    }
    cb(null, name);
  },
});

export const imageUpload = multer({
  storage,
  limits: { fileSize: maxBytes },
  fileFilter: (_req, file, cb) => {
    if (!file.mimetype.startsWith("image/") || !extensionForMimetype(file.mimetype)) {
      cb(new Error("only image/jpeg, png, gif, webp allowed"));
      return;
    }
    cb(null, true);
  },
});

/** Pastikan path aman dan file ada di folder uploads */
export async function isAllowedStoredImageUrl(
  imageUrl: string,
): Promise<boolean> {
  if (!imageUrl.startsWith("/uploads/")) {
    return false;
  }
  const base = path.basename(imageUrl);
  if (base.includes("..") || base.includes("/") || base === "" || base === ".") {
    return false;
  }
  const resolved = path.resolve(UPLOADS_PUBLIC_DIR, base);
  if (!resolved.startsWith(UPLOADS_PUBLIC_DIR)) {
    return false;
  }
  try {
    await access(resolved);
    return true;
  } catch {
    return false;
  }
}

/** File terenkripsi (blob opak) di /uploads — validasi path + keberadaan file. */
export async function isAllowedStoredEncryptedBlobUrl(
  publicPath: string,
): Promise<boolean> {
  return isAllowedStoredImageUrl(publicPath);
}

const maxEncryptedBytes = 12 * 1024 * 1024;

const encryptedStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    mkdirSync(UPLOADS_PUBLIC_DIR, { recursive: true });
    cb(null, UPLOADS_PUBLIC_DIR);
  },
  filename: (_req, _file, cb) => {
    cb(null, `${crypto.randomUUID()}.enc.bin`);
  },
});

/** Unggah ciphertext gambar (atau blob) — hanya `application/octet-stream`. */
export const encryptedBlobUpload = multer({
  storage: encryptedStorage,
  limits: { fileSize: maxEncryptedBytes },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype !== "application/octet-stream") {
      cb(new Error("only application/octet-stream allowed for encrypted upload"));
      return;
    }
    cb(null, true);
  },
});
