"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import {
  fetchEncryptedContactBook,
  logoutAccount,
  type PublicUser,
  USER_STORAGE_KEY,
} from "@/lib/auth-api";
import {
  decryptChatEnvelope,
  encryptChatForPeerComplete,
  decryptContactBook,
  e2eePrivateKeyStorageKey,
  type ContactLabels,
} from "@/lib/e2ee-crypto";
import {
  type ContactWithPresence,
  fetchChatMessages,
  fetchContacts,
  fetchHackerObservedRooms,
  fetchHackerRoomMessages,
  fetchReadStatus,
  fetchUnreadCounts,
  getChatWebSocketUrl,
  makeRoomId,
  mediaUrl,
  postMarkRead,
  uploadEncryptedBlob,
  type ChatMessageView,
  type ObservedRoomSummary,
  type StoredChatMessage,
} from "@/lib/chat-api";

export type ContactRow = ContactWithPresence & {
  lastMessage: string;
  time: string;
  unreadCount: number;
};

function formatMessageTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

type ChatContextValue = {
  currentUser: PublicUser | null;
  contacts: ContactRow[];
  connectionReady: boolean;
  messagesForPeer: (peerId: string) => ChatMessageView[];
  ensureHistoryLoaded: (
    peerId: string,
    peerPublicKey?: string | null,
  ) => Promise<void>;
  sendChat: (peerId: string, text: string, imageFile?: File | null) => Promise<void>;
  socketError: string | null;
  clearSocketError: () => void;
  logout: () => Promise<void>;
  peerReadSentAt: Record<string, string>;
  setActiveChatPeerId: (peerId: string | null) => void;
  markPeerRead: (peerId: string) => Promise<void>;
  onChatInputFocusedForRead: (peerId: string) => void;
  /** Label kontak terdekripsi (buku kontak E2EE) atau username server */
  getPeerDisplayName: (peerId: string) => string;
  e2eeReady: boolean;
  e2eeError: string | null;
  /** Mode hacker: daftar room diamati + error REST */
  hackerThreadList: ObservedRoomSummary[];
  hackerRoomsError: string | null;
  getHackerRoomMessages: (participantA: string, participantB: string) => StoredChatMessage[];
  primeHackerRoomHistory: (participantA: string, participantB: string) => Promise<void>;
};

const ChatContext = createContext<ChatContextValue | null>(null);

export function useChatContext(): ChatContextValue {
  const ctx = useContext(ChatContext);
  if (!ctx) {
    throw new Error("useChatContext must be used within ChatProvider");
  }
  return ctx;
}

function readStoredUser(): PublicUser | null {
  if (typeof window === "undefined") {
    return null;
  }
  const raw = window.localStorage.getItem(USER_STORAGE_KEY);
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw) as PublicUser;
  } catch {
    return null;
  }
}

function readPrivateKey(userId: string): string | null {
  if (typeof window === "undefined") {
    return null;
  }
  return window.localStorage.getItem(e2eePrivateKeyStorageKey(userId));
}

function ciphertextSidebarPreview(e2ee: StoredChatMessage["e2ee"]): string {
  const t = e2ee.ciphertext.trim();
  const bit = t.slice(0, 20);
  return bit ? `[Ciphertext] ${bit}…` : "[Ciphertext]";
}

/** Selaras backend `previewTextFromStored` — jangan tampilkan sebagai teks sidebar utama. */
const SERVER_E2EE_PREVIEW = "[Pesan terenkripsi]";

function isServerE2eePreviewLabel(text: string | undefined): boolean {
  return text === SERVER_E2EE_PREVIEW || text === "[Terenkripsi]";
}

