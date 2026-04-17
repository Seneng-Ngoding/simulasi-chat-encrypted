"use client";

import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useChatContext } from "@/components/chat/chat-provider";
import { isValidUuid } from "@/lib/chat-api";
import {
  deriveRoomPrivateKeyB64,
  e2eePrivateKeyStorageKey,
} from "@/lib/e2ee-crypto";
import { Check, CheckCheck, ImagePlus, X } from "lucide-react";

const ChatPeerPage = () => {
  const params = useParams();
  const router = useRouter();
  const peerId = typeof params.peerId === "string" ? params.peerId : "";
  const {
    currentUser,
    contacts,
    messagesForPeer,
    ensureHistoryLoaded,
    sendChat,
    socketError,
    clearSocketError,
    connectionReady,
    peerReadSentAt,
    setActiveChatPeerId,
    markPeerRead,
    onChatInputFocusedForRead,
    getPeerDisplayName,
    e2eeError,
    e2eeReady,
  } = useChatContext();
  const [draft, setDraft] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [roomPrivateKeyB64, setRoomPrivateKeyB64] = useState("");
  const [copyRoomPrivateKeyDone, setCopyRoomPrivateKeyDone] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const clearPendingImage = useCallback(() => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    setPreviewUrl(null);
    setPendingFile(null);
  }, [previewUrl]);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  useEffect(() => {
    if (!lightboxUrl) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setLightboxUrl(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxUrl]);

  useEffect(() => {
    if (!peerId) {
      router.replace("/");
      return;
    }
    if (!isValidUuid(peerId)) {
      router.replace("/");
      return;
    }
    if (currentUser && peerId === currentUser.id) {
      router.replace("/");
    }
  }, [peerId, currentUser, router]);

  const peer = contacts.find((c) => c.id === peerId);
  const title = getPeerDisplayName(peerId);

  useEffect(() => {
    if (!peerId || !currentUser) {
      return;
    }
    /** Pass publicKey dari state agar tidak bergantung pada contactsRef yang terlambat satu frame. */
    void ensureHistoryLoaded(peerId, peer?.publicKey ?? null);
  }, [peerId, currentUser, peer, ensureHistoryLoaded]);

  useEffect(() => {
    if (!peerId || !isValidUuid(peerId)) {
      return;
    }
    setActiveChatPeerId(peerId);
    return () => setActiveChatPeerId(null);
  }, [peerId, setActiveChatPeerId]);

  useEffect(() => {
    if (!peerId || !currentUser) {
      return;
    }
    void markPeerRead(peerId);
  }, [peerId, currentUser, markPeerRead]);

  useEffect(() => {
    if (!currentUser || currentUser.role !== "user" || !peer?.publicKey) {
      setRoomPrivateKeyB64("");
      return;
    }
    if (typeof window === "undefined") {
      return;
    }
    const userPrivateKey =
      window.localStorage.getItem(e2eePrivateKeyStorageKey(currentUser.id)) ?? "";
    if (!userPrivateKey) {
      setRoomPrivateKeyB64("");
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const roomId = [currentUser.id, peer.id].sort().join("::");
        const roomKey = await deriveRoomPrivateKeyB64(
          userPrivateKey,
          peer.publicKey,
          roomId,
        );
        if (!cancelled) {
          setRoomPrivateKeyB64(roomKey);
        }
      } catch {
        if (!cancelled) {
          setRoomPrivateKeyB64("");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentUser, peer]);

  const messages = messagesForPeer(peerId);
  const peerReadBoundary = peerReadSentAt[peerId];

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, peerId]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    clearSocketError();
    setUploadError(null);
    if (pendingFile) {
      void sendPendingImage();
      return;
    }
    if (!draft.trim()) {
      return;
    }
    void sendChat(peerId, draft);
    setDraft("");
  };

  const sendPendingImage = async () => {
    if (!pendingFile || !currentUser) {
      return;
    }
    setUploading(true);
    setUploadError(null);
    clearSocketError();
    try {
      await sendChat(peerId, draft, pendingFile);
      setDraft("");
      clearPendingImage();
    } catch (err: unknown) {
      setUploadError(err instanceof Error ? err.message : "Gagal mengirim");
    } finally {
      setUploading(false);
    }
  };

  const handleImagePick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    clearPendingImage();
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    setPendingFile(file);
    setUploadError(null);
  };

  const canSend =
    e2eeReady &&
    connectionReady &&
    !uploading &&
    (draft.trim().length > 0 || pendingFile !== null);

  const handleCopyRoomPrivateKey = useCallback(async () => {
    if (!roomPrivateKeyB64) {
      return;
    }
    try {
      await navigator.clipboard.writeText(roomPrivateKeyB64);
      setCopyRoomPrivateKeyDone(true);
      window.setTimeout(() => setCopyRoomPrivateKeyDone(false), 1200);
    } catch {
      setCopyRoomPrivateKeyDone(false);
    }
  }, [roomPrivateKeyB64]);

  return (
    <>
      <header className="hidden shrink-0 items-center justify-between border-b border-slate-200 px-6 py-4 md:flex">
        <div>
          <p className="text-sm text-slate-500">Sedang chat dengan</p>
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
        </div>
        <div className="flex items-center gap-2">
          {peer ? (
            peer.online ? (
              <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-medium text-emerald-700">
                Online
              </span>
            ) : (
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">
                Offline
              </span>
            )
          ) : null}
          {!connectionReady ? (
            <span className="text-xs text-amber-600">Menghubungkan…</span>
          ) : null}
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col bg-slate-50">
        {currentUser?.role === "user" ? (
          <div className="shrink-0 border-b border-blue-200 bg-blue-50 px-4 py-2 md:px-6">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-blue-900">Room private key:</span>
              <code className="max-w-full truncate rounded bg-white/70 px-2 py-1 text-[0.7rem] text-blue-900">
                {roomPrivateKeyB64 || "(tidak tersedia di perangkat ini)"}
              </code>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 border-blue-200 bg-white text-xs text-blue-900 hover:bg-blue-100"
                onClick={() => void handleCopyRoomPrivateKey()}
                disabled={!roomPrivateKeyB64}
              >
                {copyRoomPrivateKeyDone ? "Tersalin" : "Copy"}
              </Button>
            </div>
          </div>
        ) : null}
        {e2eeError ? (
          <p
            className="shrink-0 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900 md:px-6"
            role="alert"
          >
            {e2eeError}
          </p>
        ) : null}
        <ScrollArea className="min-h-0 flex-1 px-4 py-4 md:px-6 md:py-6">
          <div className="space-y-3">
            {messages.length === 0 ? (
              <p className="text-center text-sm text-slate-400">Belum ada pesan. Mulai percakapan.</p>
            ) : (
              messages.map((m) => {
                const imgSrc = m.imageObjectUrl ?? null;
                const ownReadByPeer =
                  m.isOwn &&
                  Boolean(
                    peerReadBoundary && m.sentAt.localeCompare(peerReadBoundary) <= 0,
                  );
                return (
                  <div
                    key={m.id}
                    className={`flex ${m.isOwn ? "justify-end" : "justify-start"}`}
                  >
                    <div
                      className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm shadow-sm ${
                        m.isOwn
                          ? "rounded-br-md bg-slate-900 text-white"
                          : "rounded-bl-md bg-white text-slate-800"
                      }`}
                    >
                      {!m.isOwn ? (
                        <p className="mb-1 text-xs font-medium text-slate-500">{m.fromUsername}</p>
                      ) : null}
                      {m.decryptError ? (
                        <p
                          className={
                            m.isOwn ? "text-amber-200" : "text-amber-800"
                          }
                        >
                          {m.decryptError}
                        </p>
                      ) : null}
                      {imgSrc ? (
                        <button
                          type="button"
                          className="mb-2 block w-full overflow-hidden rounded-lg focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:outline-none"
                          onClick={() => setLightboxUrl(imgSrc)}
                          aria-label="Perbesar gambar"
                        >
                          <img
                            src={imgSrc}
                            alt={m.text ? "Lampiran" : "Gambar"}
                            className="max-h-64 w-full cursor-zoom-in object-contain"
                          />
                        </button>
                      ) : null}
                      {m.text ? (
                        <p className="whitespace-pre-wrap wrap-break-word">{m.text}</p>
                      ) : null}
                      <p
                        className={`mt-1 flex items-center gap-1 text-[0.65rem] ${
                          m.isOwn ? "justify-end text-slate-400" : "text-slate-400"
                        }`}
                      >
                        <span>{new Date(m.sentAt).toLocaleString()}</span>
                        {m.isOwn ? (
                          ownReadByPeer ? (
                            <CheckCheck
                              className="h-3.5 w-3.5 shrink-0 text-sky-300"
                              aria-label="Dibaca lawan"
                            />
                          ) : (
                            <Check
                              className="h-3.5 w-3.5 shrink-0 opacity-70"
                              aria-label="Terkirim"
                            />
                          )
                        ) : null}
                      </p>
                    </div>
                  </div>
                );
              })
            )}
            <div ref={bottomRef} />
          </div>
        </ScrollArea>

        <form
          onSubmit={handleSubmit}
          className="shrink-0 border-t border-slate-200 bg-slate-50 p-4 md:p-6"
        >
          {socketError ? (
            <p className="mb-2 text-xs text-amber-700" role="alert">
              {socketError}
            </p>
          ) : null}
          {uploadError ? (
            <p className="mb-2 text-xs text-red-600" role="alert">
              {uploadError}
            </p>
          ) : null}

          {previewUrl && pendingFile ? (
            <div className="mb-3 flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
              <img
                src={previewUrl}
                alt=""
                className="h-20 w-20 shrink-0 rounded-lg object-cover"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium text-slate-700">{pendingFile.name}</p>
                <p className="mt-1 text-xs text-slate-500">
                  Tambahkan keterangan di bawah (opsional), lalu tekan Kirim.
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="shrink-0"
                onClick={clearPendingImage}
                aria-label="Batalkan gambar"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          ) : null}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/gif,image/webp"
            className="sr-only"
            onChange={handleImagePick}
          />
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-11 w-11 shrink-0"
              disabled={!e2eeReady || !connectionReady || uploading}
              aria-label="Pilih gambar"
              onClick={() => fileInputRef.current?.click()}
            >
              <ImagePlus className="h-5 w-5" />
            </Button>
            <Input
              placeholder={
                pendingFile
                  ? "Keterangan untuk gambar (opsional)…"
                  : "Tulis pesan atau pilih gambar lalu isi keterangan…"
              }
              className="h-11 border-slate-200"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onFocus={() => onChatInputFocusedForRead(peerId)}
              disabled={!e2eeReady || !connectionReady || uploading}
              autoComplete="off"
            />
            <Button
              type="submit"
              className="h-11 shrink-0 bg-slate-900 px-5 hover:bg-slate-800"
              disabled={!canSend}
            >
              {uploading ? "Mengunggah…" : pendingFile ? "Kirim gambar" : "Kirim"}
            </Button>
          </div>
        </form>
      </div>

      {lightboxUrl ? (
        <div
          className="fixed inset-0 z-100 flex items-center justify-center bg-black/85 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Pratinjau gambar"
          onClick={() => setLightboxUrl(null)}
        >
          <Button
            type="button"
            variant="secondary"
            size="icon"
            className="absolute top-4 right-4 z-101 h-10 w-10 rounded-full shadow-lg"
            onClick={(event) => {
              event.stopPropagation();
              setLightboxUrl(null);
            }}
            aria-label="Tutup"
          >
            <X className="h-5 w-5" />
          </Button>
          <img
            src={lightboxUrl}
            alt=""
            className="max-h-[90vh] max-w-full cursor-default object-contain"
            onClick={(event) => event.stopPropagation()}
          />
        </div>
      ) : null}
    </>
  );
};

export default ChatPeerPage;
