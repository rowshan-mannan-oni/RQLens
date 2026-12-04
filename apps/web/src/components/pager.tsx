import { ChevronLeft, ChevronRight } from "lucide-react";

import { formatInt } from "@/lib/format";

export const PAGE_SIZE = 10;

/** Which slice of a list a page shows; a page past the end moves to the last one. */
export function paginate<T>(items: T[], page: number, size = PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const current = Math.min(page, pages - 1);
  const start = current * size;
  return { current, pages, start, shown: items.slice(start, start + size) };
}

/** "11–20 of 42" with Previous and Next; renders nothing when everything fits on one page. */
export function Pager({
  label,
  page,
  pages,
  start,
  count,
  total,
  onPage,
}: {
  label: string; // names the list for screen readers, e.g. "Datasets pages"
  page: number;
  pages: number;
  start: number;
  count: number; // items on this page
  total: number;
  onPage: (page: number) => void;
}) {
  if (pages <= 1) return null;
  return (
    <nav
      aria-label={label}
      className="flex items-center justify-between gap-3 text-xs"
    >
      <span className="text-subtle tabular-nums" aria-live="polite">
        {formatInt(start + 1)}–{formatInt(start + count)} of {formatInt(total)}
      </span>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onPage(page - 1)}
          disabled={page === 0}
          className="btn btn-secondary btn-sm disabled:opacity-40"
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden />
          Previous
        </button>
        <button
          type="button"
          onClick={() => onPage(page + 1)}
          disabled={page >= pages - 1}
          className="btn btn-secondary btn-sm disabled:opacity-40"
        >
          Next
          <ChevronRight className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>
    </nav>
  );
}
