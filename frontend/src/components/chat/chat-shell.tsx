"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { ChevronLeft } from "lucide-react";
import { useChatContext } from "@/components/chat/chat-provider";
import { cn } from "@/lib/utils";

const getInitials = (name: string) =>
  name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

function formatMessageTimeShort(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

export function ChatShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const {
    currentUser,
    contacts,
    logout,
    getPeerDisplayName,
    hackerThreadList,
    hackerRoomsError,
  } = useChatContext();
  const [search, setSearch] = useState("");
  const [isContactsOpen, setIsContactsOpen] = useState(false);
  const [logoutPending, setLogoutPending] = useState(false);

  const handleLogout = async () => {
    setLogoutPending(true);
    try {
      await logout();
    } finally {
      setLogoutPending(false);
    }
  };

  const activePeerId = useMemo(() => {
    const match = pathname.match(/^\/chat\/([^/]+)$/);
    return match?.[1] ?? null;
  }, [pathname]);

  const observeParams = useMemo(() => {
    const m = pathname.match(/^\/observe\/([^/]+)\/([^/]+)$/);
    if (!m) {
      return null;
    }
    return { participantA: m[1], participantB: m[2] };
  }, [pathname]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      if (isContactsOpen) {
        event.preventDefault();
        setIsContactsOpen(false);
        return;
      }
      if (observeParams || activePeerId) {
        event.preventDefault();
        router.push("/");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isContactsOpen, activePeerId, observeParams, router]);

  const filteredContacts = useMemo(
    () =>
      contacts.filter((contact) => {
        const label = getPeerDisplayName(contact.id).toLowerCase();
        return (
          label.includes(search.toLowerCase()) ||
          contact.username.toLowerCase().includes(search.toLowerCase())
        );
      }),
    [contacts, search, getPeerDisplayName],
  );

  const filteredObservedRooms = useMemo(() => {
    const q = search.toLowerCase().trim();
    if (!q) {
      return hackerThreadList;
    }
    return hackerThreadList.filter((r) => {
      const hay = `${r.participantAUsername} ${r.participantBUsername} ${r.roomId}`.toLowerCase();
      return hay.includes(q);
    });
  }, [hackerThreadList, search]);

  const activeContact = activePeerId
    ? (contacts.find((c) => c.id === activePeerId) ?? null)
    : null;

  const renderContactList = (closeAfterSelect = false) => {
    if (currentUser?.role === "hacker") {
      return (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="shrink-0 border-b border-slate-200 px-4 py-4">
            <h1 className="text-lg font-semibold text-slate-900">Mode hacker</h1>
            <p className="mt-2 text-xs text-amber-800">
              Buka percakapan antar pengguna (hanya ciphertext).
            </p>
            {currentUser ? (
              <>
                <p className="mt-2 text-xs text-slate-400">
                  Anda:{" "}
                  <span className="font-medium text-slate-600">{currentUser.username}</span>
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-3 w-full border-slate-200"
                  disabled={logoutPending}
                  onClick={() => void handleLogout()}
                >
                  {logoutPending ? "Keluar…" : "Keluar"}
                </Button>
              </>
            ) : null}
            <Input
              placeholder="Cari percakapan…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="mt-4 border-slate-200"
            />
          </div>
          <ScrollArea className="min-h-0 flex-1">
            {hackerRoomsError ? (
              <p className="px-4 py-6 text-sm text-red-600">{hackerRoomsError}</p>
            ) : filteredObservedRooms.length === 0 ? (
              <p className="px-4 py-6 text-sm text-slate-500">
                {hackerThreadList.length === 0
                  ? "Belum ada percakapan terekam di server."
                  : "Tidak ada hasil pencarian."}
              </p>
            ) : (
              filteredObservedRooms.map((room) => {
                const href = `/observe/${room.participantA}/${room.participantB}`;
                const isActive =
                  observeParams?.participantA === room.participantA &&
                  observeParams?.participantB === room.participantB;
                const title = `${room.participantAUsername} ↔ ${room.participantBUsername}`;
                const timeLabel = formatMessageTimeShort(room.lastSentAt);
                return (
                  <Link
                    key={room.roomId}
                    href={href}
                    scroll={false}
                    onClick={() => {
                      if (closeAfterSelect) {
                        setIsContactsOpen(false);
                      }
                    }}
                    className={`flex w-full items-start gap-3 border-b border-slate-100 px-4 py-3 text-left transition hover:bg-slate-50 ${
                      isActive ? "bg-slate-100/80" : "bg-white"
                    }`}
                  >
                    <Avatar className="mt-0.5 h-10 w-10 shrink-0">
                      <AvatarFallback className="bg-amber-100 text-sm font-medium text-amber-900">
                        {getInitials(`${room.participantAUsername} ${room.participantBUsername}`)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-sm font-medium text-slate-900">{title}</p>
                        <span className="shrink-0 text-xs text-slate-400">{timeLabel}</span>
                      </div>
                      <p className="mt-1 truncate text-xs text-slate-500">
                        {room.lastPreview ??
                          `${room.messageCount} pesan · ${new Date(room.lastSentAt).toLocaleString()}`}
                      </p>
                    </div>
                  </Link>
                );
              })
            )}
          </ScrollArea>
        </div>
      );
    }

    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="shrink-0 border-b border-slate-200 px-4 py-4">
          <h1 className="text-lg font-semibold text-slate-900">Chatroom</h1>
          {currentUser ? (
            <>
              <p className="mt-2 text-xs text-slate-400">
                Anda: <span className="font-medium text-slate-600">{currentUser.username}</span>
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-3 w-full border-slate-200"
                disabled={logoutPending}
                onClick={() => void handleLogout()}
              >
                {logoutPending ? "Keluar…" : "Keluar"}
              </Button>
            </>
          ) : null}

          <Input
            placeholder="Cari username…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="mt-4 border-slate-200"
          />
        </div>

        <ScrollArea className="min-h-0 flex-1">
          {filteredContacts.length === 0 ? (
            <p className="px-4 py-6 text-sm text-slate-500">
              {contacts.length === 0
                ? "Belum ada pengguna lain. Undang teman mendaftar."
                : "Kontak tidak ditemukan."}
            </p>
          ) : (
            filteredContacts.map((contact) => {
              const isActive = activePeerId === contact.id;

              return (
                <Link
                  key={contact.id}
                  href={`/chat/${contact.id}`}
                  scroll={false}
                  onClick={() => {
                    if (closeAfterSelect) {
                      setIsContactsOpen(false);
                    }
                  }}
                  className={`flex w-full items-start gap-3 border-b border-slate-100 px-4 py-3 text-left transition hover:bg-slate-50 ${
                    isActive ? "bg-slate-100/80" : "bg-white"
                  }`}
                >
                  <div className="relative mt-0.5">
                    <Avatar className="h-10 w-10">
                      <AvatarFallback className="bg-slate-200 text-sm font-medium text-slate-700">
                        {getInitials(getPeerDisplayName(contact.id))}
                      </AvatarFallback>
                    </Avatar>
                    {contact.online ? (
                      <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-white bg-emerald-500" />
                    ) : null}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-sm font-medium text-slate-900">
                        {getPeerDisplayName(contact.id)}
                      </p>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {(contact.unreadCount ?? 0) > 0 ? (
                          <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-slate-900 px-1.5 text-[0.65rem] font-semibold text-white tabular-nums">
                            {(contact.unreadCount ?? 0) > 99 ? "99+" : contact.unreadCount}
                          </span>
                        ) : null}
                        <span className="text-xs text-slate-400">{contact.time}</span>
                      </span>
                    </div>
                    <p className="mt-1 truncate text-xs text-slate-500">{contact.lastMessage}</p>
                  </div>
                </Link>
              );
            })
          )}
        </ScrollArea>
      </div>
    );
  };

  return (
    <main className="min-h-screen bg-slate-100 p-4 md:p-6">
      <section className="mx-auto flex h-[calc(100vh-2rem)] w-full max-w-6xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm md:h-[calc(100vh-3rem)]">
        <aside className="hidden min-h-0 border-r border-slate-200 md:flex md:w-80 md:min-w-80 md:flex-col">
          {renderContactList()}
        </aside>

        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-white px-3 py-3 md:hidden">
            <div className="flex min-w-0 flex-1 items-center gap-1">
              {observeParams && currentUser?.role === "hacker" ? (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="shrink-0"
                    onClick={() => router.push("/")}
                    aria-label="Tutup pengamatan"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </Button>
                  <span className="truncate text-sm font-semibold text-slate-900">
                    Pengamatan ciphertext
                  </span>
                </>
              ) : activePeerId && activeContact ? (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="shrink-0"
                    onClick={() => router.push("/")}
                    aria-label="Tutup percakapan"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </Button>
                  <span className="truncate text-sm font-semibold text-slate-900">
                    {getPeerDisplayName(activePeerId)}
                  </span>
                </>
              ) : (
                <span className="truncate pl-1 text-base font-semibold text-slate-900">
                  {currentUser?.role === "hacker" ? "Mode hacker" : "Chatroom"}
                </span>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0 border-slate-200"
              disabled={logoutPending}
              onClick={() => void handleLogout()}
            >
              Keluar
            </Button>
            <Sheet open={isContactsOpen} onOpenChange={setIsContactsOpen}>
              <SheetTrigger
                type="button"
                className={cn(buttonVariants({ variant: "outline", size: "sm" }), "shrink-0")}
              >
                {currentUser?.role === "hacker" ? "Room" : "Kontak"}
              </SheetTrigger>
              <SheetContent side="left" className="h-full w-80 gap-0 p-0 min-h-0">
                <SheetHeader className="sr-only">
                  <SheetTitle>
                    {currentUser?.role === "hacker" ? "Percakapan diamati" : "Daftar Kontak"}
                  </SheetTitle>
                </SheetHeader>
                {renderContactList(true)}
              </SheetContent>
            </Sheet>
          </div>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
        </section>
      </section>
    </main>
  );
}