async function storedToView(
  m: StoredChatMessage,
  me: PublicUser,
  peerPublicKeyB64: string,
  privateKeyPkcs8B64: string,
): Promise<ChatMessageView> {
  try {
    const dec = await decryptChatEnvelope(
      privateKeyPkcs8B64,
      peerPublicKeyB64,
      m.e2ee,
      async (publicPath) => {
        const r = await fetch(mediaUrl(publicPath));
        if (!r.ok) {
          throw new Error("Gagal mengunduh lampiran");
        }
        return r.arrayBuffer();
      },
    );
    return {
      id: m.id,
      fromUserId: m.fromUserId,
      fromUsername: m.fromUsername,
      sentAt: m.sentAt,
      isOwn: m.fromUserId === me.id,
      text: dec.text,
      ...(dec.imageObjectUrl ? { imageObjectUrl: dec.imageObjectUrl } : {}),
    };
  } catch {
    return {
      id: m.id,
      fromUserId: m.fromUserId,
      fromUsername: m.fromUsername,
      sentAt: m.sentAt,
      isOwn: m.fromUserId === me.id,
      text: "",
      decryptError: "Tidak dapat mendekripsi pesan",
    };
  }
}

function revokeMessageUrls(msgs: ChatMessageView[]): void {
  for (const m of msgs) {
    if (m.imageObjectUrl?.startsWith("blob:")) {
      try {
        URL.revokeObjectURL(m.imageObjectUrl);
      } catch {
        /* ignore */
      }
    }
  }
}

