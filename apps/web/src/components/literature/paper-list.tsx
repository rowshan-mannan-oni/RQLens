"use client";

import {
  AlertTriangle,
  BookOpen,
  CircleCheck,
  FileText,
  Folder,
  LoaderCircle,
  MoreHorizontal,
  Pencil,
  RotateCw,
  ScanText,
  SearchX,
  Sparkles,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  useActionState,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type ReactNode,
  type RefObject,
} from "react";

import {
  deletePaper,
  reparsePaper,
  updatePaper,
} from "@/app/projects/[id]/literature/actions";
import { ErrorText } from "@/components/error-text";
import type { ActionState } from "@/components/confirm-dialog";
import { Pager, paginate } from "@/components/pager";
import { formatAgo, formatBytes, formatInt } from "@/lib/format";
import type {
  Paper,
  PaperProgress,
  ReviewTableSummary,
  TableProgress,
} from "@/lib/types";
import {
  PAGE_SIZES,
  byFolder,
  fromParams,
  isActive,
  search,
  toParams,
  type Extraction,
  type Search,
} from "./paper-search";
import { PaperSearchPanel, clearedSearch } from "./paper-search-panel";

const MAX_ASK_LINK = 500;

const STATUS: Record<Paper["status"], { label: string; className: string }> = {
  queued: { label: "Waiting", className: "badge-neutral" },
  parsing: { label: "Reading", className: "badge-brand" },
  ready: { label: "Ready", className: "badge-success" },
  needs_ocr: { label: "Needs OCR", className: "badge-warning" },
  failed: { label: "Failed", className: "badge-danger" },
};

