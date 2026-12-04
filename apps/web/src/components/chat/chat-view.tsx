"use client";

import {
  BookOpen,
  LoaderCircle,
  SendHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import {
  AssistantMessage,
  StepLine,
} from "@/components/chat/assistant-message";
import { PaperPicker } from "@/components/literature/paper-picker";
import { ABOUT_PARAMS } from "@/lib/chat-about";
import type {
  AgentStep,
  ChatAbout,
  ChatEvent,
  ChatMessage,
  Paper,
} from "@/lib/types";

const EXAMPLES = [
  "How many rows have a missing outcome?",
  "Does the average differ between groups?",
  "Show the number of records per month.",
  "Which columns are most strongly related?",
];

const ABOUT_EXAMPLES: Record<ChatAbout["kind"], string[]> = {
  dataset: [
    "What does this table contain?",
    "Which columns have the most missing values?",
    "Which columns are most strongly related?",
  ],
  column: [
    "How is this column distributed?",
    "Does missingness here differ between groups?",
    "Which other columns is this related to?",
  ],
  insight: [
    "Explain this finding in plain words.",
    "Does it hold within each group of another column?",
    "Could missing data explain it?",
  ],
  rq: [
    "Which columns could answer this question?",
    "What is missing to answer it fully?",
    "Run a first descriptive check for it.",
  ],
};

type Pending = {
  question: string;
  about: ChatAbout | null;
  papers: number | null; // how many papers were chosen for the question
  accepted: boolean; // saved by the API and added to `messages`
  status: string;
  steps: AgentStep[];
};

export function ChatView({
  projectId,
  chatId,
  initialMessages,
  initialAbout = null,
  aboutInUrl = false,
  onAboutChange,
  onBusyChange,
  onAnswered,
}: {
  projectId: number;
  chatId: number;
  initialMessages: ChatMessage[];
  /** The item the next question is asked from, shown above the question box. */
  initialAbout?: ChatAbout | null;
  /** The item came from the page address (the chat page on phones); drop it from there once
   * it is used or removed, so reloading the page does not attach it again. */
  aboutInUrl?: boolean;
  /** Called with null once the item is sent with a question or removed. */
  onAboutChange?: (about: ChatAbout | null) => void;
  /** Called with true when a question is sent and false when the answer (or an error) is in. */
  onBusyChange?: (busy: boolean) => void;
  /** Called after an answer is saved; the chat's title may have changed. */
  onAnswered?: () => void;
}) {
  const router = useRouter();
  const [messages, setMessages] = useState(initialMessages);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [about, setAbout] = useState(initialAbout);
  // The project's read papers, and those chosen for the questions (null: the data only).
  const [papers, setPapers] = useState<Paper[]>([]);
  const [paperIds, setPaperIds] = useState<number[] | null>(null);
  const chosen = paperIds?.filter((id) => papers.some((p) => p.id === id));
  const scope = chosen && chosen.length > 0 ? chosen : null;

  useEffect(() => {
    let live = true;
    fetch(`/api/projects/${projectId}/papers`)
      .then((r) => (r.ok ? (r.json() as Promise<Paper[]>) : []))
      .then((all) => {
        if (live) setPapers(all.filter((p) => p.status === "ready"));
      })
      .catch(() => {}); // without the list the chat simply offers no papers
    return () => {
      live = false;
    };
  }, [projectId]);

  function clearAbout() {
    setAbout(null);
    onAboutChange?.(null);
    if (aboutInUrl) {
      const url = new URL(window.location.href);
      for (const key of ABOUT_PARAMS) url.searchParams.delete(key);
      window.history.replaceState(null, "", url.pathname + url.search);
    }
  }
  const list = useRef<HTMLDivElement>(null);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Wider screens: scroll the message list itself. Narrow screens: the window scrolls.
    const el = list.current;
    if (el && getComputedStyle(el).overflowY === "auto")
      el.scrollTop = el.scrollHeight;
    else bottom.current?.scrollIntoView({ block: "end" });
  }, [messages.length, pending?.steps.length]);

  async function ask(question: string) {
    setError(null);
    const sentAbout = about;
    const sentPapers = scope;
    setPending({
      question,
      about: sentAbout,
      papers: sentPapers?.length ?? null,
      accepted: false,
      status: "Sending",
      steps: [],
    });
    onBusyChange?.(true);
    try {
      const res = await fetch(
        `/api/projects/${projectId}/chats/${chatId}/messages`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            content: question,
            // Only the reference: the API loads the item's facts itself.
            about: sentAbout && {
              kind: sentAbout.kind,
              id: sentAbout.id,
              column: sentAbout.column ?? null,
            },
            paper_ids: sentPapers,
          }),
        },
      );
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => null);
        throw new Error(
          typeof body?.detail === "string"
            ? body.detail
            : `The request failed (${res.status}).`,
        );
      }
      let done = false;
      for await (const event of readEvents(res.body)) {
        if (event.type === "accepted") {
          setMessages((m) => [
            ...m,
            {
              id: event.user_message_id,
              role: "user",
              content: question,
              created_at: new Date().toISOString(),
              kind: null,
              charts: [],
              steps: [],
              queries: [],
              grounding: null,
              usage: null,
              stopped: null,
              about: sentAbout,
              paper_scope: sentPapers ? { count: sentPapers.length } : null,
            },
          ]);
          setDraft("");
          // Sent with this question; follow-ups keep it through the chat history.
          if (sentAbout) clearAbout();
          setPending((p) => p && { ...p, accepted: true });
        } else if (event.type === "status") {
          setPending((p) => p && { ...p, status: event.text });
        } else if (event.type === "step") {
          setPending((p) => p && { ...p, steps: [...p.steps, event.step] });
        } else if (event.type === "done") {
          done = true;
          setMessages((m) => [...m, event.message]);
        }
      }
      if (!done)
        throw new Error(
          "The connection closed before the answer arrived. Reload the page to see it once it is saved.",
        );
      onAnswered?.();
      router.refresh(); // the chat title in the sidebar may have changed
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPending(null);
      onBusyChange?.(false);
    }
  }

  function submit() {
    const q = draft.trim();
    if (q && !pending) void ask(q);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {/* On wider screens this list scrolls on its own; the page around it stays still. */}
      <div
        ref={list}
        className="flex flex-col gap-6 md:-mx-5 md:min-h-0 md:flex-1 md:overflow-y-auto md:px-5"
      >
        {messages.length === 0 && !pending && (
          <div className="flex flex-col items-center gap-4 py-8 text-center">
            <span className="bg-brand-soft text-brand-fg grid h-11 w-11 place-items-center rounded-2xl">
              <Sparkles className="h-5 w-5" aria-hidden />
            </span>
            <div>
              <p className="font-medium">
                {about
                  ? `Ask about ${about.label}`
                  : "Ask a question about your data"}
              </p>
              <p className="text-muted mt-1 text-sm">
                Every number in the answer comes from a query you can inspect.
              </p>
            </div>
            <div className="flex max-w-xl flex-wrap justify-center gap-2">
              {(about ? ABOUT_EXAMPLES[about.kind] : EXAMPLES).map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setDraft(q)}
                  className="border-line bg-surface-2 text-muted hover:border-brand/50 hover:text-fg rounded-full border px-3 py-1.5 text-xs transition"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) =>
          m.role === "user" ? (
            <UserBubble
              key={m.id}
              text={m.content}
              about={m.about}
              papers={m.paper_scope?.count ?? null}
              askedBy={m.asked_by}
            />
          ) : (
            <AssistantMessage key={m.id} message={m} projectId={projectId} />
          ),
        )}
        {pending && (
          <>
            {!pending.accepted && (
              <UserBubble
                text={pending.question}
                about={pending.about}
                papers={pending.papers}
                muted
              />
            )}
            <div
              className="text-muted flex flex-col gap-1.5 text-sm wrap-anywhere"
              aria-live="polite"
            >
              {pending.steps.map((s, i) => (
                <StepLine key={i} step={s} index={i + 1} />
              ))}
              <p className="flex items-center gap-2">
                <LoaderCircle
                  className="text-brand h-3.5 w-3.5 animate-spin"
                  aria-hidden
                />
                {pending.status}…
              </p>
            </div>
          </>
        )}
        <div ref={bottom} />
      </div>

      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </p>
      )}

      <form
        data-edit
        className="border-line bg-surface/95 sticky bottom-0 -mx-5 -mb-5 border-t px-5 py-4 backdrop-blur"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {about && (
          <p className="bg-brand-soft text-brand-fg mb-2 flex w-fit max-w-full items-center gap-1.5 rounded-full py-0.5 pr-1 pl-3 text-xs">
            <span className="truncate">
              Asking about <span className="font-medium">{about.label}</span>
            </span>
            <button
              type="button"
              onClick={clearAbout}
              disabled={!!pending}
              className="hover:bg-brand/15 grid h-5 w-5 shrink-0 place-items-center rounded-full"
              aria-label="Ask without this item"
              title="Ask without this item"
            >
              <X className="h-3 w-3" aria-hidden />
            </button>
          </p>
        )}
        {papers.length > 0 && (
          <PaperScope
            papers={papers}
            chosen={scope}
            onChoose={setPaperIds}
            disabled={!!pending}
          />
        )}
        <div className="border-line-strong bg-surface focus-within:border-brand flex items-end gap-2 rounded-xl border p-2 shadow-xs transition focus-within:ring-4 focus-within:ring-(--ring)">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            rows={2}
            maxLength={4000}
            placeholder="Ask about your data… (Enter to send, Shift+Enter for a new line)"
            aria-label="Question"
            className="placeholder:text-subtle max-h-48 min-h-[2.75rem] flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none"
          />
          <button
            disabled={!!pending || !draft.trim()}
            className="btn btn-primary h-9 w-9 shrink-0 rounded-lg p-0"
            aria-label={pending ? "Working" : "Ask"}
          >
            {pending ? (
              <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <SendHorizontal className="h-4 w-4" aria-hidden />
            )}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Whether the next question may also use papers, and which. The data is always used. */
