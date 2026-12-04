"use client";

import {
  AlertTriangle,
  CircleCheck,
  CircleSlash,
  Columns3,
  LoaderCircle,
  Square,
  Table2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

import { ChatExport } from "@/components/ask/chat-export";
import { formatInt } from "@/lib/format";
import type {
  Citation,
  Paper,
  PaperSweep,
  SweepAnswer,
  SweepAnswerKind,
  SweepEstimateOut,
} from "@/lib/types";

const POLL_MS = 2500;

export const ANSWER_KINDS: Record<SweepAnswerKind, string> = {
  text: "Short text",
  number: "A number",
  list: "A list",
  yes_no: "Yes or no",
};

type Reuse = { table_id: number; column_key: string } | null;

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok)
    throw new Error(
      typeof data?.detail === "string"
        ? data.detail
        : `The request failed (${res.status}).`,
    );
  return data as T;
}

function formatCost(usd: string | null): string | null {
  if (usd == null) return null;
  const n = Number(usd);
  if (n === 0) return "$0";
  return n < 0.01 ? "under $0.01" : `about $${n.toFixed(2)}`;
}

/**
 * Before asking each paper: how many papers the AI will read, the tokens and cost that takes,
 * and table columns whose values can be reused instead. Nothing runs until "Ask".
 */
export function SweepPlan({
  projectId,
  chatId,
  question,
  kind,
  paperIds,
  onStarted,
  onCancel,
}: {
  projectId: number;
  chatId: number;
  question: string;
  kind: SweepAnswerKind;
  paperIds: number[] | null; // null: every ready paper
  onStarted: (sweep: PaperSweep) => void;
  onCancel: () => void;
}) {
  const base = `/api/projects/${projectId}/paper-chats/${chatId}/sweeps`;
  const [reuse, setReuse] = useState<Reuse>(null);
  const [plan, setPlan] = useState<SweepEstimateOut | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const name = useId();
  // The ids as text: the parent passes a new array on each render.
  const ids = paperIds ? paperIds.join(",") : null;
  const body = {
    question,
    kind,
    paper_ids: ids === null ? null : ids.split(",").filter(Boolean).map(Number),
    reuse,
  };

  useEffect(() => {
    let live = true;
    postJson<SweepEstimateOut>(`${base}/estimate`, {
      question,
      kind,
      paper_ids:
        ids === null ? null : ids.split(",").filter(Boolean).map(Number),
      reuse,
    })
      .then((out) => live && (setPlan(out), setError(null)))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [base, question, kind, ids, reuse]);

  async function start() {
    setStarting(true);
    setError(null);
    try {
      onStarted(await postJson<PaperSweep>(base, body));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStarting(false);
    }
  }

  const est = plan?.estimate;
  const cost = formatCost(est?.cost_usd ?? null);
  const maxCost = formatCost(est?.max_cost_usd ?? null);
  return (
    <div className="border-brand/40 bg-brand-soft/40 mb-3 flex flex-col gap-3 rounded-xl border p-4 text-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">Ask each paper</p>
          <p className="text-muted truncate" title={question}>
            “{question}” · {ANSWER_KINDS[kind].toLowerCase()}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm -mt-1 -mr-2"
          aria-label="Do not ask"
          onClick={onCancel}
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>

      {!plan && !error && (
        <p className="text-muted flex items-center gap-2">
          <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden />
          Working out what this takes…
        </p>
      )}

      {est && (
        <ul className="flex flex-col gap-1">
          <li>
            Every one of the{" "}
            <span className="font-medium">{formatInt(est.papers)}</span> chosen
            paper{est.papers === 1 ? "" : "s"} gets its own answer, with cited
            sentences checked against the paper.
          </li>
          {est.reused > 0 && (
            <li>
              <span className="font-medium">{formatInt(est.reused)}</span>{" "}
              answer{est.reused === 1 ? "" : "s"} come from the table, without
              the AI.
            </li>
          )}
          <li>
            The AI reads{" "}
            <span className="font-medium">{formatInt(est.ask)}</span> paper
            {est.ask === 1 ? "" : "s"}
            {est.ask > 0 && (
              <>
                : about {formatInt(Math.round(est.input_tokens / 1000) * 1000)}{" "}
                tokens in, {formatInt(est.output_tokens)} out
                {est.model && ` with ${est.model}`}.{" "}
                {cost ? (
                  <span className="font-medium">
                    Cost {cost}
                    {maxCost && maxCost !== cost && ` (at most ${maxCost})`}.
                  </span>
                ) : (
                  <span className="text-subtle">
                    No price is set for this model, so the cost cannot be shown.
                  </span>
                )}
              </>
            )}
            {est.ask === 0 && "."}
          </li>
        </ul>
      )}

      {plan && plan.suggestions.length > 0 && (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="text-muted mb-1 text-xs">
            Your tables may already answer this
          </legend>
          {plan.suggestions.map((s) => (
            <label
              key={`${s.table_id}:${s.column_key}`}
              className="flex cursor-pointer items-start gap-2"
            >
              <input
                type="radio"
                name={name}
                className="accent-brand mt-1"
                checked={
                  reuse?.table_id === s.table_id &&
                  reuse.column_key === s.column_key
                }
                onChange={() =>
                  setReuse({ table_id: s.table_id, column_key: s.column_key })
                }
              />
              <span>
                Use the values in{" "}
                <span className="font-medium">
                  {s.table} › {s.label}
                </span>{" "}
                <span className="text-subtle">
                  ({formatInt(s.filled)} paper{s.filled === 1 ? "" : "s"}{" "}
                  filled); ask the AI only for the rest
                </span>
              </span>
            </label>
          ))}
          <label className="flex cursor-pointer items-start gap-2">
            <input
              type="radio"
              name={name}
              className="accent-brand mt-1"
              checked={reuse === null}
              onChange={() => setReuse(null)}
            />
            <span>Ask the AI for every paper</span>
          </label>
        </fieldset>
      )}

      {(error || plan?.message) && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error ?? plan?.message}
        </p>
      )}

      <div className="flex justify-end gap-2">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={!plan || !!plan.message || starting}
          onClick={start}
        >
          {starting && (
            <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden />
          )}
          Ask {est ? formatInt(est.papers) : ""} paper
          {est?.papers === 1 ? "" : "s"}
        </button>
      </div>
    </div>
  );
}

