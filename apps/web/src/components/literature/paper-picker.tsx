"use client";

import { Folder, Search as SearchIcon, X } from "lucide-react";
import { useId, useRef, useState } from "react";

import type { Paper } from "@/lib/types";
import { fold } from "./paper-search";

/**
 * A dialog to tick the papers a chat asks. `onChoose` gets the ticked ids, or null when none
 * are ticked: in paper chat that means every ready paper (`emptyMeans="all"`), in the data
 * chat no paper at all (`emptyMeans="none"`).
 */
export function PaperPicker({
  papers,
  chosen,
  onChoose,
  disabled,
  label,
  emptyMeans = "all",
}: {
  papers: Paper[]; // the ready papers
  chosen: number[] | null;
  onChoose: (ids: number[] | null) => void;
  disabled: boolean;
  label: string;
  emptyMeans?: "all" | "none";
}) {
  const all = emptyMeans === "all";
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const [filter, setFilter] = useState("");

  const words = fold(filter).split(/\s+/).filter(Boolean);
  const shown = papers.filter((p) => {
    if (!words.length) return true;
    const text = fold(
      [
        p.title,
        p.filename,
        (p.authors_json ?? []).join(" "),
        p.year,
        p.folder,
        p.doi,
      ]
        .filter(Boolean)
        .join(" "),
    );
    return words.every((w) => text.includes(w));
  });
  const allShownTicked =
    shown.length > 0 && shown.every((p) => ticked.has(p.id));

  function open() {
    setTicked(new Set(chosen ?? []));
    setFilter("");
    dialog.current?.showModal();
  }

  function toggle(id: number) {
    setTicked((now) => {
      const next = new Set(now);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function tickShown(on: boolean) {
    setTicked((now) => {
      const next = new Set(now);
      for (const p of shown) {
        if (on) next.add(p.id);
        else next.delete(p.id);
      }
      return next;
    });
  }

  function apply() {
    // Keep the order of the list, so the address stays stable.
    const ids = papers.filter((p) => ticked.has(p.id)).map((p) => p.id);
    onChoose(ids.length ? ids : null);
    dialog.current?.close();
  }

  return (
    <>
      <button
        type="button"
        onClick={open}
        disabled={disabled}
        className="link text-xs"
      >
        {label}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="border-line bg-surface text-fg shadow-pop m-auto w-[calc(100%-2rem)] max-w-xl rounded-2xl border p-0 backdrop:bg-black/40"
      >
        <div className="flex max-h-[80vh] flex-col">
          <div className="flex flex-col gap-3 p-5 pb-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id={titleId}
                  className="text-lg font-semibold tracking-tight"
                >
                  {all ? "Choose papers to ask" : "Use papers in the answer"}
                </h2>
                <p className="text-muted text-sm">
                  {all
                    ? `Leave every box empty to ask all ${papers.length} ready papers.`
                    : "The answer may search and cite the papers you tick. Your data is always used."}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm -mt-1 -mr-2"
                aria-label="Close"
                onClick={() => dialog.current?.close()}
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
            <label className="relative">
              <span className="sr-only">Find papers</span>
              <SearchIcon
                className="text-subtle pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2"
                aria-hidden
              />
              <input
                type="search"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Title, author, year, folder or file name"
                className="input pl-9"
              />
            </label>
            <div className="text-muted flex items-center justify-between gap-2 text-xs">
              <span aria-live="polite">
                {ticked.size === 0
                  ? all
                    ? "None ticked: all papers will be asked"
                    : "None ticked: data only"
                  : `${ticked.size} ticked`}
                {words.length > 0 && ` · ${shown.length} shown`}
              </span>
              <span className="flex items-center gap-3">
                <button
                  type="button"
                  className="link"
                  disabled={shown.length === 0}
                  onClick={() => tickShown(!allShownTicked)}
                >
                  {allShownTicked
                    ? words.length
                      ? "Untick shown"
                      : "Untick all"
                    : words.length
                      ? "Tick shown"
                      : "Tick all"}
                </button>
                {ticked.size > 0 && (
                  <button
                    type="button"
                    className="link"
                    onClick={() => setTicked(new Set())}
                  >
                    Clear
                  </button>
                )}
              </span>
            </div>
          </div>
          <ul className="border-line divide-line min-h-0 flex-1 divide-y overflow-y-auto border-y">
            {shown.length === 0 && (
              <li className="text-muted px-5 py-6 text-center text-sm">
                No paper matches.
              </li>
            )}
            {shown.map((p) => {
              const authors = p.authors_json ?? [];
              return (
                <li key={p.id}>
                  <label className="hover:bg-surface-2 flex cursor-pointer items-start gap-3 px-5 py-2.5">
                    <input
                      type="checkbox"
                      checked={ticked.has(p.id)}
                      onChange={() => toggle(p.id)}
                      className="accent-brand mt-1 h-4 w-4 shrink-0"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {p.title ?? p.filename}
                      </span>
                      <span className="text-muted flex items-center gap-1 truncate text-xs">
                        {authors.length > 0 &&
                          `${authors.slice(0, 2).join(", ")}${authors.length > 2 ? " et al." : ""}`}
                        {authors.length > 0 && p.year && " · "}
                        {p.year}
                        {!authors.length && !p.year && p.title && p.filename}
                        {p.folder && (
                          <span className="text-subtle inline-flex items-center gap-1">
                            {(authors.length > 0 || p.year || p.title) && " · "}
                            <Folder className="h-3 w-3" aria-hidden />
                            {p.folder}
                          </span>
                        )}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <div className="flex justify-end gap-2 p-4">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => dialog.current?.close()}
            >
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={apply}>
              {ticked.size === 0
                ? all
                  ? `Ask all ${papers.length} papers`
                  : "Data only"
                : `${all ? "Ask" : "Use"} ${ticked.size} paper${ticked.size === 1 ? "" : "s"}`}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
