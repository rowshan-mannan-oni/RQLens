"use client";

import {
  AlertTriangle,
  BookOpen,
  FileText,
  LoaderCircle,
  SendHorizontal,
  ShieldCheck,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { ChatExport } from "@/components/ask/chat-export";
import { readEvents } from "@/components/chat/chat-view";
import { PaperPicker } from "@/components/literature/paper-picker";
import { PdfReader } from "@/components/literature/pdf-reader";
import {
  ANSWER_KINDS,
  SweepAnswers,
  SweepPlan,
} from "@/components/literature/paper-sweep";
import type {
  Citation,
  Paper,
  PaperChatCitation,
  PaperChatMessage,
  PaperChatStatement,
  PaperSweep,
  SweepAnswerKind,
} from "@/lib/types";

type Event =
  | { type: "accepted"; user_message_id: number; id: number }
  | { type: "status"; text: string }
  | { type: "done"; message: PaperChatMessage };

type Pending = { question: string; accepted: boolean; status: string };
// A sweep answer's citations come with it; an answer's are read from the message.
type Open = {
  messageId: number;
  paperId: number;
  index: number;
  citations?: Citation[];
};
type Mode = "quick" | "each";

export const EXAMPLES = [
  "Which papers used a randomised design, and what were the sample sizes?",
  "What limitations do the authors report?",
  "How do the papers measure the main outcome?",
  "Where do the findings disagree?",
];

/**
 * Ask questions of the project's papers. Answers are short statements, each citing sentences
 * of the papers; a citation opens the PDF at that sentence. `scope` limits the papers asked
 * (null: every ready paper), e.g. the papers matching the literature search.
 */
export function PaperChat({
  projectId,
  chatId,
  initialMessages,
  papers,
  initialScope,
  initialQuestion = null,
  canAsk,
  tables = [],
}: {
  projectId: number;
  chatId: number;
  initialMessages: PaperChatMessage[];
  papers: Paper[];
  initialScope: number[] | null;
  initialQuestion?: string | null; // asked once on arrival, e.g. from the literature page
  canAsk: boolean;
  tables?: { id: number; name: string }[]; // for "Add as a column"
}) {
  const router = useRouter();
  const [messages, setMessages] = useState(initialMessages);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A question from the address that cannot be asked at once waits in the box instead.
  const askAtOnce = Boolean(
    initialQuestion && canAsk && initialMessages.length === 0,
  );
  const [draft, setDraft] = useState(
    initialQuestion && !askAtOnce ? initialQuestion : "",
  );
  const [scope, setScope] = useState<number[] | null>(initialScope);
  const [open, setOpen] = useState<Open | null>(null);
  // Quick answer (search the papers) or ask each paper in turn (one answer per paper).
  const [mode, setMode] = useState<Mode>("quick");
  const [kind, setKind] = useState<SweepAnswerKind>("text");
  const [plan, setPlan] = useState<{
    question: string;
    kind: SweepAnswerKind;
  } | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const asked = useRef(false);

  const byId = new Map(papers.map((p) => [p.id, p]));
  const ready = papers.filter((p) => p.status === "ready");
  const scoped = scope
    ? scope.filter((id) => byId.get(id)?.status === "ready")
    : null;

  useEffect(() => {
    const el = list.current;
    if (el && getComputedStyle(el).overflowY === "auto")
      el.scrollTop = el.scrollHeight;
    else bottom.current?.scrollIntoView({ block: "end" });
  }, [messages.length, pending?.status]);

  // A question typed on the literature page: ask it once, and drop it from the address so a
  // refresh does not ask it again.
  useEffect(() => {
    if (asked.current || !initialQuestion) return;
    asked.current = true;
    const url = new URL(window.location.href);
    url.searchParams.delete("q");
    // Through the router: a plain replaceState is undone by the redirect that brought us here.
    router.replace(url.pathname + url.search, { scroll: false });
    if (askAtOnce) void ask(initialQuestion);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The chosen papers stay in the address (`papers=1,2,3`), so a refresh keeps them.
  function chooseScope(ids: number[] | null) {
    setScope(ids);
    const url = new URL(window.location.href);
    if (ids) url.searchParams.set("papers", ids.join(","));
    else url.searchParams.delete("papers");
    window.history.replaceState(window.history.state, "", url);
  }

  async function ask(question: string) {
    setError(null);
    setPending({ question, accepted: false, status: "Sending" });
    try {
      const res = await fetch(
        `/api/projects/${projectId}/paper-chats/${chatId}/messages`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: question, paper_ids: scoped }),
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
      for await (const event of readEvents<Event>(res.body)) {
        if (event.type === "accepted") {
          setMessages((m) => [
            ...m,
            {
              id: event.user_message_id,
              role: "user",
              content: question,
              created_at: new Date().toISOString(),
              kind: null,
              statements: [],
              reason: null,
              sources: [],
              scope: {
                count: scoped?.length ?? ready.length,
                paper_ids: scoped,
              },
              retrieval: null,
              usage: null,
            },
          ]);
          setDraft("");
          setPending((p) => p && { ...p, accepted: true });
        } else if (event.type === "status") {
          setPending((p) => p && { ...p, status: event.text });
        } else if (event.type === "done") {
          done = true;
          setMessages((m) => [...m, event.message]);
        }
      }
      if (!done)
        throw new Error(
          "The connection closed before the answer arrived. Reload the page to see it once it is saved.",
        );
      router.refresh(); // the chat title in the sidebar may have changed
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPending(null);
    }
  }

  function submit() {
    const q = draft.trim();
    if (!q || pending || !canAsk || plan) return;
    if (mode === "each") setPlan({ question: q, kind });
    else void ask(q);
  }

  function sweepStarted(sweep: PaperSweep) {
    const now = new Date().toISOString();
    const empty = {
      kind: null,
      statements: [],
      reason: null,
      sources: [],
      scope: null,
      retrieval: null,
      usage: null,
    };
    setMessages((m) => [
      ...m,
      {
        ...empty,
        id: -sweep.id, // the saved question's id is not needed here
        role: "user",
        content: sweep.question,
        created_at: now,
        mode: "each",
        scope: { count: sweep.answers.length, paper_ids: scoped },
      },
      {
        ...empty,
        id: sweep.message_id,
        role: "assistant",
        content: "",
        created_at: now,
        kind: "sweep",
        sweep,
      },
    ]);
    setPlan(null);
    setDraft("");
    router.refresh(); // the chat title in the sidebar may have changed
  }

  // The reader: the clicked citation's paper, with every citation of that answer in it.
  const openMessage = open && messages.find((m) => m.id === open.messageId);
  const openPaper = open ? byId.get(open.paperId) : undefined;
  const openCitations = open?.citations
    ? open.citations
    : openMessage && open
      ? paperCitations(openMessage, open.paperId)
      : [];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div
        ref={list}
        className="flex flex-col gap-6 md:-mx-5 md:min-h-0 md:flex-1 md:overflow-y-auto md:px-5"
      >
        {messages.length === 0 && !pending && (
          <div className="flex flex-col items-center gap-4 py-8 text-center">
            <span className="bg-brand-soft text-brand-fg grid h-11 w-11 place-items-center rounded-2xl">
              <BookOpen className="h-5 w-5" aria-hidden />
            </span>
            <div>
              <p className="font-medium">Ask a question about your papers</p>
              <p className="text-muted mt-1 max-w-md text-sm">
                The answer cites the sentences it rests on. Click a citation to
                open the paper at that line.
              </p>
            </div>
            <div className="flex max-w-xl flex-wrap justify-center gap-2">
              {EXAMPLES.map((q) => (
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
            <UserBubble key={m.id} message={m} />
          ) : m.kind === "sweep" && m.sweep ? (
            <SweepAnswers
              key={m.id}
              projectId={projectId}
              chatId={chatId}
              messageId={m.id}
              initial={m.sweep}
              papers={byId}
              tables={tables}
              canEdit={canAsk}
              onCite={(paperId, citations, index) =>
                setOpen({ messageId: m.id, paperId, index, citations })
              }
            />
          ) : (
            <Answer
              key={m.id}
              message={m}
              papers={byId}
              exportFrom={{ projectId, chatId }}
              onCite={(paperId, passageId) => {
                const index = paperCitations(m, paperId).findIndex(
                  (c) => c.passage_id === passageId,
                );
                setOpen({
                  messageId: m.id,
                  paperId,
                  index: Math.max(0, index),
                });
              }}
            />
          ),
        )}
        {pending && (
          <>
            {!pending.accepted && (
              <p className="bg-brand ml-auto max-w-[85%] rounded-2xl rounded-br-md px-4 py-2.5 text-sm whitespace-pre-wrap text-white opacity-70 shadow-sm dark:text-[#0b0c0f]">
                {pending.question}
              </p>
            )}
            <p
              className="text-muted flex items-center gap-2 text-sm"
              aria-live="polite"
            >
              <LoaderCircle
                className="text-brand h-3.5 w-3.5 animate-spin"
                aria-hidden
              />
              {pending.status}…
            </p>
          </>
        )}
        <div ref={bottom} />
      </div>

      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </p>
      )}

      {canAsk && (
        <form
          className="border-line bg-surface/95 sticky bottom-0 -mx-5 -mb-5 border-t px-5 py-4 backdrop-blur"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {plan && (
            <SweepPlan
              projectId={projectId}
              chatId={chatId}
              question={plan.question}
              kind={plan.kind}
              paperIds={scoped}
              onStarted={sweepStarted}
              onCancel={() => setPlan(null)}
            />
          )}
          <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
            <div
              role="radiogroup"
              aria-label="How to answer"
              className="bg-surface-3 flex w-fit gap-1 rounded-lg p-0.5"
            >
              {(
                [
                  ["quick", "Quick answer"],
                  ["each", "Ask each paper"],
                ] as const
              ).map(([value, text]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={mode === value}
                  disabled={!!pending || !!plan}
                  onClick={() => setMode(value)}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    mode === value
                      ? "bg-surface text-fg shadow-xs"
                      : "text-muted hover:text-fg"
                  }`}
                >
                  {text}
                </button>
              ))}
            </div>
            {mode === "each" ? (
              <label className="text-subtle flex items-center gap-1.5">
                Answer as
                <select
                  value={kind}
                  disabled={!!plan}
                  onChange={(e) => setKind(e.target.value as SweepAnswerKind)}
                  className="input w-auto px-2 py-1 text-xs"
                >
                  {(Object.keys(ANSWER_KINDS) as SweepAnswerKind[]).map((k) => (
                    <option key={k} value={k}>
                      {ANSWER_KINDS[k]}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <span className="text-subtle">
              {mode === "each"
                ? "Reads every paper on its own: one answer per paper, in a table. You see the tokens it takes first."
                : "Searches the papers and answers from the best passages."}
            </span>
          </div>
          <ScopeBar
            scoped={scoped}
            ready={ready}
            papers={byId}
            onChoose={chooseScope}
            disabled={!!pending}
          />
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
              placeholder="Ask about your papers… (Enter to send, Shift+Enter for a new line)"
              aria-label="Question"
              className="placeholder:text-subtle max-h-48 min-h-[2.75rem] flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none"
            />
            <button
              disabled={
                !!pending ||
                !!plan ||
                !draft.trim() ||
                (scoped ? scoped.length === 0 : ready.length === 0)
              }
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
      )}

      {open && openPaper && openCitations.length > 0 && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/20 lg:hidden"
            onClick={() => setOpen(null)}
            aria-hidden
          />
          <div className="shadow-pop fixed inset-y-0 right-0 z-50 w-full max-w-[min(42rem,100vw)] lg:w-[46vw]">
            <PdfReader
              projectId={projectId}
              paper={openPaper}
              columnLabel="Cited in the answer"
              citations={openCitations}
              index={Math.min(open.index, openCitations.length - 1)}
              onIndex={(index) => setOpen({ ...open, index })}
              onClose={() => setOpen(null)}
            />
          </div>
        </>
      )}
    </div>
  );
}

/** The answer's citations of one paper, once per sentence, in reading order. */
function paperCitations(m: PaperChatMessage, paperId: number): Citation[] {
  const seen = new Map<number, Citation>();
  for (const s of m.statements)
    for (const c of s.citations)
      if (
        c.paper_id === paperId &&
        c.passage_id != null &&
        !seen.has(c.passage_id)
      )
        seen.set(c.passage_id, {
          passage_id: c.passage_id,
          label: c.label.split(":").slice(1).join(":"),
          page: c.page,
          quote: c.quote,
          score: c.score,
          verified: c.verified,
        });
  return [...seen.values()].sort(
    (a, b) => (a.page ?? 0) - (b.page ?? 0) || a.label.localeCompare(b.label),
  );
}

function shortName(p: Paper | undefined): string {
  if (!p) return "A deleted paper";
  const first = p.authors_json?.[0]?.split(/\s+/).pop();
  const who = first
    ? `${first}${(p.authors_json?.length ?? 0) > 1 ? " et al." : ""}`
    : (p.title ?? p.filename);
  return p.year ? `${who} (${p.year})` : who;
}

function UserBubble({ message }: { message: PaperChatMessage }) {
  const scope = message.scope;
  return (
    <div className="ml-auto flex max-w-[85%] flex-col items-end gap-1 wrap-anywhere">
      {(scope || message.asked_by) && (
        <p className="text-subtle text-xs">
          {message.asked_by && `Asked by ${message.asked_by}`}
          {message.asked_by && scope && " · "}
          {scope &&
            (message.mode === "each"
              ? `asked each of ${scope.count} ${scope.paper_ids ? "chosen " : ""}paper${scope.count === 1 ? "" : "s"}`
              : scope.paper_ids
                ? `asked ${scope.count} chosen paper${scope.count === 1 ? "" : "s"}`
                : `asked all ${scope.count} paper${scope.count === 1 ? "" : "s"}`
            ).replace(/^a/, message.asked_by ? "a" : "A")}
        </p>
      )}
      <p className="bg-brand rounded-2xl rounded-br-md px-4 py-2.5 text-sm whitespace-pre-wrap text-white shadow-sm dark:text-[#0b0c0f]">
        {message.content}
      </p>
    </div>
  );
}

function Answer({
  message: m,
  papers,
  onCite,
  exportFrom,
}: {
  message: PaperChatMessage;
  papers: Map<number, Paper>;
  onCite: (paperId: number, passageId: number) => void;
  exportFrom?: { projectId: number; chatId: number }; // offer "Export" for this answer
}) {
  if (m.kind === "error" || m.kind === "pending")
    return (
      <p className="flex items-start gap-2 text-sm text-red-700 dark:text-red-400">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        {m.kind === "pending"
          ? "This answer was interrupted. Ask again."
          : m.content || m.reason}
      </p>
    );
  if (m.kind === "not_found")
    return (
      <div className="card-muted text-muted flex flex-col gap-1 p-4 text-sm">
        <p className="text-fg font-medium">The papers do not answer this.</p>
        <p>{m.reason ?? m.content}</p>
        {m.retrieval && <Meta message={m} />}
      </div>
    );

  const number = new Map(m.sources.map((id, i) => [id, i + 1]));
  const unverified = m.statements.filter((s) => !s.verified).length;
  return (
    <div className="flex max-w-3xl flex-col gap-3 text-sm leading-relaxed">
      <div className="flex flex-col gap-2">
        {m.statements.map((s, i) => (
          <Statement
            key={i}
            statement={s}
            number={number}
            papers={papers}
            onCite={onCite}
          />
        ))}
      </div>
      {m.sources.length > 0 && (
        <ol className="border-line flex flex-col gap-1 border-t pt-3 text-xs">
          {m.sources.map((id, i) => {
            const p = papers.get(id);
            const first = m.statements
              .flatMap((s) => s.citations)
              .find((c) => c.paper_id === id && c.passage_id != null);
            return (
              <li key={id} className="flex items-start gap-2">
                <span className="text-subtle w-5 shrink-0 text-right tabular-nums">
                  {i + 1}.
                </span>
                <button
                  type="button"
                  className="hover:text-brand-fg text-muted min-w-0 text-left"
                  disabled={!p || !first}
                  onClick={() => first && onCite(id, first.passage_id!)}
                  title="Open the paper at its first citation"
                >
                  <FileText
                    className="mr-1 inline h-3.5 w-3.5 align-[-2px]"
                    aria-hidden
                  />
                  <span className="text-fg font-medium">{shortName(p)}</span>
                  {p?.title && <span> · {p.title}</span>}
                </button>
              </li>
            );
          })}
        </ol>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Meta message={m} unverified={unverified} />
        {exportFrom && m.statements.length > 0 && (
          <ChatExport
            projectId={exportFrom.projectId}
            chatId={exportFrom.chatId}
            messageId={m.id}
            small
          />
        )}
      </div>
    </div>
  );
}

function Statement({
  statement: s,
  number,
  papers,
  onCite,
}: {
  statement: PaperChatStatement;
  number: Map<number, number>;
  papers: Map<number, Paper>;
  onCite: (paperId: number, passageId: number) => void;
}) {
  return (
    <p>
      <span
        className={
          s.verified
            ? undefined
            : "underline decoration-amber-500 decoration-dashed underline-offset-4"
        }
        title={
          s.verified
            ? undefined
            : `Not fully supported by the cited sentences: ${s.problems.join("; ")}`
        }
      >
        {s.text}
      </span>
      {s.citations.map((c, i) => (
        <CitationChip
          key={i}
          citation={c}
          n={c.paper_id != null ? number.get(c.paper_id) : undefined}
          paper={c.paper_id != null ? papers.get(c.paper_id) : undefined}
          onOpen={onCite}
        />
      ))}
    </p>
  );
}

function CitationChip({
  citation: c,
  n,
  paper,
  onOpen,
}: {
  citation: PaperChatCitation;
  n: number | undefined;
  paper: Paper | undefined;
  onOpen: (paperId: number, passageId: number) => void;
}) {
  const usable = c.paper_id != null && c.passage_id != null && !!paper;
  return (
    <button
      type="button"
      disabled={!usable}
      onClick={() => usable && onOpen(c.paper_id!, c.passage_id!)}
      title={`${shortName(paper)}${c.page ? `, p. ${c.page}` : ""}\n“${c.quote}”${
        c.verified ? "" : "\nThis quote was not found in the cited sentence."
      }`}
      className={`ml-1 inline-flex translate-y-[-1px] items-center rounded px-1.5 py-px align-baseline text-[11px] font-medium tabular-nums transition ${
        c.verified
          ? "bg-brand-soft text-brand-fg hover:bg-brand hover:text-white"
          : "bg-amber-100 text-amber-800 hover:bg-amber-200 dark:bg-amber-950 dark:text-amber-200"
      }`}
    >
      {n ?? "?"}
      {c.page ? `, p. ${c.page}` : ""}
    </button>
  );
}

function Meta({
  message: m,
  unverified = 0,
}: {
  message: PaperChatMessage;
  unverified?: number;
}) {
  const r = m.retrieval;
  return (
    <p className="text-subtle flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      {r && (
        <span>
          Read {r.passages} sentences from {r.papers} paper
          {r.papers === 1 ? "" : "s"}, found by{" "}
          {r.mode === "hybrid" ? "words and meaning" : "words"}
        </span>
      )}
      {m.statements.length > 0 &&
        (unverified === 0 ? (
          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
            Every citation checked against the paper
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
            {unverified} statement{unverified === 1 ? "" : "s"} not fully
            supported (underlined)
          </span>
        ))}
    </p>
  );
}

/** Which papers the next question asks, with a picker to change them. */
function ScopeBar({
  scoped,
  ready,
  papers,
  onChoose,
  disabled,
}: {
  scoped: number[] | null;
  ready: Paper[];
  papers: Map<number, Paper>;
  onChoose: (ids: number[] | null) => void;
  disabled: boolean;
}) {
  const total = ready.length;
  const picker = (
    <PaperPicker
      papers={ready}
      chosen={scoped}
      onChoose={onChoose}
      disabled={disabled || total === 0}
      label={scoped ? "Change" : "Choose papers"}
    />
  );
  if (!scoped)
    return (
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <p className="text-subtle text-xs">
          Asking all {total} ready paper{total === 1 ? "" : "s"} in this
          project.
        </p>
        {picker}
      </div>
    );
  const only = scoped.length === 1 ? papers.get(scoped[0]) : undefined;
  return (
    <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
      <p className="bg-brand-soft text-brand-fg mb-2 flex w-fit max-w-full items-center gap-1.5 rounded-full py-0.5 pr-1 pl-3 text-xs">
        <span className="truncate">
          {only ? (
            <>
              Asking only{" "}
              <span className="font-medium">{only.title ?? only.filename}</span>
            </>
          ) : (
            <>
              Asking <span className="font-medium">{scoped.length}</span> chosen
              paper{scoped.length === 1 ? "" : "s"}
            </>
          )}
        </span>
        <button
          type="button"
          onClick={() => onChoose(null)}
          disabled={disabled}
          className="hover:bg-brand/15 grid h-5 w-5 shrink-0 place-items-center rounded-full"
          aria-label={`Ask all ${total} papers instead`}
          title={`Ask all ${total} papers instead`}
        >
          <X className="h-3 w-3" aria-hidden />
        </button>
      </p>
      {picker}
    </div>
  );
}