type Filter = "all" | "answered" | "not_found" | "check";

const FILTERS: Record<Filter, string> = {
  all: "All",
  answered: "Answered",
  not_found: "Not reported",
  check: "Needs checking",
};

function matches(a: SweepAnswer, f: Filter): boolean {
  if (f === "answered") return a.status === "done";
  if (f === "not_found") return a.status === "not_found";
  if (f === "check") return a.status === "unverified" || a.status === "failed";
  return true;
}

/** One answer per paper, filled in as the worker reads the papers. */
export function SweepAnswers({
  projectId,
  chatId,
  messageId,
  initial,
  papers,
  tables,
  canEdit,
  onCite,
}: {
  projectId: number;
  chatId: number;
  messageId: number; // the chat message showing this sweep, for exporting it
  initial: PaperSweep;
  papers: Map<number, Paper>;
  tables: { id: number; name: string }[];
  canEdit: boolean;
  onCite: (paperId: number, citations: Citation[], index: number) => void;
}) {
  const url = `/api/projects/${projectId}/paper-chats/${chatId}/sweeps/${initial.id}`;
  const [sweep, setSweep] = useState(initial);
  const [filter, setFilter] = useState<Filter>("all");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (sweep.finished) return;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (res.ok) setSweep((await res.json()) as PaperSweep);
      } catch {
        // try again on the next tick
      }
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [url, sweep]);

  async function stop() {
    try {
      setSweep(await postJson<PaperSweep>(`${url}/cancel`, {}));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const total = sweep.answers.length;
  const c = sweep.counts;
  const read = total - (c.queued ?? 0) - (c.running ?? 0);
  const shown = sweep.answers.filter((a) => matches(a, filter));
  const cost = Number(sweep.usage.cost_usd);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-muted text-xs">
            Asked each paper ·{" "}
            {sweep.finished
              ? `${formatInt(total)} answer${total === 1 ? "" : "s"}`
              : `${formatInt(read)} of ${formatInt(total)} read`}
            {sweep.reuse &&
              ` · values from ${sweep.reuse.table} › ${sweep.reuse.label} reused`}
            {sweep.usage.llm_calls > 0 &&
              ` · ${formatInt(sweep.usage.llm_calls)} AI calls, ${formatInt(sweep.usage.tokens)} tokens${cost > 0 ? `, $${cost.toFixed(cost < 0.01 ? 4 : 2)}` : ""}`}
          </p>
          {!sweep.finished && (
            <div
              className="bg-surface-3 h-1.5 w-64 max-w-full overflow-hidden rounded-full"
              role="progressbar"
              aria-label="Papers read"
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={read}
            >
              <div
                className="bg-brand h-full rounded-full transition-all"
                style={{ width: `${total ? (read / total) * 100 : 0}%` }}
              />
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          {sweep.finished && (
            <ChatExport
              projectId={projectId}
              chatId={chatId}
              messageId={messageId}
            />
          )}
          {!sweep.finished && canEdit && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={stop}
            >
              <Square className="h-3 w-3" aria-hidden />
              Stop
            </button>
          )}
          {sweep.finished &&
            canEdit &&
            (c.done ?? 0) + (c.not_found ?? 0) + (c.unverified ?? 0) > 0 && (
              <AddAsColumn
                url={`${url}/column`}
                projectId={projectId}
                question={sweep.question}
                tables={tables}
              />
            )}
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Show answers"
        className="flex flex-wrap gap-1 text-xs"
      >
        {(Object.keys(FILTERS) as Filter[]).map((f) => {
          const n = sweep.answers.filter((a) => matches(a, f)).length;
          if (f !== "all" && n === 0) return null;
          return (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={filter === f}
              onClick={() => setFilter(f)}
              className={`rounded-full border px-2.5 py-0.5 transition ${
                filter === f
                  ? "border-brand bg-brand-soft text-brand-fg"
                  : "border-line text-muted hover:text-fg"
              }`}
            >
              {FILTERS[f]} <span className="tabular-nums">{n}</span>
            </button>
          );
        })}
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}

      <div className="card overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-surface-2 text-muted text-xs">
            <tr>
              <th className="w-[32%] px-3 py-2 font-medium">Paper</th>
              <th className="px-3 py-2 font-medium">Answer</th>
              <th className="w-40 px-3 py-2 font-medium">Cited</th>
            </tr>
          </thead>
          <tbody className="divide-line divide-y">
            {shown.map((a) => (
              <AnswerRow
                key={a.paper_id}
                answer={a}
                paper={papers.get(a.paper_id)}
                onCite={(i) => onCite(a.paper_id, a.citations, i)}
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function AnswerRow({
  answer: a,
  paper,
  onCite,
}: {
  answer: SweepAnswer;
  paper: Paper | undefined;
  onCite: (index: number) => void;
}) {
  const authors = paper?.authors_json ?? [];
  return (
    <tr className="align-top">
      <td className="px-3 py-2.5">
        <p
          className="line-clamp-2 font-medium"
          title={paper?.title ?? paper?.filename}
        >
          {paper ? (paper.title ?? paper.filename) : "A deleted paper"}
        </p>
        {paper && (authors.length > 0 || paper.year) && (
          <p className="text-subtle truncate text-xs">
            {authors.slice(0, 2).join(", ")}
            {authors.length > 2 && " et al."}
            {authors.length > 0 && paper.year && " · "}
            {paper.year}
          </p>
        )}
      </td>
      <td className="px-3 py-2.5">
        <AnswerValue answer={a} />
      </td>
      <td className="px-3 py-2.5">
        <div className="flex flex-wrap gap-1">
          {a.citations.map((c, i) => (
            <button
              key={i}
              type="button"
              onClick={() => onCite(i)}
              title={`“${c.quote}”${c.verified ? "" : " (not found in the paper)"}`}
              className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs transition ${
                c.verified
                  ? "border-line hover:border-brand/50 text-muted hover:text-fg"
                  : "border-amber-300 text-amber-800 dark:border-amber-800 dark:text-amber-300"
              }`}
            >
              {c.verified ? (
                <CircleCheck className="h-3 w-3 text-emerald-600" aria-hidden />
              ) : (
                <AlertTriangle className="h-3 w-3" aria-hidden />
              )}
              p. {c.page ?? "?"}
            </button>
          ))}
          {a.source === "table" && (
            <span className="text-subtle inline-flex items-center gap-1 text-xs">
              <Table2 className="h-3 w-3" aria-hidden />
              From the table
            </span>
          )}
        </div>
      </td>
    </tr>
  );
}

function AnswerValue({ answer: a }: { answer: SweepAnswer }) {
  if (a.status === "queued" || a.status === "running")
    return (
      <span className="text-subtle inline-flex items-center gap-1.5 text-xs">
        {a.status === "running" && (
          <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden />
        )}
        {a.status === "running" ? "Reading…" : (a.note ?? "Waiting")}
      </span>
    );
  if (a.status === "cancelled")
    return (
      <span className="text-subtle inline-flex items-center gap-1.5 text-xs">
        <CircleSlash className="h-3 w-3" aria-hidden />
        Stopped before this paper was read
      </span>
    );
  if (a.status === "failed")
    return (
      <span className="inline-flex items-start gap-1.5 text-xs text-red-700 dark:text-red-400">
        <AlertTriangle className="mt-px h-3 w-3 shrink-0" aria-hidden />
        {a.note ?? "The AI could not answer."}
      </span>
    );
  if (a.status === "not_found")
    return (
      <span className="text-muted text-xs" title={a.note ?? undefined}>
        Not reported
        {a.note && <span className="text-subtle block">{a.note}</span>}
      </span>
    );
  const value = Array.isArray(a.value)
    ? a.value
    : a.value == null
      ? []
      : [typeof a.value === "number" ? formatInt(a.value) : a.value];
  return (
    <div className="flex flex-col gap-1">
      {value.length > 1 ? (
        <ul className="list-disc pl-4">
          {value.map((v, i) => (
            <li key={i}>{v}</li>
          ))}
        </ul>
      ) : (
        <p className="whitespace-pre-wrap">{value[0]}</p>
      )}
      {a.status === "unverified" && (
        <p
          className="text-xs text-amber-700 dark:text-amber-400"
          title={a.note ?? undefined}
        >
          Unverified: a citation could not be found in the paper.
        </p>
      )}
    </div>
  );
}

/** Copy the answers, with their citations, into a review table as a new column. */
function AddAsColumn({
  url,
  projectId,
  question,
  tables,
}: {
  url: string;
  projectId: number;
  question: string;
  tables: { id: number; name: string }[];
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [table, setTable] = useState(tables[0]?.id ?? 0);
  const [label, setLabel] = useState(question.slice(0, 120));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ table_id: number; filled: number } | null>(
    null,
  );

  async function add() {
    setBusy(true);
    setError(null);
    try {
      setDone(
        await postJson<{ table_id: number; filled: number }>(url, {
          table_id: table,
          label,
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        onClick={() => {
          setDone(null);
          setError(null);
          dialog.current?.showModal();
        }}
      >
        <Columns3 className="h-3.5 w-3.5" aria-hidden />
        Add as a column
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="border-line bg-surface text-fg shadow-pop m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border p-0 backdrop:bg-black/40"
      >
        <div className="flex flex-col gap-3 p-6">
          <h2 id={titleId} className="text-lg font-semibold tracking-tight">
            Add as a column
          </h2>
          {tables.length === 0 ? (
            <p className="text-muted text-sm">
              There is no review table yet. Create one on the{" "}
              <Link href={`/projects/${projectId}/literature`} className="link">
                Papers tab
              </Link>
              , then add these answers to it.
            </p>
          ) : done ? (
            <p className="text-sm">
              Added, with {formatInt(done.filled)} answer
              {done.filled === 1 ? "" : "s"} and their citations.{" "}
              <Link
                href={`/projects/${projectId}/literature/${done.table_id}`}
                className="link"
              >
                Open the table
              </Link>
            </p>
          ) : (
            <>
              <p className="text-muted text-sm">
                Each answer goes into its paper&rsquo;s row with its citations.
                You can edit, re-run or fill the column like any other.
              </p>
              <label className="flex flex-col gap-1">
                <span className="label">Table</span>
                <select
                  className="input"
                  value={table}
                  onChange={(e) => setTable(Number(e.target.value))}
                >
                  {tables.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="label">Column name</span>
                <input
                  className="input"
                  value={label}
                  maxLength={120}
                  onChange={(e) => setLabel(e.target.value)}
                />
              </label>
              {error && (
                <p role="alert" className="text-sm text-red-600">
                  {error}
                </p>
              )}
            </>
          )}
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => dialog.current?.close()}
            >
              {done || tables.length === 0 ? "Close" : "Cancel"}
            </button>
            {!done && tables.length > 0 && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || !label.trim()}
                onClick={add}
              >
                {busy ? "Adding…" : "Add column"}
              </button>
            )}
          </div>
        </div>
      </dialog>
    </>
  );
}
