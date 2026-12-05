"use client";

import {
  Combine,
  Search,
  FileSpreadsheet,
  GitCompareArrows,
  LoaderCircle,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { ErrorText } from "@/components/error-text";
import { deleteDataset, deleteDatasets } from "@/app/projects/[id]/actions";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PAGE_SIZE, Pager, paginate } from "@/components/pager";
import { formatBytes, formatInt } from "@/lib/format";
import type { Dataset, DatasetStatus } from "@/lib/types";

const STATUS_LABEL: Record<DatasetStatus, string> = {
  queued: "Queued",
  loading: "Loading",
  profiling: "Profiling",
  ready: "Ready",
  failed: "Failed",
};

const MAX_SELECTED = 20; // the most the compare and combine API accepts

function sourceSummary(d: Dataset): string | null {
  const spec = d.source_json;
  if (d.kind !== "combined" || !spec) return null;
  const labels = spec.labels ?? [];
  return spec.mode === "stack"
    ? `Stacked from ${labels.join(", ")}`
    : `${labels[0]} joined with ${labels[1]} (${spec.how} join)`;
}

/** Processing and failed datasets first, so problems never hide on a later page; then newest first. */
function order(a: Dataset, b: Dataset): number {
  return (
    Number(a.status === "ready") - Number(b.status === "ready") || b.id - a.id
  );
}

