import { readUsers } from "../../utils/general";
import type { PublicUser } from "../../utils/types";
import type { ChatHub } from "./chat.service";

let hubInstance: ChatHub | null = null;

export function setPresenceChatHub(hub: ChatHub): void {
  hubInstance = hub;
}

/**
 * Pengguna baru: user biasa di-broadcast ke semua koneksi;
 * akun hacker hanya diumumkan ke sesama hacker (tidak muncul di daftar korban).
 */
export async function broadcastUserRegistered(user: PublicUser): Promise<void> {
  const hub = hubInstance;
  if (!hub) {
    return;
  }
  const payload = {
    type: "directory",
    event: "user_registered",
    user,
  };
  if (user.role === "hacker") {
    const allUsers = await readUsers();
    const hackerIds = new Set(
      allUsers.filter((u) => u.role === "hacker").map((u) => u.id),
    );
    const onlineHackers = hub.getOnlineUserIds().filter((id) => hackerIds.has(id));
    hub.broadcastJsonToUserIds(new Set(onlineHackers), payload);
  } else {
    hub.broadcastJson(payload);
  }
}

/** Putuskan WebSocket chat untuk `userId` sehingga peer menerima event offline. */
export function disconnectUserOnLogout(userId: string): boolean {
  return hubInstance?.disconnectUser(userId) ?? false;
}