export function ChatProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [currentUser, setCurrentUser] = useState<PublicUser | null>(null);
  const [contacts, setContacts] = useState<ContactRow[]>([]);
  const [contactLabels, setContactLabels] = useState<ContactLabels>({});
  const [messagesByPeer, setMessagesByPeer] = useState<Record<string, ChatMessageView[]>>(
    {},
  );
  const [connectionReady, setConnectionReady] = useState(false);
  const [socketError, setSocketError] = useState<string | null>(null);
  const [peerReadSentAt, setPeerReadSentAt] = useState<Record<string, string>>({});
  const [e2eeError, setE2eeError] = useState<string | null>(null);
  const [hackerThreadList, setHackerThreadList] = useState<ObservedRoomSummary[]>([]);
  const [hackerRoomsError, setHackerRoomsError] = useState<string | null>(null);
  const [hackerMessagesByRoomId, setHackerMessagesByRoomId] = useState<
    Record<string, StoredChatMessage[]>
  >({});

  const wsRef = useRef<WebSocket | null>(null);
  const historyLoadedRef = useRef<Set<string>>(new Set());
  const userRef = useRef<PublicUser | null>(null);
  const privateKeyRef = useRef<string | null>(null);
  const contactsRef = useRef<ContactRow[]>([]);
  const activePeerIdRef = useRef<string | null>(null);
  const conversationReadCommittedRef = useRef(false);
  /** Dedup id pesan per room untuk WS + REST tanpa race penghitung sidebar. */
  const hackerRoomMessageIdsRef = useRef<Map<string, Set<string>>>(new Map());

  useEffect(() => {
    setCurrentUser(readStoredUser());
  }, []);

  useEffect(() => {
    userRef.current = currentUser;
  }, [currentUser]);

  useEffect(() => {
    if (currentUser?.role !== "hacker") {
      hackerRoomMessageIdsRef.current = new Map();
    }
  }, [currentUser?.role]);

  /** Sinkron sebelum useEffect anak (mis. muat riwayat chat) agar publicKey peer sudah ada di ref. */
  useLayoutEffect(() => {
    contactsRef.current = contacts;
  }, [contacts]);

  useEffect(() => {
    if (!currentUser) {
      privateKeyRef.current = null;
      setE2eeError(null);
      return;
    }
    const sk = readPrivateKey(currentUser.id);
    privateKeyRef.current = sk;
    if (!sk) {
      setE2eeError(
        "Kunci privat E2EE tidak ada di perangkat ini. Daftar akun baru di perangkat ini atau gunakan perangkat yang sama saat pendaftaran.",
      );
    } else {
      setE2eeError(null);
    }
  }, [currentUser]);

  const clearSocketError = useCallback(() => setSocketError(null), []);

  const getPeerDisplayName = useCallback(
    (peerId: string) => {
      const label = contactLabels[peerId]?.trim();
      if (label) {
        return label;
      }
      const c = contacts.find((x) => x.id === peerId);
      return c?.username ?? `User ${peerId.slice(0, 8)}…`;
    },
    [contactLabels, contacts],
  );

  const setActiveChatPeerId = useCallback((peerId: string | null) => {
    if (activePeerIdRef.current !== peerId) {
      conversationReadCommittedRef.current = false;
    }
    activePeerIdRef.current = peerId;
  }, []);

  const markPeerRead = useCallback(async (peerId: string) => {
    const me = userRef.current;
    if (!me) {
      return;
    }
    try {
      await postMarkRead(me.id, peerId);
      setContacts((prev) =>
        prev.map((c) => (c.id === peerId ? { ...c, unreadCount: 0 } : c)),
      );
    } catch {
      /* offline */
    }
  }, []);

  const onChatInputFocusedForRead = useCallback(
    (peerId: string) => {
      conversationReadCommittedRef.current = true;
      void markPeerRead(peerId);
    },
    [markPeerRead],
  );

  const logout = useCallback(async () => {
    const me = userRef.current ?? readStoredUser();
    if (me) {
      try {
        await logoutAccount(me.id);
      } catch {
        /* still clear */
      }
    }
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(USER_STORAGE_KEY);
    }
    setCurrentUser(null);
    router.replace("/login");
  }, [router]);

  const updateContactPreview = useCallback((peerId: string, text: string, sentAt: string) => {
    const time = formatMessageTime(sentAt);
    setContacts((prev) =>
      prev.map((c) =>
        c.id === peerId ? { ...c, lastMessage: text, time: time || c.time } : c,
      ),
    );
  }, []);

  useEffect(() => {
    if (!currentUser || currentUser.role !== "hacker") {
      setHackerThreadList([]);
      setHackerRoomsError(null);
      return;
    }
    void fetchHackerObservedRooms(currentUser.id)
      .then((rows) => {
        setHackerThreadList(rows);
        setHackerRoomsError(null);
      })
      .catch((err: unknown) => {
        setHackerRoomsError(err instanceof Error ? err.message : "Gagal memuat room");
      });
  }, [currentUser?.id, currentUser?.role]);

  const getHackerRoomMessages = useCallback(
    (participantA: string, participantB: string) => {
      const roomId = makeRoomId(participantA, participantB);
      const list = hackerMessagesByRoomId[roomId] ?? [];
      return [...list].sort((a, b) => a.sentAt.localeCompare(b.sentAt));
    },
    [hackerMessagesByRoomId],
  );

  const primeHackerRoomHistory = useCallback(
    async (participantA: string, participantB: string) => {
      const me = userRef.current;
      if (!me || me.role !== "hacker") {
        return;
      }
      const { roomId, messages } = await fetchHackerRoomMessages(
        me.id,
        participantA,
        participantB,
      );
      const idSet = hackerRoomMessageIdsRef.current.get(roomId) ?? new Set<string>();
      for (const m of messages) {
        idSet.add(m.id);
      }
      hackerRoomMessageIdsRef.current.set(roomId, idSet);
      setHackerMessagesByRoomId((prev) => {
        const existing = prev[roomId] ?? [];
        const byId = new Map<string, StoredChatMessage>();
        for (const m of existing) {
          byId.set(m.id, m);
        }
        for (const m of messages) {
          byId.set(m.id, m);
        }
        const merged = [...byId.values()].sort((a, b) =>
          a.sentAt.localeCompare(b.sentAt),
        );
        return { ...prev, [roomId]: merged };
      });
    },
    [],
  );

  /** Muat & dekripsi buku kontak (label hanya di klien). */
  useEffect(() => {
    const me = currentUser;
    const sk = privateKeyRef.current;
    if (!me || !sk || me.role === "hacker") {
      return;
    }
    void (async () => {
      try {
        const blob = await fetchEncryptedContactBook(me.id);
        if (!blob) {
          setContactLabels({});
          return;
        }
        const labels = await decryptContactBook(sk, blob);
        setContactLabels(labels);
      } catch {
        setContactLabels({});
      }
    })();
  }, [currentUser?.id]);

  useEffect(() => {
    if (!currentUser) {
      return;
    }
    const me = currentUser;

    void Promise.all([
      fetchContacts(me.id),
      fetchUnreadCounts(me.id),
      fetchReadStatus(me.id),
    ])
      .then(([rows, counts, readBy]) => {
        const sent: Record<string, string> = {};
        for (const [pid, v] of Object.entries(readBy)) {
          if (v?.lastReadSentAt) {
            sent[pid] = v.lastReadSentAt;
          }
        }
        setPeerReadSentAt(sent);
        setContacts(
          rows.map((r) => ({
            ...r,
            lastMessage:
              r.lastChat && !isServerE2eePreviewLabel(r.lastChat.preview)
                ? r.lastChat.preview
                : "—",
            time: r.lastChat ? formatMessageTime(r.lastChat.sentAt) : "",
            unreadCount: counts[r.id] ?? 0,
          })),
        );
      })
      .catch(() => setContacts([]));

    const ws = new WebSocket(getChatWebSocketUrl(me.id));
    wsRef.current = ws;

    ws.onopen = () => setConnectionReady(true);
    ws.onclose = () => {
      setConnectionReady(false);
      wsRef.current = null;
    };

    ws.onmessage = (event) => {
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(event.data as string) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = data.type;

      if (type === "error" && typeof data.message === "string") {
        setSocketError(data.message);
        return;
      }

      if (type === "chat_ack") {
        const toUserId = data.toUserId as string | undefined;
        const messageId = data.messageId as string | undefined;
        const sentAt = data.sentAt as string | undefined;
        if (!toUserId || !messageId || !sentAt) {
          return;
        }
        setMessagesByPeer((prev) => {
          const list = prev[toUserId] ?? [];
          const idx = list.findIndex((m) => m.isOwn && m.id.startsWith("local-"));
          if (idx === -1) {
            return prev;
          }
          const next = [...list];
          const old = next[idx];
          if (old.imageObjectUrl?.startsWith("blob:")) {
            try {
              URL.revokeObjectURL(old.imageObjectUrl);
            } catch {
              /* ignore */
            }
          }
          next[idx] = { ...old, id: messageId, sentAt };
          return { ...prev, [toUserId]: next };
        });
        return;
      }

      if (type === "read_receipt") {
        const readByUserId = data.readByUserId as string | undefined;
        const lastReadSentAt = data.lastReadSentAt as string | undefined;
        if (typeof readByUserId === "string" && typeof lastReadSentAt === "string") {
          setPeerReadSentAt((p) => ({ ...p, [readByUserId]: lastReadSentAt }));
        }
        return;
      }

      if (type === "observed_chat") {
        const meHacker = userRef.current;
        if (!meHacker || meHacker.role !== "hacker") {
          return;
        }
        const roomId = data.roomId as string | undefined;
        const messageId = data.messageId as string | undefined;
        const participantA = data.participantA as string | undefined;
        const participantB = data.participantB as string | undefined;
        const participantAUsername = data.participantAUsername as string | undefined;
        const participantBUsername = data.participantBUsername as string | undefined;
        const toUserId = data.toUserId as string | undefined;
        const fromUserIdObs = data.fromUserId as string | undefined;
        const fromUsernameObs = data.fromUsername as string | undefined;
        const sentAtObs = data.sentAt as string | undefined;
        const e2eeObs = data.e2ee as StoredChatMessage["e2ee"] | undefined;
        if (
          !roomId ||
          !messageId ||
          !participantA ||
          !participantB ||
          !participantAUsername ||
          !participantBUsername ||
          !toUserId ||
          !fromUserIdObs ||
          !fromUsernameObs ||
          !sentAtObs ||
          !e2eeObs
        ) {
          return;
        }
        let idSet = hackerRoomMessageIdsRef.current.get(roomId);
        if (!idSet) {
          idSet = new Set<string>();
          hackerRoomMessageIdsRef.current.set(roomId, idSet);
        }
        if (idSet.has(messageId)) {
          return;
        }
        idSet.add(messageId);
        const synthetic: StoredChatMessage = {
          id: messageId,
          roomId,
          fromUserId: fromUserIdObs,
          fromUsername: fromUsernameObs,
          toUserId,
          sentAt: sentAtObs,
          e2ee: e2eeObs,
        };
        const preview = ciphertextSidebarPreview(e2eeObs);
        setHackerMessagesByRoomId((prev) => {
          const list = prev[roomId] ?? [];
          if (list.some((m) => m.id === messageId)) {
            return prev;
          }
          return {
            ...prev,
            [roomId]: [...list, synthetic].sort((a, b) =>
              a.sentAt.localeCompare(b.sentAt),
            ),
          };
        });
        setHackerThreadList((prev) => {
          const idx = prev.findIndex((r) => r.roomId === roomId);
          if (idx === -1) {
            return [
              ...prev,
              {
                roomId,
                participantA,
                participantB,
                participantAUsername,
                participantBUsername,
                lastSentAt: sentAtObs,
                messageCount: 1,
                lastPreview: preview,
              },
            ].sort((x, y) => y.lastSentAt.localeCompare(x.lastSentAt));
          }
          const row = prev[idx];
          const updated: ObservedRoomSummary = {
            ...row,
            lastSentAt: sentAtObs,
            messageCount: row.messageCount + 1,
            lastPreview: preview,
          };
          const next = [...prev];
          next[idx] = updated;
          return next.sort((a, b) => b.lastSentAt.localeCompare(a.lastSentAt));
        });
        return;
      }

      if (type === "chat") {
        const meSkipHacker = userRef.current;
        if (meSkipHacker?.role === "hacker") {
          return;
        }
        const fromUserId = data.fromUserId as string | undefined;
        const fromUsername = data.fromUsername as string | undefined;
        const sentAt = data.sentAt as string | undefined;
        const messageIdRaw = data.messageId;
        const messageId =
          typeof messageIdRaw === "string" && messageIdRaw.trim() !== ""
            ? messageIdRaw.trim()
            : undefined;
        const e2ee = data.e2ee as StoredChatMessage["e2ee"] | undefined;

        if (!fromUserId || !fromUsername || !sentAt || !e2ee) {
          return;
        }
        const meNow = userRef.current;
        const skNow = privateKeyRef.current;
        if (!meNow || !skNow) {
          return;
        }
        if (fromUserId === meNow.id) {
          return;
        }

        const peerPub =
          contactsRef.current.find((c) => c.id === fromUserId)?.publicKey ?? null;
        if (!peerPub) {
          setSocketError("Kunci publik pengirim belum tersedia; muat ulang kontak.");
          return;
        }

        void (async () => {
          const synthetic: StoredChatMessage = {
            id: messageId ?? `${sentAt}-${fromUserId}`,
            roomId: "",
            fromUserId,
            fromUsername,
            toUserId: meNow.id,
            sentAt,
            e2ee,
          };
          const view = await storedToView(synthetic, meNow, peerPub, skNow);
          const id =
            messageId ?? `${sentAt}-${fromUserId}-${view.text.slice(0, 8)}`;

          setMessagesByPeer((prev) => {
            const list = prev[fromUserId] ?? [];
            if (list.some((m) => m.id === id)) {
              return prev;
            }
            return {
              ...prev,
              [fromUserId]: [...list, { ...view, id }],
            };
          });

          const preview =
            view.text.trim() ||
            (view.imageObjectUrl ? "[Gambar]" : view.decryptError ?? "[Pesan]");
          updateContactPreview(fromUserId, preview, sentAt);

          const active = activePeerIdRef.current;
          const committed = conversationReadCommittedRef.current;
          if (active === fromUserId && committed) {
            void markPeerRead(fromUserId);
          } else {
            setContacts((prev) =>
              prev.map((c) =>
                c.id === fromUserId
                  ? { ...c, unreadCount: (c.unreadCount ?? 0) + 1 }
                  : c,
              ),
            );
          }
        })();
        return;
      }

      if (type === "directory_snapshot" && Array.isArray(data.contacts)) {
        const list = data.contacts as ContactWithPresence[];
        const meLocal = userRef.current;
        if (meLocal) {
          void fetchUnreadCounts(meLocal.id).then((counts) => {
            setContacts((prev) => {
              const prevMap = new Map(prev.map((c) => [c.id, c]));
              return list.map((c) => {
                const old = prevMap.get(c.id);
                const fromServer = c.lastChat
                  ? {
                      lastMessage: c.lastChat.preview,
                      time: formatMessageTime(c.lastChat.sentAt),
                    }
                  : null;
                let mergedLast = "—";
                if (fromServer) {
                  if (!isServerE2eePreviewLabel(fromServer.lastMessage)) {
                    mergedLast = fromServer.lastMessage;
                  } else if (
                    old?.lastMessage &&
                    !isServerE2eePreviewLabel(old.lastMessage)
                  ) {
                    mergedLast = old.lastMessage;
                  } else {
                    mergedLast = "—";
                  }
                } else {
                  mergedLast = old?.lastMessage ?? "—";
                }
                return {
                  ...c,
                  lastMessage: mergedLast,
                  time: fromServer?.time ?? old?.time ?? "",
                  unreadCount: counts[c.id] ?? 0,
                };
              });
            });
          });
        } else {
          setContacts(
            list.map((c) => ({
              ...c,
              lastMessage:
                c.lastChat && !isServerE2eePreviewLabel(c.lastChat.preview)
                  ? c.lastChat.preview
                  : "—",
              time: c.lastChat ? formatMessageTime(c.lastChat.sentAt) : "",
              unreadCount: 0,
            })),
          );
        }
        return;
      }

      if (type === "presence") {
        if (data.event === "online" && data.user && typeof data.user === "object") {
          const u = data.user as PublicUser;
          setContacts((prev) =>
            prev.map((c) => (c.id === u.id ? { ...c, ...u, online: true } : c)),
          );
          return;
        }
        if (data.event === "offline" && typeof data.userId === "string") {
          const uid = data.userId;
          setContacts((prev) =>
            prev.map((c) => (c.id === uid ? { ...c, online: false } : c)),
          );
        }
        return;
      }

      if (
        type === "directory" &&
        data.event === "user_registered" &&
        data.user &&
        typeof data.user === "object"
      ) {
        const nu = data.user as PublicUser;
        const meLocal = userRef.current;
        if (!meLocal || nu.id === meLocal.id) {
          return;
        }
        setContacts((prev) => {
          if (prev.some((c) => c.id === nu.id)) {
            return prev;
          }
          return [
            ...prev,
            {
              ...nu,
              online: false,
              lastChat: null,
              lastMessage: "—",
              time: "",
              unreadCount: 0,
            },
          ];
        });
      }
    };

    return () => {
      ws.close();
      wsRef.current = null;
      setConnectionReady(false);
    };
  }, [currentUser, updateContactPreview, markPeerRead]);

  const messagesForPeer = useCallback(
    (peerId: string) => {
      const list = messagesByPeer[peerId] ?? [];
      return [...list].sort((a, b) => a.sentAt.localeCompare(b.sentAt));
    },
    [messagesByPeer],
  );

  const ensureHistoryLoaded = useCallback(
    async (peerId: string, peerPublicKeyOverride?: string | null) => {
      const me = currentUser;
      const sk = privateKeyRef.current;
      if (!me || !sk || historyLoadedRef.current.has(peerId)) {
        return;
      }
      const peerPub =
        (peerPublicKeyOverride && peerPublicKeyOverride.trim() !== ""
          ? peerPublicKeyOverride
          : null) ??
        contactsRef.current.find((c) => c.id === peerId)?.publicKey ??
        null;
      if (!peerPub) {
        return;
      }
      try {
        const { messages } = await fetchChatMessages(me.id, peerId);
        const mapped: ChatMessageView[] = [];
        for (const m of messages) {
          mapped.push(await storedToView(m, me, peerPub, sk));
        }
        historyLoadedRef.current.add(peerId);
        setMessagesByPeer((prev) => {
          const old = prev[peerId];
          if (old) {
            revokeMessageUrls(old);
          }
          return { ...prev, [peerId]: mapped };
        });
        const last = mapped[mapped.length - 1];
        if (last) {
          const preview =
            last.text.trim() ||
            (last.imageObjectUrl ? "[Gambar]" : last.decryptError ?? "—");
          updateContactPreview(peerId, preview, last.sentAt);
        }
      } catch (err) {
        console.error("[chat] gagal memuat riwayat:", err);
      }
    },
    [currentUser, updateContactPreview],
  );

  const sendChat = useCallback(
    async (peerId: string, text: string, imageFile?: File | null) => {
      const me = userRef.current;
      const ws = wsRef.current;
      const sk = privateKeyRef.current;
      if (!me || !ws || ws.readyState !== WebSocket.OPEN) {
        setSocketError("Tidak terhubung ke server chat");
        return;
      }
      if (!sk) {
        setSocketError("Kunci privat E2EE tidak ada");
        return;
      }
      const peer = contactsRef.current.find((c) => c.id === peerId);
      if (!peer?.publicKey) {
        setSocketError("Kunci publik kontak tidak ditemukan");
        return;
      }
      const trimmed = text.trim();
      if (!trimmed && !imageFile) {
        return;
      }
      setSocketError(null);

      const localId = `local-${crypto.randomUUID()}`;
      const sentAt = new Date().toISOString();
      let optimisticImageUrl: string | undefined;
      if (imageFile) {
        optimisticImageUrl = URL.createObjectURL(imageFile);
      }
      const optimistic: ChatMessageView = {
        id: localId,
        fromUserId: me.id,
        fromUsername: me.username,
        sentAt,
        isOwn: true,
        text: trimmed,
        ...(optimisticImageUrl ? { imageObjectUrl: optimisticImageUrl } : {}),
      };
      setMessagesByPeer((prev) => ({
        ...prev,
        [peerId]: [...(prev[peerId] ?? []), optimistic],
      }));
      const preview = trimmed || (imageFile ? "[Gambar]" : "");
      updateContactPreview(peerId, preview || "[Gambar]", sentAt);

      try {
        const e2ee = await encryptChatForPeerComplete(
          sk,
          peer.publicKey,
          makeRoomId(me.id, peerId),
          me.id,
          { text: trimmed, imageFile: imageFile ?? null },
          uploadEncryptedBlob,
        );
        ws.send(
          JSON.stringify({
            type: "chat",
            toUserId: peerId,
            e2ee,
          }),
        );
      } catch (err) {
        setMessagesByPeer((prev) => {
          const list = prev[peerId] ?? [];
          return {
            ...prev,
            [peerId]: list.filter((m) => m.id !== localId),
          };
        });
        if (optimisticImageUrl) {
          URL.revokeObjectURL(optimisticImageUrl);
        }
        setSocketError(err instanceof Error ? err.message : "Gagal mengenkripsi");
      }
    },
    [updateContactPreview],
  );

  const hasPrivateKey = Boolean(
    currentUser &&
      typeof window !== "undefined" &&
      readPrivateKey(currentUser.id),
  );
  const e2eeReady = hasPrivateKey && !e2eeError;

  const value = useMemo<ChatContextValue>(
    () => ({
      currentUser,
      contacts,
      connectionReady,
      messagesForPeer,
      ensureHistoryLoaded,
      sendChat,
      socketError,
      clearSocketError,
      logout,
      peerReadSentAt,
      setActiveChatPeerId,
      markPeerRead,
      onChatInputFocusedForRead,
      getPeerDisplayName,
      e2eeReady,
      e2eeError,
      hackerThreadList,
      hackerRoomsError,
      getHackerRoomMessages,
      primeHackerRoomHistory,
    }),
    [
      currentUser,
      contacts,
      connectionReady,
      messagesForPeer,
      ensureHistoryLoaded,
      sendChat,
      socketError,
      clearSocketError,
      logout,
      peerReadSentAt,
      setActiveChatPeerId,
      markPeerRead,
      onChatInputFocusedForRead,
      getPeerDisplayName,
      e2eeReady,
      e2eeError,
      hackerThreadList,
      hackerRoomsError,
      getHackerRoomMessages,
      primeHackerRoomHistory,
    ],
  );

  useEffect(() => {
    if (currentUser === null && typeof window !== "undefined") {
      if (!window.localStorage.getItem(USER_STORAGE_KEY)) {
        router.replace("/login");
      }
    }
  }, [currentUser, router]);

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}
