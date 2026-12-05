"use client";

import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  ListChecks,
  LoaderCircle,
  RotateCw,
  Sparkles,
  Undo2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useId, useMemo, useRef, useState, useTransition } from "react";

import {
  fillWithAI,
  rerun,
  revertCell,
  reviewCell,
  setCell,
} from "@/app/projects/[id]/literature/actions";
import { errorMessage } from "@/components/error-text";
import type { ActionState } from "@/components/confirm-dialog";
import {
  aiFailure,
  editText,
  hasAIAnswer,
  isEmpty,
  parseText,
  valueText,
} from "@/components/literature/cell-value";
import { PdfReader } from "@/components/literature/pdf-reader";
import { useStored } from "@/lib/use-stored";
import type {
  Paper,
  ReviewCell,
  ReviewTable,
  TemplateColumn,
} from "@/lib/types";

type Focus = { key: string; index: number } | null;

// The PDF's share of the width on wide screens, in percent; the form gets the rest.
const SPLIT_DEFAULT = 50;
const SPLIT_MIN = 30;
const SPLIT_MAX = 70;
const clampSplit = (n: number) =>
  Math.round(Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, n)));

const busy = (cell: ReviewCell | undefined) =>
  cell?.status === "queued" || cell?.status === "running";

/** A paper beside its extraction form: fill the table's fields by hand while reading, or let
 * the AI fill the empty ones ("Complete with AI") and check what it found. */