export function PaperList({
  projectId,
  papers,
  tables,
  progress,
  me,
}: {
  projectId: number;
  papers: Paper[];
  tables: ReviewTableSummary[];
  progress: TableProgress[];
  me: string | null; // the signed-in user's email
}) {
  // The search lives in the URL, so it survives a refresh and Back from a paper.
  const params = useSearchParams();
  const [initial] = useState(() => fromParams(new URLSearchParams(params)));
  const [query, setQuery] = useState<Search>(initial.search);
  const [page, setPage] = useState(initial.page);
  const [size, setSize] = useState(initial.size);

  useEffect(() => {
    const url = new URL(window.location.href);
    url.search = toParams(query, page, size).toString();
    if (url.href !== window.location.href)
      window.history.replaceState(window.history.state, "", url);
  }, [query, page, size]);

  const folders = [...new Set(papers.map((p) => p.folder ?? ""))].sort(
    (a, b) => Number(a !== "") - Number(b !== "") || a.localeCompare(b),
  );
  // The extraction filters and the progress on each row read one table.
  const table = tables.find((t) => t.id === query.table) ?? tables[0] ?? null;
  const tableProgress = progress.find((t) => t.table_id === table?.id);
  const extraction: Extraction | null =
    table && tableProgress
      ? {
          columns: tableProgress.columns,
          byPaper: new Map(tableProgress.papers.map((p) => [p.paper_id, p])),
        }
      : null;
  const people = [
    ...new Set(
      (tableProgress?.papers ?? []).flatMap((p) =>
        p.contributors.flatMap((c) => (c.email ? [c.email] : [])),
      ),
    ),
  ].sort();

  const matching = search(papers, query, extraction);
  const { current, pages, start, shown } = paginate(
    matching,
    page,
    size || Math.max(1, matching.length), // 0: all on one page
  );
  const grouped = byFolder(query) && folders.length > 1;
  // Ready papers of the search, for "Ask these papers" (a long list would not fit a link).
  const askable =
    matching.length <= MAX_ASK_LINK
      ? matching.filter((p) => p.status === "ready").map((p) => p.id)
      : [];
  const active = isActive(query);

  const folderCount = new Map<string, number>();
  for (const p of matching) {
    const key = p.folder ?? "";
    folderCount.set(key, (folderCount.get(key) ?? 0) + 1);
  }
  const groups = new Map<string, Paper[]>();
  for (const p of shown) {
    const key = p.folder ?? "";
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }

  function change(next: Search) {
    setQuery(next);
    setPage(0);
  }

  return (
    <div className="flex flex-col gap-3">
      {papers.length > 1 && (
        <PaperSearchPanel
          value={query}
          onChange={change}
          folders={folders}
          tables={tables}
          tableId={table?.id ?? null}
          people={people}
          me={me}
        />
      )}
      {papers.length > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-muted" aria-live="polite">
            {active
              ? `${formatInt(matching.length)} of ${formatInt(papers.length)} papers match`
              : `${formatInt(papers.length)} papers`}
          </span>
          <div className="flex items-center gap-2">
            {active && askable.length > 0 && (
              <Link
                href={`/projects/${projectId}/ask/papers?papers=${askable.join(",")}`}
                className="btn btn-secondary btn-sm"
                title="Ask a question of just these papers"
              >
                <BookOpen className="h-3.5 w-3.5" aria-hidden />
                Ask{" "}
                {askable.length === 1
                  ? "this paper"
                  : `these ${formatInt(askable.length)} papers`}
              </Link>
            )}
            {active && (
              <button
                type="button"
                onClick={() => change(clearedSearch(query))}
                className="btn btn-ghost btn-sm"
              >
                <X className="h-3.5 w-3.5" aria-hidden />
                Clear filters
              </button>
            )}
            <label className="text-subtle flex items-center gap-1.5">
              Per page
              <select
                value={size}
                onChange={(e) => {
                  setSize(Number(e.target.value));
                  setPage(0);
                }}
                className="input w-auto px-2 py-1 text-xs"
              >
                {PAGE_SIZES.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
                <option value={0}>All</option>
              </select>
            </label>
          </div>
        </div>
      )}
      {matching.length === 0 ? (
        <div className="card-muted text-muted flex flex-col items-center gap-2 p-6 text-center text-sm">
          <SearchX className="text-subtle h-5 w-5" aria-hidden />
          No papers match this search.
          <button
            type="button"
            onClick={() => change(clearedSearch(query))}
            className="btn btn-secondary btn-sm"
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div className="card divide-line divide-y overflow-hidden">
          {[...groups.entries()].map(([folder, items]) => (
            <section key={folder || "-"}>
              {(grouped || (byFolder(query) && folder)) && (
                <h3 className="bg-surface-2 text-muted flex items-center gap-1.5 px-4 py-2 text-xs font-medium">
                  <Folder className="h-3.5 w-3.5" aria-hidden />
                  {folder || "No folder"}
                  <span className="text-subtle">
                    · {folderCount.get(folder)}
                  </span>
                </h3>
              )}
              <ul className="divide-line divide-y">
                {items.map((p) => (
                  <PaperRow
                    key={p.id}
                    projectId={projectId}
                    paper={p}
                    tables={tables}
                    showFolder={!byFolder(query)}
                    extraction={
                      table && extraction
                        ? {
                            table,
                            columns: extraction.columns,
                            progress: extraction.byPaper.get(p.id),
                          }
                        : null
                    }
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      <Pager
        label="Paper pages"
        page={current}
        pages={pages}
        start={start}
        count={shown.length}
        total={matching.length}
        onPage={setPage}
      />
    </div>
  );
}

function PaperRow({
  projectId,
  paper: p,
  tables,
  showFolder,
  extraction,
}: {
  projectId: number;
  paper: Paper;
  tables: ReviewTableSummary[];
  showFolder: boolean; // when the list is not in folder sections
  extraction: {
    table: ReviewTableSummary;
    columns: number;
    progress: PaperProgress | undefined;
  } | null;
}) {
  const [pending, start] = useTransition();
  const details = useRef<HTMLDialogElement>(null);
  const status = STATUS[p.status];
  const authors = p.authors_json ?? [];
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <span className="bg-surface-3 text-subtle mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg">
        {p.status === "needs_ocr" ? (
          <ScanText className="h-4 w-4" aria-hidden />
        ) : (
          <FileText className="h-4 w-4" aria-hidden />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p
          className="truncate text-sm font-medium"
          title={p.title ?? p.filename}
        >
          {p.title ?? p.filename}
        </p>
        <p className="text-muted truncate text-xs">
          {authors.length > 0 &&
            `${authors.slice(0, 3).join(", ")}${authors.length > 3 ? " et al." : ""} · `}
          {p.year && `${p.year} · `}
          {p.title ? p.filename : formatBytes(p.size_bytes)}
          {p.page_count != null && ` · ${p.page_count} pages`}
          {p.passage_count != null && ` · ${p.passage_count} passages`}
          {showFolder && p.folder && ` · ${p.folder}`}
        </p>
        {p.status === "ready" && extraction && extraction.columns > 0 && (
          <ExtractionLine
            columns={extraction.columns}
            progress={extraction.progress}
            tableName={tables.length > 1 ? extraction.table.name : null}
          />
        )}
        {p.error && (
          <div className="mt-1 flex items-start gap-1 text-xs text-amber-700 dark:text-amber-400">
            <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
            <div className="min-w-0">
              <ErrorText text={p.error} />
            </div>
          </div>
        )}
      </div>
      {p.ocr_pages_json && p.ocr_pages_json.length > 0 && (
        <span
          className="badge badge-neutral shrink-0"
          title={`Read with OCR: page${p.ocr_pages_json.length > 1 ? "s" : ""} ${p.ocr_pages_json.join(", ")}`}
        >
          OCR
        </span>
      )}
      {p.status === "ready" && tables.length > 0 && (
        <ExtractLink projectId={projectId} paper={p} tables={tables} />
      )}
      {/* Ready is the usual state, so only the others are shown. */}
      {p.status !== "ready" && (
        <span className={`badge ${status.className} shrink-0`}>
          {(p.status === "queued" || p.status === "parsing") && (
            <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden />
          )}
          {status.label}
        </span>
      )}
      <div data-edit className="flex shrink-0 items-center gap-1">
        {(p.status === "failed" || p.status === "needs_ocr") && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            title="Read the PDF again"
            aria-label={`Read ${p.filename} again`}
            disabled={pending}
            onClick={() =>
              start(async () => void (await reparsePaper(projectId, p.id)))
            }
          >
            <RotateCw className="h-4 w-4" aria-hidden />
          </button>
        )}
        <RowMenu label={`More actions for ${p.filename}`}>
          <>
            {p.status === "ready" && (
              <button
                type="button"
                className="hover:bg-surface-3 flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left"
                onClick={() => details.current?.showModal()}
              >
                <Pencil className="text-subtle h-3.5 w-3.5" aria-hidden />
                Edit details
              </button>
            )}
            <button
              type="button"
              className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-red-600 hover:bg-red-500/10 dark:text-red-400"
              disabled={pending}
              onClick={() => {
                if (
                  confirm(
                    `Delete "${p.title ?? p.filename}"? Its row is removed from every literature table.`,
                  )
                )
                  start(async () => void (await deletePaper(projectId, p.id)));
              }}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
              Delete paper
            </button>
          </>
        </RowMenu>
        {p.status === "ready" && (
          <MetadataDialog ref={details} projectId={projectId} paper={p} />
        )}
      </div>
    </li>
  );
}

/** A "⋯" button with a small menu of the row's less frequent actions. */
function RowMenu({ label, children }: { label: string; children: ReactNode }) {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function away(e: PointerEvent | KeyboardEvent) {
      const el = menu.current;
      if (!el?.open) return;
      if (
        e instanceof KeyboardEvent
          ? e.key === "Escape"
          : !el.contains(e.target as Node)
      )
        el.open = false;
    }
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", away);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", away);
    };
  }, []);
  return (
    <details ref={menu} className="relative shrink-0">
      <summary
        className="btn btn-ghost btn-sm list-none"
        title="More actions"
        aria-label={label}
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden />
      </summary>
      {/* Choosing an item closes the menu. */}
      <div
        className="card shadow-pop absolute right-0 z-40 mt-1 flex w-44 flex-col p-1 text-sm"
        onClick={(e) => {
          if ((e.target as Element).closest("button") && menu.current)
            menu.current.open = false;
        }}
      >
        {children}
      </div>
    </details>
  );
}

/** The paper's details form; the row menu opens it (`ref` is the dialog). */
function MetadataDialog({
  ref: dialog,
  projectId,
  paper: p,
}: {
  ref: RefObject<HTMLDialogElement | null>;
  projectId: number;
  paper: Paper;
}) {
  const titleId = useId();
  const [state, action, pending] = useActionState(
    async (prev: ActionState, data: FormData) => {
      const res = await updatePaper(projectId, p.id, prev, data);
      if (!res.error) dialog.current?.close();
      return res;
    },
    { error: null },
  );
  const field = (name: string, label: string, value: string, hint?: string) => (
    <label className="flex flex-col gap-1">
      <span className="label">{label}</span>
      <input name={name} defaultValue={value} className="input" />
      {hint && <span className="text-subtle text-xs">{hint}</span>}
    </label>
  );
  return (
    <>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="border-line bg-surface text-fg shadow-pop m-auto w-[calc(100%-2rem)] max-w-lg rounded-2xl border p-0 backdrop:bg-black/40"
      >
        <form action={action} className="flex flex-col gap-3 p-6">
          <h2 id={titleId} className="text-lg font-semibold tracking-tight">
            Paper details
          </h2>
          <p className="text-muted text-sm">
            Read from the PDF. Your corrections are kept when the paper is read
            again, and fill the title, author and year columns.
          </p>
          {field("title", "Title", p.title ?? "")}
          {field(
            "authors",
            "Authors",
            (p.authors_json ?? []).join("; "),
            "Separate names with semicolons.",
          )}
          <div className="grid grid-cols-[6rem_1fr] gap-3">
            {field("year", "Year", p.year ? String(p.year) : "")}
            {field("venue", "Venue", p.venue ?? "")}
          </div>
          {field("doi", "DOI", p.doi ?? "")}
          {state.error && (
            <p role="alert" className="text-sm text-red-600">
              {state.error}
            </p>
          )}
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => dialog.current?.close()}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={pending}
            >
              {pending ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

/** How far the paper is extracted in the chosen table, and who filled its fields. */
function ExtractionLine({
  columns,
  progress: pr,
  tableName,
}: {
  columns: number;
  progress: PaperProgress | undefined;
  tableName: string | null; // shown when there are several tables
}) {
  const done = pr?.done ?? 0;
  const filling = pr?.filling ?? 0;
  const people = (pr?.contributors ?? []).filter(
    (c) => c.by_hand + c.by_ai > 0,
  );
  const where = tableName ? ` in ${tableName}` : "";
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      {done >= columns ? (
        <span
          className="badge badge-success"
          title={`Every field has a value or is marked not found${where}`}
        >
          <CircleCheck className="h-3 w-3" aria-hidden />
          Extracted
        </span>
      ) : done > 0 || filling > 0 ? (
        <span className="badge badge-brand" title={`Fields done${where}`}>
          {filling > 0 && (
            <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden />
          )}
          {done} of {columns} fields
        </span>
      ) : (
        <span className="badge badge-neutral">Not started</span>
      )}
      {tableName && <span className="text-subtle truncate">{tableName}</span>}
      {people.map((c) => (
        <span
          key={c.email ?? "-"}
          className="text-muted inline-flex max-w-64 items-center gap-1"
          title={[
            c.by_hand > 0 &&
              `${c.by_hand} field${c.by_hand === 1 ? "" : "s"} typed in`,
            c.by_ai > 0 &&
              `${c.by_ai} filled by the AI${c.email ? " at their request" : ""}`,
          ]
            .filter(Boolean)
            .join(", ")}
        >
          <span className="truncate">
            {c.email ?? "Earlier, before names were recorded"}
          </span>
          <span className="text-subtle tabular-nums">
            {c.by_hand > 0 && c.by_hand}
            {c.by_ai > 0 && (
              <span className="inline-flex items-center gap-0.5">
                {c.by_hand > 0 && " + "}
                <Sparkles className="h-3 w-3" aria-label="AI" />
                {c.by_ai}
              </span>
            )}
          </span>
        </span>
      ))}
      {pr?.last_edit_at && pr.last_edit_by && (
        <span
          className="text-subtle"
          title={new Date(pr.last_edit_at).toLocaleString()}
          suppressHydrationWarning
        >
          · last change {formatAgo(pr.last_edit_at)}
          {people.length > 1 && ` by ${pr.last_edit_by}`}
        </span>
      )}
    </div>
  );
}

/** Opens the paper beside its extraction form; asks which table when there are several. */
function ExtractLink({
  projectId,
  paper,
  tables,
}: {
  projectId: number;
  paper: Paper;
  tables: ReviewTableSummary[];
}) {
  const href = (tableId: number) =>
    `/projects/${projectId}/literature/${tableId}/papers/${paper.id}`;
  const label = (
    <>
      <SquarePen className="h-3.5 w-3.5" aria-hidden />
      <span className="hidden sm:inline">Extract</span>
    </>
  );
  if (tables.length === 1)
    return (
      <Link
        href={href(tables[0].id)}
        className="btn btn-secondary btn-sm shrink-0"
        title={`Extract this paper with the PDF open (${tables[0].name})`}
        aria-label={`Extract ${paper.title ?? paper.filename}`}
      >
        {label}
      </Link>
    );
  return (
    <details className="relative shrink-0">
      <summary
        className="btn btn-secondary btn-sm list-none"
        title="Extract this paper with the PDF open"
        aria-label={`Extract ${paper.title ?? paper.filename}`}
      >
        {label}
      </summary>
      <div className="card shadow-pop absolute right-0 z-40 mt-1 flex w-56 flex-col p-1 text-sm">
        <p className="text-subtle px-2.5 pt-1 pb-1.5 text-xs">
          Into which table?
        </p>
        {tables.map((t) => (
          <Link
            key={t.id}
            href={href(t.id)}
            className="hover:bg-surface-3 truncate rounded-md px-2.5 py-1.5"
          >
            {t.name}
          </Link>
        ))}
      </div>
    </details>
  );
}