function PaperScope({
  papers,
  chosen,
  onChoose,
  disabled,
}: {
  papers: Paper[];
  chosen: number[] | null;
  onChoose: (ids: number[] | null) => void;
  disabled: boolean;
}) {
  const picker = (label: string) => (
    <PaperPicker
      papers={papers}
      chosen={chosen}
      onChoose={onChoose}
      disabled={disabled}
      label={label}
      emptyMeans="none"
    />
  );
  if (!chosen)
    return (
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="text-subtle">Answering from your data.</span>
        <button
          type="button"
          className="link"
          disabled={disabled}
          onClick={() => onChoose(papers.map((p) => p.id))}
        >
          {papers.length === 1
            ? "Also use your paper"
            : `Also use all ${papers.length} papers`}
        </button>
        {papers.length > 1 && picker("Choose papers")}
      </div>
    );
  const all = chosen.length === papers.length;
  const only =
    chosen.length === 1 ? papers.find((p) => p.id === chosen[0]) : undefined;
  return (
    <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      <p className="bg-brand-soft text-brand-fg flex w-fit max-w-full items-center gap-1.5 rounded-full py-0.5 pr-1 pl-3">
        <BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="truncate">
          Data and{" "}
          <span className="font-medium">
            {only
              ? (only.title ?? only.filename)
              : all
                ? `all ${papers.length} papers`
                : `${chosen.length} chosen papers`}
          </span>
        </span>
        <button
          type="button"
          onClick={() => onChoose(null)}
          disabled={disabled}
          className="hover:bg-brand/15 grid h-5 w-5 shrink-0 place-items-center rounded-full"
          aria-label="Answer from the data only"
          title="Answer from the data only"
        >
          <X className="h-3 w-3" aria-hidden />
        </button>
      </p>
      {picker("Change")}
    </div>
  );
}

