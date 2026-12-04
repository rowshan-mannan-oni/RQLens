"use client";

import { ChevronsDownUp, ChevronsUpDown } from "lucide-react";

/** Open or close the details of every research question card on the page. */
export function ExpandAll() {
  function setAll(open: boolean) {
    document
      .querySelectorAll<HTMLDetailsElement>("details[data-rq-body]")
      .forEach((d) => (d.open = open));
  }
  return (
    <div className="flex justify-end gap-1">
      <button
        type="button"
        onClick={() => setAll(true)}
        className="btn btn-sm btn-ghost"
      >
        <ChevronsUpDown className="h-3.5 w-3.5" aria-hidden />
        Expand all
      </button>
      <button
        type="button"
        onClick={() => setAll(false)}
        className="btn btn-sm btn-ghost"
      >
        <ChevronsDownUp className="h-3.5 w-3.5" aria-hidden />
        Collapse all
      </button>
    </div>
  );
}
