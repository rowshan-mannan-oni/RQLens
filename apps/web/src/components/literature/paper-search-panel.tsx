"use client";

import {
  ChevronDown,
  ListFilter,
  Plus,
  Search as SearchIcon,
  X,
} from "lucide-react";
import { useId, useState } from "react";

import {
  BY_AI,
  BY_HAND,
  DEFAULT_SEARCH,
  EMPTY_RULE,
  EXTRACTION,
  FIELDS,
  OPERATORS,
  SORTS,
  STATUSES,
  queryString,
  type ExtractionFilter,
  type Field,
  type Operator,
  type Rule,
  type Search,
  type Sort,
  type StatusFilter,
} from "./paper-search";

const MAX_RULES = 8;

/** Simple search (title or DOI, authors) or a Scopus-style rule builder, plus year, status,
 * folder and sort filters that apply to both. */
export function PaperSearchPanel({
  value: s,
  onChange,
  folders,
  tables,
  tableId,
  people,
  me,
}: {
  value: Search;
  onChange: (next: Search) => void;
  folders: string[]; // "" stands for papers outside any folder
  tables: { id: number; name: string }[];
  tableId: number | null; // the table the extraction filters read
  people: string[]; // emails of everyone who filled a field of that table
  me: string | null;
}) {
  const id = useId();
  const set = (patch: Partial<Search>) => onChange({ ...s, ...patch });
  const setRule = (i: number, patch: Partial<Rule>) =>
    set({ rules: s.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const query = queryString(s.rules);
  const filters = filterCount(s);
  // The filters fold away; they start open when the address already sets one.
  const [showFilters, setShowFilters] = useState(filters > 0);

  return (
    <div className="card flex flex-col gap-3 p-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div
          role="tablist"
          aria-label="Search mode"
          className="bg-surface-3 flex w-fit gap-1 rounded-lg p-0.5 text-xs"
        >
          {(["simple", "advanced"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              role="tab"
              aria-selected={s.mode === mode}
              onClick={() => set({ mode })}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                s.mode === mode
                  ? "bg-surface text-fg shadow-xs"
                  : "text-muted hover:text-fg"
              }`}
            >
              {mode === "simple" ? "Simple search" : "Advanced search"}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            aria-expanded={showFilters}
            aria-controls={`${id}-filters`}
            onClick={() => setShowFilters((v) => !v)}
            className={`btn btn-sm ${filters > 0 ? "btn-secondary border-brand/50 text-brand-fg" : "btn-ghost"}`}
          >
            <ListFilter className="h-3.5 w-3.5" aria-hidden />
            Filters
            {filters > 0 && (
              <span className="bg-brand rounded-full px-1.5 text-[10px] leading-4 font-semibold text-white">
                {filters}
              </span>
            )}
            <ChevronDown
              className={`h-3.5 w-3.5 transition ${showFilters ? "rotate-180" : ""}`}
              aria-hidden
            />
          </button>
          <label className="text-subtle flex items-center gap-1.5">
            <span className="hidden sm:inline">Sort</span>
            <select
              aria-label="Sort by"
              value={s.sort}
              onChange={(e) => set({ sort: e.target.value as Sort })}
              className="input w-auto px-2 py-1 text-xs"
            >
              {(Object.keys(SORTS) as Sort[]).map((k) => (
                <option key={k} value={k}>
                  {SORTS[k]}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {s.mode === "simple" ? (
        <div className="grid gap-2 sm:grid-cols-[3fr_2fr]">
          <label className="relative">
            <span className="sr-only">Title, DOI or file name</span>
            <SearchIcon
              className="text-subtle pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2"
              aria-hidden
            />
            <input
              type="search"
              value={s.text}
              onChange={(e) => set({ text: e.target.value })}
              placeholder="Title, DOI or file name"
              className="input pl-9"
            />
          </label>
          <label>
            <span className="sr-only">Authors</span>
            <input
              type="search"
              value={s.author}
              onChange={(e) => set({ author: e.target.value })}
              placeholder="Author, e.g. Smith"
              className="input"
            />
          </label>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <ul className="flex flex-col gap-2">
            {s.rules.map((r, i) => (
              <li
                key={i}
                className="grid grid-cols-[6.5rem_8.5rem_minmax(0,1fr)_2rem] items-center gap-2"
              >
                {i === 0 ? (
                  <span className="text-subtle px-1 text-xs">Search in</span>
                ) : (
                  <select
                    aria-label={`Operator for rule ${i + 1}`}
                    value={r.op}
                    onChange={(e) =>
                      setRule(i, { op: e.target.value as Operator })
                    }
                    className="input px-2 py-1.5 text-xs"
                  >
                    {(Object.keys(OPERATORS) as Operator[]).map((op) => (
                      <option key={op} value={op}>
                        {OPERATORS[op]}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  aria-label={`Field for rule ${i + 1}`}
                  value={r.field}
                  onChange={(e) =>
                    setRule(i, { field: e.target.value as Field })
                  }
                  className="input px-2 py-1.5 text-xs"
                >
                  {(Object.keys(FIELDS) as Field[]).map((f) => (
                    <option key={f} value={f}>
                      {FIELDS[f].label}
                    </option>
                  ))}
                </select>
                <input
                  type="search"
                  aria-label={`Search term for rule ${i + 1}`}
                  value={r.term}
                  onChange={(e) => setRule(i, { term: e.target.value })}
                  placeholder={
                    i === 0 ? 'e.g. "deep learning" review' : "Search term"
                  }
                  className="input py-1.5"
                />
                <button
                  type="button"
                  aria-label={`Remove rule ${i + 1}`}
                  title="Remove rule"
                  disabled={s.rules.length === 1 && !r.term}
                  onClick={() =>
                    set({
                      rules:
                        s.rules.length === 1
                          ? [EMPTY_RULE]
                          : s.rules.filter((_, j) => j !== i),
                    })
                  }
                  className="btn btn-ghost btn-sm px-1.5"
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={s.rules.length >= MAX_RULES}
              onClick={() => set({ rules: [...s.rules, EMPTY_RULE] })}
              className="btn btn-secondary btn-sm"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden />
              Add rule
            </button>
            <p className="text-subtle text-xs">
              Words can be in any order; put a phrase in quotes. AND is applied
              before OR.
            </p>
          </div>
          {query && (
            <p
              className="code-block py-2 text-[11px]"
              aria-label="Query"
              title="The search as a query"
            >
              {query}
            </p>
          )}
        </div>
      )}

      <div
        id={`${id}-filters`}
        hidden={!showFilters}
        className="border-line flex flex-wrap items-end gap-x-3 gap-y-2 border-t pt-3 text-xs"
      >
        <fieldset className="flex items-end gap-1">
          <legend className="text-subtle mb-1">Year</legend>
          <input
            type="number"
            inputMode="numeric"
            aria-label="From year"
            placeholder="From"
            value={s.yearFrom}
            onChange={(e) => set({ yearFrom: e.target.value })}
            className="input w-20 px-2 py-1.5 text-xs"
          />
          <span className="text-subtle pb-2">–</span>
          <input
            type="number"
            inputMode="numeric"
            aria-label="To year"
            placeholder="To"
            value={s.yearTo}
            onChange={(e) => set({ yearTo: e.target.value })}
            className="input w-20 px-2 py-1.5 text-xs"
          />
        </fieldset>
        <label className="flex flex-col gap-1">
          <span className="text-subtle">Status</span>
          <select
            value={s.status}
            onChange={(e) => set({ status: e.target.value as StatusFilter })}
            className="input w-auto px-2 py-1.5 text-xs"
          >
            {(Object.keys(STATUSES) as StatusFilter[]).map((k) => (
              <option key={k} value={k}>
                {STATUSES[k]}
              </option>
            ))}
          </select>
        </label>
        {tables.length > 0 && (
          <fieldset className="border-line flex flex-wrap items-end gap-2 sm:border-l sm:pl-2">
            <legend className="sr-only">Extraction</legend>
            {tables.length > 1 && (
              <label className="flex flex-col gap-1">
                <span className="text-subtle">Table</span>
                <select
                  value={tableId ?? ""}
                  onChange={(e) => set({ table: Number(e.target.value) })}
                  className="input w-auto max-w-44 px-2 py-1.5 text-xs"
                >
                  {tables.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="flex flex-col gap-1">
              <span className="text-subtle">Extraction</span>
              <select
                value={s.extraction}
                onChange={(e) =>
                  set({ extraction: e.target.value as ExtractionFilter })
                }
                className="input w-auto px-2 py-1.5 text-xs"
              >
                {(Object.keys(EXTRACTION) as ExtractionFilter[]).map((k) => (
                  <option key={k} value={k}>
                    {EXTRACTION[k]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-subtle">Extracted by</span>
              <select
                value={s.by}
                onChange={(e) => set({ by: e.target.value })}
                className="input w-auto max-w-56 px-2 py-1.5 text-xs"
              >
                <option value="">Anyone</option>
                {me && <option value={me}>Me ({me})</option>}
                {people
                  .filter((e) => e !== me)
                  .map((e) => (
                    <option key={e} value={e}>
                      {e}
                    </option>
                  ))}
                {/* A filter from a shared link can name someone with no fields here. */}
                {s.by &&
                  s.by !== BY_HAND &&
                  s.by !== BY_AI &&
                  s.by !== me &&
                  !people.includes(s.by) && (
                    <option value={s.by}>{s.by}</option>
                  )}
                <option value={BY_HAND}>Anyone, by hand</option>
                <option value={BY_AI}>The AI</option>
              </select>
            </label>
          </fieldset>
        )}
        {folders.length > 1 && (
          <label className="flex flex-col gap-1">
            <span className="text-subtle">Folder</span>
            <select
              value={s.folder ?? `${id}-all`}
              onChange={(e) =>
                set({
                  folder:
                    e.target.value === `${id}-all` ? null : e.target.value,
                })
              }
              className="input w-auto max-w-48 px-2 py-1.5 text-xs"
            >
              <option value={`${id}-all`}>All folders</option>
              {folders.map((f) => (
                <option key={f} value={f}>
                  {f || "No folder"}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
    </div>
  );
}

/** Filters set below the search box (year counts once), for the Filters button. */
function filterCount(s: Search): number {
  return [
    s.yearFrom.trim() !== "" || s.yearTo.trim() !== "",
    s.status !== DEFAULT_SEARCH.status,
    s.extraction !== DEFAULT_SEARCH.extraction,
    s.by !== DEFAULT_SEARCH.by,
    s.folder !== DEFAULT_SEARCH.folder,
  ].filter(Boolean).length;
}

/** Everything back to default except the mode, sort and table the user picked. */
export function clearedSearch(s: Search): Search {
  return { ...DEFAULT_SEARCH, mode: s.mode, sort: s.sort, table: s.table };
}