export function ExtractionView({
  projectId,
  table,
  paper,
  canEdit,
}: {
  projectId: number;
  table: ReviewTable;
  paper: Paper;
  canEdit: boolean;
}) {
  const [focus, setFocus] = useState<Focus>(null);
  const [pane, setPane] = useState<"form" | "pdf">("form");
  const [split, setSplit] = useStored("rqlens:extract:split", SPLIT_DEFAULT);
  const grid = useRef<HTMLDivElement>(null);

  function startDrag(e: React.PointerEvent) {
    e.preventDefault();
    const box = grid.current?.getBoundingClientRect();
    if (!box) return;
    document.body.style.userSelect = "none";
    const move = (ev: PointerEvent) =>
      setSplit(clampSplit(((ev.clientX - box.left) / box.width) * 100));
    const up = () => {
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const cells = useMemo(() => {
    const m = new Map<string, ReviewCell>();
    for (const c of table.cells)
      if (c.paper_id === paper.id) m.set(c.column_key, c);
    return m;
  }, [table.cells, paper.id]);

  const base = `/projects/${projectId}/literature/${table.id}`;
  const ready = table.papers.filter((p) => p.status === "ready");
  const at = ready.findIndex((p) => p.id === paper.id);
  const prev = ready[at - 1];
  const next = ready[at + 1];

  const total = table.columns.length;
  const filled = table.columns.filter(
    (c) => cells.get(c.key)?.value_json != null,
  ).length;
  const empty = table.columns.filter((c) => isEmpty(cells.get(c.key))).length;
  const filling = table.columns.filter((c) => busy(cells.get(c.key))).length;
  // Fields with an AI value that a re-run replaces; values typed in are kept.
  const fromAI = table.columns.filter((c) => {
    const cell = cells.get(c.key);
    return cell && cell.source !== "user" && !isEmpty(cell);
  }).length;

  const focusCell = focus ? cells.get(focus.key) : undefined;
  const focusColumn = focus
    ? table.columns.find((c) => c.key === focus.key)
    : undefined;
  const citations = focusCell?.citations_json ?? [];

  const run = (fn: () => Promise<ActionState>) =>
    start(async () => setError((await fn()).error));

  const authors = paper.authors_json ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Link
          href={base}
          className="btn btn-ghost btn-sm"
          aria-label={`Back to ${table.name}`}
          title={`Back to ${table.name}`}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
        </Link>
        <div className="min-w-0 flex-1">
          <p className="eyebrow truncate">{table.name}</p>
          <h2
            className="truncate text-lg font-semibold tracking-tight"
            title={paper.title ?? paper.filename}
          >
            {paper.title ?? paper.filename}
          </h2>
          {(authors.length > 0 || paper.year) && (
            <p className="text-muted truncate text-xs">
              {authors.join(", ")}
              {paper.year ? ` (${paper.year})` : ""}
            </p>
          )}
        </div>
        <Link
          href={`/projects/${projectId}/ask/papers?papers=${paper.id}`}
          className="btn btn-ghost btn-sm"
          title="Ask a question of this paper; answers cite its sentences"
        >
          <BookOpen className="h-4 w-4" aria-hidden />
          <span className="hidden sm:inline">Ask this paper</span>
        </Link>
        <nav aria-label="Papers" className="flex items-center gap-1">
          <PaperLink
            href={prev && `${base}/papers/${prev.id}`}
            label="Previous paper"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </PaperLink>
          <span className="text-muted px-1 text-xs tabular-nums">
            Paper {at + 1} of {ready.length}
          </span>
          <PaperLink
            href={next && `${base}/papers/${next.id}`}
            label="Next paper"
          >
            <ChevronRight className="h-4 w-4" aria-hidden />
          </PaperLink>
        </nav>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-48 flex-1 items-center gap-3 sm:max-w-sm">
          <div
            className="bg-surface-3 h-1.5 flex-1 overflow-hidden rounded-full"
            role="progressbar"
            aria-label="Fields with a value"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={filled}
          >
            <div
              className="bg-brand h-full rounded-full transition-all"
              style={{ width: `${total ? (filled / total) * 100 : 0}%` }}
            />
          </div>
          <span className="text-muted shrink-0 text-xs tabular-nums">
            {filled} of {total} fields filled
          </span>
        </div>
        {filling > 0 && (
          <span className="badge badge-brand">
            <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden />
            AI is filling {filling} field{filling === 1 ? "" : "s"}
          </span>
        )}
        {canEdit && (
          <button
            type="button"
            data-edit
            className="btn btn-primary btn-sm ml-auto"
            disabled={pending || empty === 0 || filling > 0}
            title={
              empty === 0
                ? "Every field already has a value"
                : "The AI fills the empty fields; your values are not changed"
            }
            onClick={() =>
              run(() => fillWithAI(projectId, table.id, { paper_id: paper.id }))
            }
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden />
            Complete with AI{empty > 0 ? ` (${empty})` : ""}
          </button>
        )}
        {canEdit && (
          <button
            type="button"
            data-edit
            className="btn btn-secondary btn-sm"
            disabled={pending || fromAI === 0 || filling > 0}
            title={
              fromAI === 0
                ? "No field has an AI value yet; use Complete with AI"
                : "Ask the AI again for every field it filled; values you typed in are kept"
            }
            onClick={() => {
              if (
                confirm(
                  `Run the AI again on the ${fromAI} field${fromAI === 1 ? "" : "s"} it filled? Its new answers replace the current ones; values you typed in are kept.`,
                )
              )
                run(() => rerun(projectId, table.id, { paper_id: paper.id }));
            }}
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden />
            Run AI again
          </button>
        )}
      </div>

      {error && (
        <p
          role="alert"
          className="flex items-center gap-2 text-sm text-red-600"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
          {error}
          <button type="button" className="link" onClick={() => setError(null)}>
            Dismiss
          </button>
        </p>
      )}

      {/* Phones have room for one side at a time. */}
      <div
        role="tablist"
        aria-label="Show"
        className="border-line bg-surface-2 flex rounded-lg border p-1 lg:hidden"
      >
        {(
          [
            ["form", "Form", ListChecks],
            ["pdf", "PDF", FileText],
          ] as const
        ).map(([value, label, Icon]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={pane === value}
            onClick={() => setPane(value)}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-sm ${
              pane === value ? "bg-surface font-medium shadow-xs" : "text-muted"
            }`}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden />
            {label}
          </button>
        ))}
      </div>

      <div
        ref={grid}
        className="grid gap-6 lg:grid-cols-[minmax(0,var(--pdf))_1.25rem_minmax(0,1fr)] lg:items-start lg:gap-0"
        style={{ "--pdf": `${split}%` } as React.CSSProperties}
      >
        {/* The PDF stays in view while the form scrolls. */}
        <div
          className={`${pane === "pdf" ? "flex" : "hidden"} card h-[calc(100dvh-8rem)] min-h-96 flex-col overflow-hidden lg:sticky lg:top-4 lg:flex lg:h-[calc(100dvh-2rem)]`}
        >
          <PdfReader
            key={paper.id}
            projectId={projectId}
            paper={paper}
            columnLabel={focusColumn?.label ?? "Paper"}
            citations={citations}
            index={Math.min(
              focus?.index ?? 0,
              Math.max(citations.length - 1, 0),
            )}
            onIndex={(index) => focus && setFocus({ ...focus, index })}
          />
        </div>

        {/* Drag to give the PDF or the form more room; double-click to go back to half. */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize the PDF and the form"
          aria-valuemin={SPLIT_MIN}
          aria-valuemax={SPLIT_MAX}
          aria-valuenow={split}
          tabIndex={0}
          title="Drag to resize · double-click to reset"
          onPointerDown={startDrag}
          onDoubleClick={() => setSplit(SPLIT_DEFAULT)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") setSplit(clampSplit(split - 5));
            else if (e.key === "ArrowRight") setSplit(clampSplit(split + 5));
            else if (e.key === "Home") setSplit(SPLIT_DEFAULT);
            else return;
            e.preventDefault();
          }}
          className="group hidden cursor-col-resize touch-none justify-center outline-none lg:sticky lg:top-4 lg:flex lg:h-[calc(100dvh-2rem)]"
        >
          <span className="bg-line group-hover:bg-brand group-focus-visible:bg-brand h-full w-0.5 rounded-full transition-colors" />
        </div>

        <div
          className={`${pane === "form" ? "flex" : "hidden"} flex-col gap-3 lg:flex`}
        >
          {table.columns.map((c) => {
            const cell = cells.get(c.key);
            return (
              <Field
                // Remount when the stored value changes (a save, or the AI filling it).
                key={`${c.key}:${cell?.id ?? "new"}:${cell?.updated_at ?? ""}`}
                projectId={projectId}
                tableId={table.id}
                paperId={paper.id}
                column={c}
                cell={cell}
                canEdit={canEdit}
                active={focus?.key === c.key}
                onActivate={() =>
                  focus?.key !== c.key && setFocus({ key: c.key, index: 0 })
                }
                onCite={(index) => {
                  setFocus({ key: c.key, index });
                  setPane("pdf");
                }}
              />
            );
          })}
          {next && (
            <Link
              href={`${base}/papers/${next.id}`}
              className="btn btn-secondary self-end"
            >
              Next paper
              <ChevronRight className="h-4 w-4" aria-hidden />
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

function PaperLink({
  href,
  label,
  children,
}: {
  href: string | undefined;
  label: string;
  children: React.ReactNode;
}) {
  if (!href)
    return (
      <span className="btn btn-secondary btn-sm opacity-40" aria-hidden>
        {children}
      </span>
    );
  return (
    <Link
      href={href}
      className="btn btn-secondary btn-sm"
      aria-label={label}
      title={label}
    >
      {children}
    </Link>
  );
}

/** One field of the form. Saves when it loses focus (a dropdown, when changed). */
function Field({
  projectId,
  tableId,
  paperId,
  column,
  cell,
  canEdit,
  active,
  onActivate,
  onCite,
}: {
  projectId: number;
  tableId: number;
  paperId: number;
  column: TemplateColumn;
  cell: ReviewCell | undefined;
  canEdit: boolean;
  active: boolean;
  onActivate: () => void;
  onCite: (index: number) => void;
}) {
  const id = useId();
  const stored = editText(column, cell?.value_json ?? null);
  const [text, setText] = useState(stored);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const filling = busy(cell);
  const disabled = !canEdit || filling;
  const fromAI = cell?.source === "llm" || cell?.source === "metadata";
  const citations = cell?.citations_json ?? [];

  const run = (fn: () => Promise<ActionState>) =>
    start(async () => setError((await fn()).error));

  function save(value = text) {
    if (value.trim() === stored.trim()) return;
    run(() =>
      setCell(
        projectId,
        tableId,
        paperId,
        column.key,
        parseText(column, value),
      ),
    );
  }

  const aiMissing =
    cell && cell.source !== "user" && cell.status === "not_found";
  const placeholder = filling
    ? "The AI is filling this field…"
    : aiMissing
      ? "The AI did not find this in the paper"
      : column.kind === "list"
        ? "One item per line"
        : column.kind === "number"
          ? "A number"
          : canEdit
            ? "Type what the paper says"
            : "No value";

  const inputClass = "input text-sm disabled:opacity-70";
  const common = {
    id,
    disabled,
    onFocus: onActivate,
    "aria-describedby": `${id}-hint`,
  };

  return (
    <section
      className={`card flex flex-col gap-2 p-4 transition ${active ? "ring-brand/50 ring-2" : ""}`}
    >
      <div className="flex items-start gap-2">
        <label htmlFor={id} className="min-w-0 flex-1">
          <span className="text-sm font-medium">
            {column.label}
            {column.required && (
              <span className="text-red-600" aria-label="required">
                {" "}
                *
              </span>
            )}
          </span>
          {column.instructions && (
            <span
              id={`${id}-hint`}
              className="text-subtle line-clamp-2 block text-xs"
              title={column.instructions}
            >
              {column.instructions}
            </span>
          )}
        </label>
        <span className="flex shrink-0 flex-wrap justify-end gap-1">
          {filling && (
            <span className="badge badge-brand">
              <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden />
              AI
            </span>
          )}
          {!filling && cell?.source === "llm" && cell.value_json != null && (
            <span
              className="badge badge-brand"
              title={
                cell.updated_by_email
                  ? `Filled by the AI at ${cell.updated_by_email}'s request`
                  : "Filled by the AI"
              }
            >
              <Sparkles className="h-3 w-3" aria-hidden />
              AI
            </span>
          )}
          {cell?.source === "metadata" && cell.value_json != null && (
            <span
              className="badge badge-neutral"
              title={cell.note ?? undefined}
            >
              From the PDF&rsquo;s details
            </span>
          )}
          {cell?.source === "user" && cell.value_json != null && (
            <span
              className="badge badge-neutral max-w-64"
              title={
                cell.updated_by_email
                  ? `Typed in by ${cell.updated_by_email}`
                  : undefined
              }
            >
              <span className="truncate">
                By hand
                {cell.updated_by_email && ` · ${cell.updated_by_email}`}
              </span>
            </span>
          )}
          {cell?.status === "unverified" && (
            <span
              className="badge badge-warning"
              title={cell.note ?? undefined}
            >
              Unverified
            </span>
          )}
          {cell?.confidence === "low" && cell.source === "llm" && (
            <span className="badge badge-neutral">Low confidence</span>
          )}
          {cell?.review === "accepted" && (
            <span className="badge badge-success">
              <Check className="h-3 w-3" aria-hidden />
              Accepted
            </span>
          )}
          {cell?.review === "rejected" && (
            <span className="badge badge-danger">Rejected</span>
          )}
        </span>
      </div>

      {column.kind === "category" ? (
        <select
          {...common}
          className={inputClass}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            save(e.target.value);
          }}
        >
          <option value="">{filling ? "AI is filling…" : "–"}</option>
          {/* Keep a stored value that is not one of the options visible. */}
          {text && !column.options.includes(text) && <option>{text}</option>}
          {column.options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      ) : column.kind === "number" ? (
        <input
          {...common}
          className={inputClass}
          inputMode="decimal"
          value={text}
          placeholder={placeholder}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => save()}
        />
      ) : (
        <textarea
          {...common}
          className={inputClass}
          rows={column.kind === "list" ? 4 : 3}
          value={text}
          placeholder={placeholder}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => save()}
        />
      )}

      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {citations.map((c, i) => (
          <button
            key={i}
            type="button"
            onClick={() => onCite(i)}
            title={`p. ${c.page}: “${c.quote}”${c.verified ? "" : " (unverified)"}`}
            className={`rounded px-1 font-mono text-[11px] leading-5 font-medium transition ${
              c.verified
                ? "bg-brand-soft text-brand-fg hover:bg-brand hover:text-white"
                : "bg-amber-100 text-amber-800 hover:bg-amber-200 dark:bg-amber-950 dark:text-amber-200"
            }`}
          >
            [{i + 1}] p. {c.page}
          </button>
        ))}
        {aiMissing && cell.note && (
          <span className="text-subtle italic">{cell.note}</span>
        )}
        {cell?.status === "failed" && (
          <span
            className="flex items-center gap-1 text-red-600 dark:text-red-400"
            title={cell.note ?? undefined}
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
            {errorMessage(cell.note) ?? "The AI could not fill this field."}
          </span>
        )}
        {!filling && aiFailure(cell) && (
          <span className="flex items-center gap-1 text-amber-700 dark:text-amber-400">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
            {aiFailure(cell)}
          </span>
        )}
        {cell && hasAIAnswer(cell) && (
          <span className="text-subtle">
            AI suggested: {valueText(cell.ai_json!.value) || "not found"}
          </span>
        )}

        <span className="ml-auto flex flex-wrap items-center gap-1">
          {pending && (
            <span className="text-muted flex items-center gap-1">
              <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden />
              Saving…
            </span>
          )}
          {canEdit && !filling && isEmpty(cell) && (
            <button
              type="button"
              data-edit
              className="btn btn-ghost btn-sm"
              disabled={pending}
              onClick={() =>
                run(() =>
                  fillWithAI(projectId, tableId, {
                    paper_id: paperId,
                    column_key: column.key,
                  }),
                )
              }
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden />
              Fill with AI
            </button>
          )}
          {canEdit && !filling && cell && !isEmpty(cell) && (
            <button
              type="button"
              data-edit
              className="btn btn-ghost btn-sm"
              disabled={pending}
              title={
                cell.source === "user"
                  ? "Ask the AI for this field; your value is kept and its answer is shown beside it"
                  : "Ask the AI for this field again; its new answer replaces this one"
              }
              onClick={() =>
                run(() =>
                  rerun(projectId, tableId, {
                    paper_id: paperId,
                    column_key: column.key,
                  }),
                )
              }
            >
              <RotateCw className="h-3.5 w-3.5" aria-hidden />
              Ask AI again
            </button>
          )}
          {canEdit && cell && fromAI && cell.value_json != null && (
            <>
              <button
                type="button"
                data-edit
                className="btn btn-ghost btn-sm"
                disabled={pending}
                onClick={() =>
                  run(() =>
                    reviewCell(
                      projectId,
                      tableId,
                      cell.id,
                      cell.review === "accepted" ? null : "accepted",
                    ),
                  )
                }
              >
                <Check className="h-3.5 w-3.5" aria-hidden />
                {cell.review === "accepted" ? "Undo accept" : "Accept"}
              </button>
              <button
                type="button"
                data-edit
                className="btn btn-ghost btn-sm"
                disabled={pending}
                title="Rejected values are left out of exports"
                onClick={() =>
                  run(() =>
                    reviewCell(
                      projectId,
                      tableId,
                      cell.id,
                      cell.review === "rejected" ? null : "rejected",
                    ),
                  )
                }
              >
                <X className="h-3.5 w-3.5" aria-hidden />
                {cell.review === "rejected" ? "Undo reject" : "Reject"}
              </button>
            </>
          )}
          {canEdit && cell && hasAIAnswer(cell) && (
            <button
              type="button"
              data-edit
              className="btn btn-ghost btn-sm"
              disabled={pending}
              onClick={() => run(() => revertCell(projectId, tableId, cell.id))}
            >
              <Undo2 className="h-3.5 w-3.5" aria-hidden />
              Use the AI value
            </button>
          )}
        </span>
      </div>

      {error && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
    </section>
  );
}
