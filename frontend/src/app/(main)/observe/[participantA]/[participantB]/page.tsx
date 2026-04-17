"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useChatContext } from "@/components/chat/chat-provider";
import { fetchPublicUser, isValidUuid, mediaUrl } from "@/lib/chat-api";
import {
  decryptChatEnvelope,
  decryptChatEnvelopeWithRoomPrivateKey,
} from "@/lib/e2ee-crypto";

const ObserveRoomPage = () => {
  const params = useParams();
  const router = useRouter();
  const {
    currentUser,
    contacts,
    getHackerRoomMessages,
    primeHackerRoomHistory,
    connectionReady,
  } = useChatContext();
  const participantA =
    typeof params.participantA === "string" ? params.participantA : "";
  const participantB =
    typeof params.participantB === "string" ? params.participantB : "";

  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [privateKeyInput, setPrivateKeyInput] = useState("");
  const [appliedPrivateKey, setAppliedPrivateKey] = useState<string | null>(null);
  const [decryptError, setDecryptError] = useState<string | null>(null);
  const [decryptedMap, setDecryptedMap] = useState<
    Record<string, { text: string; imageObjectUrl?: string }>
  >({});
  const bottomRef = useRef<HTMLDivElement>(null);

  const messages = useMemo(
    () => getHackerRoomMessages(participantA, participantB),
    [getHackerRoomMessages, participantA, participantB],
  );

  useEffect(() => {
    if (!currentUser || currentUser.role !== "hacker") {
      router.replace("/");
      return;
    }
    if (
      !participantA ||
      !participantB ||
      !isValidUuid(participantA) ||
      !isValidUuid(participantB)
    ) {
      router.replace("/");
      return;
    }
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setError(null);
      try {
        await primeHackerRoomHistory(participantA, participantB);
        if (!cancelled) {
          setError(null);
        }
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Gagal memuat");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentUser, participantA, participantB, router, primeHackerRoomHistory]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, participantA, participantB]);

  useEffect(() => {
    setDecryptedMap({});
    setDecryptError(null);
  }, [participantA, participantB]);

  useEffect(() => {
    if (!appliedPrivateKey || messages.length === 0) {
      setDecryptedMap({});
      return;
    }
    let cancelled = false;
    void (async () => {
      const userAFromContacts = contacts.find((c) => c.id === participantA);
      const userBFromContacts = contacts.find((c) => c.id === participantB);
      const resolvedPublicKeys = new Set<string>();
      if (userAFromContacts?.publicKey?.trim()) {
        resolvedPublicKeys.add(userAFromContacts.publicKey.trim());
      }
      if (userBFromContacts?.publicKey?.trim()) {
        resolvedPublicKeys.add(userBFromContacts.publicKey.trim());
      }
      if (resolvedPublicKeys.size < 2) {
        try {
          const [userA, userB] = await Promise.all([
            fetchPublicUser(participantA),
            fetchPublicUser(participantB),
          ]);
          if (userA.publicKey?.trim()) {
            resolvedPublicKeys.add(userA.publicKey.trim());
          }
          if (userB.publicKey?.trim()) {
            resolvedPublicKeys.add(userB.publicKey.trim());
          }
        } catch {
          // fallback ke key yang sudah tersedia
        }
      }
      const candidatePubs = [...resolvedPublicKeys];
      if (candidatePubs.length === 0) {
        if (!cancelled) {
          setDecryptError("Kunci publik peserta room tidak ditemukan.");
          setDecryptedMap({});
        }
        return;
      }

      const next: Record<string, { text: string; imageObjectUrl?: string }> = {};
      let anySuccess = false;
      for (const m of messages) {
        try {
          const decV2 = await decryptChatEnvelopeWithRoomPrivateKey(
            appliedPrivateKey,
            m.e2ee,
            async (publicPath) => {
              const response = await fetch(mediaUrl(publicPath));
              if (!response.ok) {
                throw new Error("Gagal mengunduh lampiran terenkripsi");
              }
              return response.arrayBuffer();
            },
          );
          next[m.id] = decV2;
          anySuccess = true;
          continue;
        } catch {
          // Lanjutkan ke fallback v1 (participant private key + public key lawan).
        }

        let messageDecrypted = false;
        for (const pub of candidatePubs) {
          try {
            const dec = await decryptChatEnvelope(
              appliedPrivateKey,
              pub,
              m.e2ee,
              async (publicPath) => {
                const response = await fetch(mediaUrl(publicPath));
                if (!response.ok) {
                  throw new Error("Gagal mengunduh lampiran terenkripsi");
                }
                return response.arrayBuffer();
              },
            );
            next[m.id] = dec;
            anySuccess = true;
            messageDecrypted = true;
            break;
          } catch {
            // Coba kandidat kunci publik berikutnya.
          }
        }
        if (!messageDecrypted) {
          // keep ciphertext-only for this message
        }
      }
      if (cancelled) {
        return;
      }
      setDecryptedMap(next);
      setDecryptError(anySuccess ? null : "Private key tidak cocok untuk room ini.");
    })();

    return () => {
      cancelled = true;
    };
  }, [appliedPrivateKey, messages, contacts, participantA, participantB]);

  const applyPrivateKey = () => {
    const next = privateKeyInput.trim();
    if (!next) {
      setAppliedPrivateKey(null);
      setDecryptedMap({});
      setDecryptError(null);
      return;
    }
    setAppliedPrivateKey(next);
    setDecryptError(null);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-slate-50">
      <header className="hidden shrink-0 border-b border-slate-200 bg-white px-6 py-4 md:block">
        {!connectionReady ? (
          <p className="mt-1 text-xs text-amber-600">Menghubungkan…</p>
        ) : (
          <p className="mt-1 text-xs text-emerald-700">Saluran pengamatan aktif</p>
        )}
      </header>
      <ScrollArea className="min-h-0 flex-1 px-4 py-4 md:px-6 md:py-6">
        {loading ? (
          <p className="text-center text-sm text-slate-500">Memuat riwayat…</p>
        ) : error ? (
          <p className="text-center text-sm text-red-600">{error}</p>
        ) : messages.length === 0 ? (
          <p className="text-center text-sm text-slate-400">Belum ada pesan di room ini.</p>
        ) : (
          <div className="space-y-3">
            {messages.map((m) => {
              const fromSideA = m.fromUserId === participantA;
              const dec = decryptedMap[m.id];
              return (
                <div
                  key={m.id}
                  className={`flex ${fromSideA ? "justify-start" : "justify-end"}`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm shadow-sm ${fromSideA
                        ? "rounded-bl-md bg-white text-slate-800"
                        : "rounded-br-md bg-slate-900 text-white"
                      }`}
                  >
                    <p
                      className={`mb-1 text-xs font-medium ${fromSideA ? "text-slate-500" : "text-slate-300"
                        }`}
                    >
                      {m.fromUsername}
                    </p>
                    {dec ? (
                      <>
                        {dec.imageObjectUrl ? (
                          <img
                            src={dec.imageObjectUrl}
                            alt="Lampiran terdekripsi"
                            className="mb-2 max-h-64 w-full rounded-lg object-contain"
                          />
                        ) : null}
                        {dec.text ? (
                          <p className="whitespace-pre-wrap wrap-break-word text-sm">{dec.text}</p>
                        ) : (
                          <p className="text-xs opacity-80">[Pesan tanpa teks]</p>
                        )}
                      </>
                    ) : (
                      <pre
                        className={`max-h-48 overflow-auto whitespace-pre-wrap break-all font-mono text-[0.65rem] leading-relaxed ${fromSideA ? "text-slate-700" : "text-slate-100"
                          }`}
                      >
                        {JSON.stringify(m.e2ee)}
                      </pre>
                    )}
                    <p
                      className={`mt-1 text-[0.65rem] ${fromSideA ? "text-slate-400" : "text-slate-400"
                        }`}
                    >
                      {new Date(m.sentAt).toLocaleString()}
                    </p>
                  </div>
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>
        )}
      </ScrollArea>
      <div className="shrink-0 border-t border-slate-200 bg-white px-4 py-3 md:px-6">
        <div className="space-y-2">
          <p className="text-xs text-slate-600">
            Masukkan room private key untuk dekripsi otomatis.
          </p>
          <div className="flex items-center gap-2">
            <Input
              value={privateKeyInput}
              onChange={(event) => setPrivateKeyInput(event.target.value)}
              placeholder="Tempel room private key (base64)…"
              className="border-slate-200"
              autoComplete="off"
            />
            <Button
              type="button"
              onClick={applyPrivateKey}
              className="shrink-0 bg-slate-900 px-4 hover:bg-slate-800"
            >
              Terapkan
            </Button>
          </div>
          {appliedPrivateKey ? (
            <p className="text-[0.7rem] text-emerald-700">
              Room private key aktif. Pesan yang cocok akan langsung tampil terdekripsi.
            </p>
          ) : null}
          {decryptError ? <p className="text-[0.7rem] text-amber-700">{decryptError}</p> : null}
        </div>
      </div>
    </div>
  );
};

export default ObserveRoomPage;