export function DatasetList({
  projectId,
  datasets,
}: {
  projectId: number;
  datasets: Dataset[];
}) {
  const [picked, setPicked] = useState<number[]>([]);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);

  const ready = datasets.filter((d) => d.status === "ready");
  const canSelect = ready.length > 1;
  // Drop datasets that were deleted (or are re-profiling) since they were ticked.
  const selected = picked.filter((id) => ready.some((d) => d.id === id));
  const selectedDatasets = selected.map((id) =>
    ready.find((d) => d.id === id)!,
  );

  const q = query.trim().toLowerCase();
  const matching = [...datasets]
    .sort(order)
    .filter(
      (d) =>
        !q ||
        d.original_filename.toLowerCase().includes(q) ||
        d.table_name.toLowerCase().includes(q),
    );
  const { current, pages, start, shown } = paginate(matching, page);

  const pageIds = shown.filter((d) => d.status === "ready").map((d) => d.id);
  const matchingIds = matching
    .filter((d) => d.status === "ready")
    .map((d) => d.id);
  const pageSelected =
    pageIds.length > 0 && pageIds.every((id) => selected.includes(id));
  const allMatchingSelected = matchingIds.every((id) => selected.includes(id));

  function toggle(id: number) {
    setPicked(
      selected.includes(id)
        ? selected.filter((x) => x !== id)
        : selected.length < MAX_SELECTED
          ? [...selected, id]
          : selected,
    );
  }

  function add(ids: number[]) {
    const extra = ids.filter((id) => !selected.includes(id));
    setPicked([...selected, ...extra].slice(0, MAX_SELECTED));
  }

  function togglePage() {
    if (pageSelected) setPicked(selected.filter((id) => !pageIds.includes(id)));
    else add(pageIds);
  }

  function search(value: string) {
    setQuery(value);
    setPage(0);
  }

  return (
    <div className="flex flex-col gap-3">
      {datasets.length > PAGE_SIZE && (
        <label className="relative">
          <span className="sr-only">Search datasets</span>
          <Search
            className="text-subtle pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2"
            aria-hidden
          />
          <input
            type="search"
            value={query}
            onChange={(e) => search(e.target.value)}
            placeholder="Search datasets by file or table name"
            className="input pl-9"
          />
        </label>
      )}

      {canSelect &&
        (selected.length === 0 ? (
          <p className="text-subtle text-xs">
            Tick datasets to compare them or combine them into one.
          </p>
        ) : (
          <div className="card flex flex-col gap-3 p-3">
            <p className="text-muted text-xs font-medium">
              Selected ({selected.length}
              {selected.length >= MAX_SELECTED ? `, the most allowed` : ""})
            </p>
            <ul className="flex flex-wrap gap-x-4 gap-y-2">
              {selectedDatasets.map((d) => (
                <li key={d.id}>
                  <label
                    className="flex max-w-60 cursor-pointer items-center gap-2 text-sm"
                    title={d.original_filename}
                  >
                    <input
                      type="checkbox"
                      checked
                      onChange={() => toggle(d.id)}
                      aria-label={`Unselect ${d.original_filename}`}
                      className="h-4 w-4 shrink-0 accent-(--brand)"
                    />
                    <span className="truncate">{d.original_filename}</span>
                  </label>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/projects/${projectId}/compare?ids=${selected.join(",")}`}
                className="btn btn-primary btn-sm"
              >
                <GitCompareArrows className="h-3.5 w-3.5" aria-hidden />
                Compare and combine ({selected.length})
              </Link>
              <button
                type="button"
                onClick={() => setPicked([])}
                className="btn btn-ghost btn-sm"
              >
                Clear selection
              </button>
              <ConfirmDialog
                triggerLabel={
                  <>
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    Delete ({selected.length})
                  </>
                }
                triggerClassName="btn btn-ghost btn-sm text-red-600 dark:text-red-400 sm:ml-auto"
                title={`Delete ${selected.length} dataset${selected.length === 1 ? "" : "s"}?`}
                confirmLabel={`Delete ${selected.length} dataset${selected.length === 1 ? "" : "s"}`}
                action={deleteDatasets.bind(
                  null,
                  projectId,
                  selectedDatasets.map((d) => ({
                    id: d.id,
                    name: d.original_filename,
                  })),
                )}
              >
                <ul className="border-line bg-surface-2 mb-3 max-h-48 list-disc overflow-auto rounded-lg border py-2 pr-3 pl-7">
                  {selectedDatasets.map((d) => (
                    <li key={d.id} className="wrap-anywhere">
                      {d.original_filename}
                    </li>
                  ))}
                </ul>
                <p>
                  This removes their tables, profiles, column descriptions and
                  detected links, and any uploaded files. Combined datasets
                  built from them are kept.
                </p>
                <p className="mt-2 font-medium">This cannot be undone.</p>
              </ConfirmDialog>
            </div>
          </div>
        ))}

      {canSelect && pageIds.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 text-xs">
          <label className="text-muted flex w-fit cursor-pointer items-center gap-3">
            <input
              type="checkbox"
              checked={pageSelected}
              ref={(el) => {
                if (el)
                  el.indeterminate =
                    !pageSelected &&
                    pageIds.some((id) => selected.includes(id));
              }}
              onChange={togglePage}
              className="h-4 w-4 shrink-0 accent-(--brand)"
            />
            {pages > 1
              ? "Select all on this page"
              : `Select all (${pageIds.length})`}
          </label>
          {pages > 1 &&
            pageSelected &&
            (allMatchingSelected ? (
              <span className="text-subtle">
                All {matchingIds.length} {q ? "matching " : ""}datasets are
                selected.
              </span>
            ) : matchingIds.length <= MAX_SELECTED ? (
              <button
                type="button"
                onClick={() => add(matchingIds)}
                className="text-brand font-medium hover:underline"
              >
                Select all {matchingIds.length} {q ? "matching " : ""}
                datasets
              </button>
            ) : (
              <span className="text-subtle">
                You can compare or combine up to {MAX_SELECTED} datasets at
                once.
              </span>
            ))}
        </div>
      )}

      {shown.length > 0 ? (
        <ul className="card divide-line divide-y">
          {shown.map((d) => {
            const summary = sourceSummary(d);
            const isReady = d.status === "ready";
            return (
              <li
                key={d.id}
                className="group has-[a:hover]:bg-surface-2 relative flex items-center gap-3 px-4 py-3.5 transition-colors first:rounded-t-xl last:rounded-b-xl"
              >
                {canSelect && (
                  <input
                    type="checkbox"
                    aria-label={`Select ${d.original_filename}`}
                    disabled={!isReady}
                    checked={selected.includes(d.id)}
                    onChange={() => toggle(d.id)}
                    className="relative z-10 h-4 w-4 shrink-0 accent-(--brand) disabled:opacity-30"
                  />
                )}
                <span className="bg-surface-3 text-muted grid h-9 w-9 shrink-0 place-items-center rounded-lg">
                  {d.kind === "combined" ? (
                    <Combine className="h-4 w-4" aria-hidden />
                  ) : (
                    <FileSpreadsheet className="h-4 w-4" aria-hidden />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {isReady ? (
                      <Link
                        href={`/projects/${projectId}/datasets/${d.id}`}
                        className="truncate font-medium after:absolute after:inset-0"
                      >
                        {d.original_filename}
                      </Link>
                    ) : (
                      <p className="truncate font-medium">
                        {d.original_filename}
                      </p>
                    )}
                    {d.kind === "combined" && (
                      <span className="badge badge-neutral">Combined</span>
                    )}
                  </div>
                  <p className="text-subtle mt-0.5 truncate text-xs">
                    <code>{d.table_name}</code>
                    {d.kind === "upload" && ` · ${formatBytes(d.size_bytes)}`}
                    {isReady &&
                      ` · ${formatInt(d.row_count)} rows × ${formatInt(d.column_count)} columns`}
                  </p>
                  {summary && (
                    <p className="text-subtle truncate text-xs">{summary}</p>
                  )}
                  {d.status === "failed" && d.error && (
                    <div className="mt-1 text-xs break-words text-red-600 dark:text-red-400">
                      <ErrorText text={d.error} />
                    </div>
                  )}
                </div>
                <span
                  className={`badge ${
                    isReady
                      ? "badge-success"
                      : d.status === "failed"
                        ? "badge-danger"
                        : "badge-brand"
                  }`}
                >
                  {!isReady && d.status !== "failed" && (
                    <LoaderCircle
                      className="h-3 w-3 animate-spin"
                      aria-hidden
                    />
                  )}
                  {STATUS_LABEL[d.status]}
                </span>
                {(isReady || d.status === "failed") && (
                  <div className="relative z-10">
                    <ConfirmDialog
                      triggerLabel={
                        <>
                          <Trash2 className="h-3.5 w-3.5" aria-hidden />
                          <span className="sr-only">
                            Delete {d.original_filename}
                          </span>
                        </>
                      }
                      triggerClassName="btn btn-sm btn-ghost"
                      title={`Delete ${d.original_filename}?`}
                      confirmLabel="Delete dataset"
                      action={deleteDataset.bind(null, projectId, d.id, false)}
                    >
                      <p>
                        This removes the table, its profile, column descriptions
                        and detected links
                        {d.kind === "upload" ? ", and the uploaded file" : ""}.
                        Combined datasets built from it are kept.
                      </p>
                      <p className="mt-2 font-medium">This cannot be undone.</p>
                    </ConfirmDialog>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-subtle card p-4 text-sm">
          No datasets match &ldquo;{query.trim()}&rdquo;.
        </p>
      )}

      <Pager
        label="Datasets pages"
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