function UserBubble({
  text,
  about,
  papers,
  askedBy,
  muted,
}: {
  text: string;
  about?: ChatAbout | null;
  papers?: number | null; // papers chosen for the question
  askedBy?: string | null; // someone else, in a shared chat
  muted?: boolean;
}) {
  return (
    <div
      className={`ml-auto flex max-w-[85%] flex-col items-end gap-1 wrap-anywhere ${muted ? "opacity-70" : ""}`}
    >
      {(about || papers || askedBy) && (
        <p className="text-subtle max-w-full truncate text-xs">
          {[
            askedBy && `Asked by ${askedBy}`,
            about && `About ${about.label}`,
            papers && `With ${papers} paper${papers === 1 ? "" : "s"}`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      <p className="bg-brand rounded-2xl rounded-br-md px-4 py-2.5 text-sm whitespace-pre-wrap text-white shadow-sm dark:text-[#0b0c0f]">
        {text}
      </p>
    </div>
  );
}

/** Parse a server-sent event stream of `data: {json}` lines. */
export async function* readEvents<T = ChatEvent>(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<T> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let end: number;
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      const chunk = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const data = chunk
        .split("\n")
        .filter((l) => l.startsWith("data: "))
        .map((l) => l.slice(6))
        .join("\n");
      if (data) yield JSON.parse(data) as T;
    }
  }
}
