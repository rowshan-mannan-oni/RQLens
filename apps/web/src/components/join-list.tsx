"use client";

import { Link2 } from "lucide-react";
import { useState } from "react";

import { Pager, paginate } from "@/components/pager";
import { formatInt, formatPct } from "@/lib/format";
import type { Relationship } from "@/lib/types";

/** Strongest first: matching names, then the side with the best coverage, then shared values. */
function strength(a: Relationship, b: Relationship): number {
  return (
    Number(b.name_match) - Number(a.name_match) ||
    Math.max(b.left.coverage, b.right.coverage) -
      Math.max(a.left.coverage, a.right.coverage) ||
    b.shared_values - a.shared_values
  );
}

/** Possible joins, strongest first, ten to a page. */
export function JoinList({ joins }: { joins: Relationship[] }) {
  const [page, setPage] = useState(0);
  const sorted = [...joins].sort(strength);
  // The list can shrink when a dataset is deleted or re-profiled.
  const { current, pages, start, shown } = paginate(sorted, page);

  return (
    <div className="flex flex-col gap-3">
      <ul className="card divide-line divide-y">
        {shown.map((j) => (
          <li key={j.id} className="flex gap-3 p-4">
            <span className="bg-surface-3 text-muted mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-md">
              <Link2 className="h-3.5 w-3.5" aria-hidden />
            </span>
            <div className="min-w-0 text-sm">
              <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                <code className="text-muted">{j.left.table_name}.</code>
                <span className="font-medium">{j.left.column_label}</span>
                <span className="text-subtle">↔</span>
                <code className="text-muted">{j.right.table_name}.</code>
                <span className="font-medium">{j.right.column_label}</span>
                <span className="badge badge-neutral ml-1">
                  {j.cardinality}
                </span>
                {j.name_match && (
                  <span className="badge badge-brand">names match</span>
                )}
              </p>
              <p className="text-subtle mt-1 text-xs">
                {formatInt(j.shared_values)} shared values ·{" "}
                {formatPct(j.left.coverage, 0)} of {j.left.column_label} found ·{" "}
                {formatPct(j.right.coverage, 0)} of {j.right.column_label} found
              </p>
            </div>
          </li>
        ))}
      </ul>

      <Pager
        label="Possible joins pages"
        page={current}
        pages={pages}
        start={start}
        count={shown.length}
        total={sorted.length}
        onPage={setPage}
      />
    </div>
  );
}
