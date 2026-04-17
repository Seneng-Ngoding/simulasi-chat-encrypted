import crypto from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { type UserRecord } from "./types";

const scryptAsync = promisify(crypto.scrypt);
const USERS_FILE_PATH = path.resolve(process.cwd(), "data", "users.json");

async function ensureUsersFile(): Promise<void> {
  const dataDirectory = path.dirname(USERS_FILE_PATH);
  await mkdir(dataDirectory, { recursive: true });

  try {
    await readFile(USERS_FILE_PATH, "utf8");
  } catch (error) {
    const fileNotFoundError = error as NodeJS.ErrnoException;
    if (fileNotFoundError.code !== "ENOENT") {
      throw error;
    }

    await writeFile(USERS_FILE_PATH, "[]", "utf8");
  }
}

export async function readUsers(): Promise<UserRecord[]> {
  await ensureUsersFile();
  const fileContent = await readFile(USERS_FILE_PATH, "utf8");

  if (!fileContent.trim()) {
    return [];
  }

  return JSON.parse(fileContent) as UserRecord[];
}

export async function writeUsers(users: UserRecord[]): Promise<void> {
  const payload = JSON.stringify(users, null, 2);
  await writeFile(USERS_FILE_PATH, payload, "utf8");
}

export async function hashPassword(
  password: string,
  salt: string,
): Promise<string> {
  const derivedKey = (await scryptAsync(password, salt, 64)) as Buffer;
  return derivedKey.toString("hex");
}

export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}
