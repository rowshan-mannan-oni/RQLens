"use client";

import { LoaderCircle, Maximize2, MessagesSquare, Plus, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { AskAboutContext } from "@/components/chat/ask-about";
import { ChatView } from "@/components/chat/chat-view";
import { aboutToParams } from "@/lib/chat-about";
import type { Chat, ChatAbout, ChatDetail } from "@/lib/types";

/** Same breakpoint as Tailwind's md, below which the bubble links to the chat page. */
const WIDE = "(min-width: 48rem)";

type Loaded = {
  chats: Chat[];
  detail: ChatDetail | null;
  /** Bumped when the messages changed elsewhere, so ChatView starts again from them. */
  version: number;
};

/**
 * A chat bubble on every project page except the chat page. On wider screens it opens a side
 * panel over the page with the same chats as the chat page; on phones it links to the chat
 * page. The panel is hidden rather than removed when closed, so an answer that is still
 * arriving keeps streaming, and a dot on the bubble says when it is in.
 *
 * It also provides AskAboutContext to the page: "Ask about this" opens the panel with the item
 * attached to the next question, in the current chat if it is still empty, else in a new one.
 */
export function ChatBubble({
  projectId,
  children,
}: {
  projectId: number;
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const base = `/projects/${projectId}`;
  // Inside "Ask AI" the chats have the whole page; the bubble would only repeat them.
  const onChatPage = pathname.startsWith(`${base}/ask`);

  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [unread, setUnread] = useState(false);
  const [about, setAbout] = useState<ChatAbout | null>(null);
  const shown = open && !onChatPage;
  const shownRef = useRef(shown);
  const panel = useRef<HTMLElement>(null);
  const bubble = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    shownRef.current = shown;
    if (shown) panel.current?.focus();
  }, [shown]);

  /**
   * Load the chat list and one chat: `chatId`, else the current one, else the most recent.
   * Returns that chat (null when there is none), or undefined when loading failed.
   */
  async function load(chatId?: number): Promise<ChatDetail | null | undefined> {
    setLoading(true);
    setError(null);
    try {
      const chats = await getJson<Chat[]>(`/api/projects/${projectId}/chats`);
      const wanted = chatId ?? loaded?.detail?.chat.id;
      const id = chats.some((c) => c.id === wanted) ? wanted : chats[0]?.id;
      const detail = id
        ? await getJson<ChatDetail>(`/api/projects/${projectId}/chats/${id}`)
        : null;
      setLoaded((prev) => ({
        chats,
        detail,
        version:
          (prev?.version ?? 0) + (sameMessages(prev?.detail, detail) ? 0 : 1),
      }));
      return detail;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return undefined;
    } finally {
      setLoading(false);
    }
  }

  async function refreshList() {
    try {
      const chats = await getJson<Chat[]>(`/api/projects/${projectId}/chats`);
      setLoaded((prev) => prev && { ...prev, chats });
    } catch {
      // The list only supplies titles; the next open loads it again.
    }
  }

  async function newChat() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/chats`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!res.ok) throw new Error(await errorText(res));
      const chat = (await res.json()) as Chat;
      setLoaded((prev) => ({
        chats: [chat, ...(prev?.chats ?? []).filter((c) => c.id !== chat.id)],
        detail: { chat, messages: [] },
        version: (prev?.version ?? 0) + 1,
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  function openPanel() {
    setOpen(true);
    setUnread(false);
    // Pick up questions asked on the chat page since the panel last loaded.
    if (!busy) void load();
  }

  function closePanel() {
    setOpen(false);
    // The bubble is hidden while the panel is open; focus it once it is back.
    requestAnimationFrame(() => bubble.current?.focus());
  }

  function onBusyChange(value: boolean) {
    setBusy(value);
    if (!value && !shownRef.current) setUnread(true);
  }

  async function askAbout(item: ChatAbout) {
    if (!window.matchMedia(WIDE).matches) {
      router.push(`${base}/ask/data?${aboutToParams(item)}`);
      return;
    }
    setOpen(true);
    setUnread(false);
    if (busy) {
      setError(
        "An answer is still coming in. Ask about this item once it is done.",
      );
      return;
    }
    setAbout(item);
    // Fresh, so a chat that got questions since it was loaded is not taken for empty.
    const current = await load();
    if (current === undefined) return; // the error is shown
    if (current && current.messages.length === 0) {
      // Still empty: use it, starting ChatView again so it shows the item.
      setLoaded((prev) => prev && { ...prev, version: prev.version + 1 });
    } else {
      await newChat();
    }
  }

  const detail = loaded?.detail;

  return (
    <AskAboutContext value={askAbout}>
      {children}
      {!onChatPage && (
        <>
          {/* Room below the page, so its last lines can scroll up past the bubble. */}
          <div aria-hidden className="h-16" />
          {/* Phones: the chat page already fits the screen. */}
          <Link
            href={`${base}/ask/data`}
            aria-label="Ask about your data"
            className="btn btn-primary shadow-pop fixed right-5 bottom-5 z-40 h-12 w-12 rounded-full p-0 md:hidden"
          >
            <MessagesSquare className="h-5 w-5" aria-hidden />
          </Link>
          <button
            ref={bubble}
            type="button"
            onClick={shown ? closePanel : openPanel}
            aria-label={shown ? "Close" : "Ask about your data"}
            title="Ask about your data"
            aria-expanded={shown}
            aria-controls="chat-panel"
            className={`btn btn-primary shadow-pop fixed right-6 bottom-6 z-40 hidden h-12 w-12 rounded-full p-0 md:inline-flex ${shown ? "md:hidden" : ""}`}
          >
            {busy ? (
              <LoaderCircle className="h-5 w-5 animate-spin" aria-hidden />
            ) : (
              <MessagesSquare className="h-5 w-5" aria-hidden />
            )}
            {unread && (
              <span className="border-surface absolute -top-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 bg-emerald-500">
                <span className="sr-only">New answer</span>
              </span>
            )}
          </button>
        </>
      )}

      <aside
        id="chat-panel"
        ref={panel}
        tabIndex={-1}
        aria-label="Ask about your data"
        inert={!shown}
        onKeyDown={(e) => e.key === "Escape" && closePanel()}
        className={`border-line bg-surface shadow-pop fixed inset-y-0 right-0 z-40 flex w-[min(420px,100vw)] flex-col border-l transition-[translate,visibility] duration-200 outline-none ${shown ? "visible translate-x-0" : "invisible translate-x-full max-md:hidden"}`}
      >
        <header className="border-line flex items-center gap-2 border-b px-4 py-3">
          <MessagesSquare className="text-brand h-4 w-4 shrink-0" aria-hidden />
          {loaded && loaded.chats.length > 0 && detail ? (
            <select
              value={detail.chat.id}
              onChange={(e) => void load(Number(e.target.value))}
              disabled={busy || loading}
              aria-label="Data chat"
              className="hover:bg-surface-3 min-w-0 flex-1 truncate rounded-md bg-transparent px-1 py-1 text-sm font-semibold outline-none focus-visible:ring-4 focus-visible:ring-(--ring)"
            >
              {loaded.chats.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          ) : (
            <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
              Ask about your data
            </h2>
          )}
          {loading && (
            <LoaderCircle
              className="text-subtle h-4 w-4 shrink-0 animate-spin"
              aria-label="Loading"
            />
          )}
          <button
            type="button"
            onClick={() => void newChat()}
            disabled={busy || loading}
            className="btn btn-sm btn-ghost"
            title="New chat"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden />
            <span className="sr-only">New chat</span>
          </button>
          <Link
            href={
              detail ? `${base}/ask/data/${detail.chat.id}` : `${base}/ask/data`
            }
            onClick={() => setOpen(false)}
            className="btn btn-sm btn-ghost"
            title="Open full view"
          >
            <Maximize2 className="h-3.5 w-3.5" aria-hidden />
            <span className="sr-only">Open full view</span>
          </Link>
          <button
            type="button"
            onClick={closePanel}
            className="btn btn-sm btn-ghost"
            title="Close"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
            <span className="sr-only">Close</span>
          </button>
        </header>

        {error && (
          <p className="mx-4 mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
            {error}
          </p>
        )}

        {/* Same padding as the chat page's card, which ChatView's layout expects. */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-5">
          {detail ? (
            <ChatView
              key={`${detail.chat.id}:${loaded.version}`}
              projectId={projectId}
              chatId={detail.chat.id}
              initialMessages={detail.messages}
              initialAbout={about}
              onAboutChange={setAbout}
              onBusyChange={onBusyChange}
              onAnswered={() => void refreshList()}
            />
          ) : (
            loaded &&
            !loading && (
              <div className="flex flex-col items-center gap-3 py-12 text-center">
                <p className="font-medium">Chat with your data</p>
                <p className="text-muted text-sm">
                  Ask questions about the datasets in this project.
                </p>
                <button
                  type="button"
                  onClick={() => void newChat()}
                  className="btn btn-primary mt-1"
                >
                  <Plus className="h-4 w-4" aria-hidden />
                  Start a chat
                </button>
              </div>
            )
          )}
        </div>
      </aside>
    </AskAboutContext>
  );
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(await errorText(res));
  return (await res.json()) as T;
}

async function errorText(res: Response): Promise<string> {
  const body = await res.json().catch(() => null);
  return typeof body?.detail === "string"
    ? body.detail
    : `The request failed (${res.status}).`;
}

function sameMessages(
  a: ChatDetail | null | undefined,
  b: ChatDetail | null,
): boolean {
  if (!a || !b || a.chat.id !== b.chat.id) return false;
  return (
    a.messages.length === b.messages.length &&
    a.messages.at(-1)?.id === b.messages.at(-1)?.id
  );
}
