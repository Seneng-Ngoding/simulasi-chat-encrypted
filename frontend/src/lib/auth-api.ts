export const USER_STORAGE_KEY = "simulasi-chat-user";

export type UserRole = "user" | "hacker";

export type PublicUser = {
  id: string;
  username: string;
  role: UserRole;
  createdAt: string;
  /** X25519 raw public key (base64) — aman dibagi; bukan private key. */
  publicKey: string;
};

const getApiBase = () =>
  (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://127.0.0.1:3001").replace(
    /\/$/,
    "",
  );

async function parseJson(response: Response): Promise<{ message?: string }> {
  try {
    return (await response.json()) as { message?: string };
  } catch {
    return {};
  }
}

export async function registerAccount(payload: {
  username: string;
  password: string;
  role: UserRole;
  publicKey: string;
}): Promise<{ user: PublicUser }> {
  const response = await fetch(`${getApiBase()}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await parseJson(response)) as {
    message?: string;
    user?: PublicUser;
  };
  if (!response.ok) {
    throw new Error(data.message ?? "Registrasi gagal");
  }
  if (!data.user) {
    throw new Error("Respons server tidak valid");
  }
  return { user: data.user };
}

export async function loginAccount(payload: {
  username: string;
  password: string;
}): Promise<{ user: PublicUser }> {
  const response = await fetch(`${getApiBase()}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await parseJson(response)) as {
    message?: string;
    user?: PublicUser;
  };
  if (!response.ok) {
    throw new Error(data.message ?? "Login gagal");
  }
  if (!data.user) {
    throw new Error("Respons server tidak valid");
  }
  return { user: data.user };
}

export async function logoutAccount(userId: string): Promise<void> {
  const response = await fetch(`${getApiBase()}/auth/logout`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId }),
  });
  const data = (await parseJson(response)) as { message?: string };
  if (!response.ok) {
    throw new Error(data.message ?? "Logout gagal");
  }
}

export async function fetchEncryptedContactBook(
  userId: string,
): Promise<string | null> {
  const response = await fetch(
    `${getApiBase()}/auth/contact-book?userId=${encodeURIComponent(userId)}`,
  );
  const data = (await parseJson(response)) as {
    message?: string;
    encryptedContactBook?: string | null;
  };
  if (!response.ok) {
    throw new Error(data.message ?? "Gagal memuat buku kontak");
  }
  return data.encryptedContactBook ?? null;
}

export async function putEncryptedContactBook(
  userId: string,
  encryptedContactBook: string | null,
): Promise<void> {
  const response = await fetch(`${getApiBase()}/auth/contact-book`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId, encryptedContactBook }),
  });
  const data = (await parseJson(response)) as { message?: string };
  if (!response.ok) {
    throw new Error(data.message ?? "Gagal menyimpan buku kontak");
  }
}
