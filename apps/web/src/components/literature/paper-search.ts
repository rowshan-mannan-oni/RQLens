import type { Paper, PaperProgress } from "@/lib/types";

/** Fields a search term can look in; "all" looks in every one of them. */
export const FIELDS = {
  all: { label: "All fields", code: "ALL" },
  title: { label: "Title", code: "TITLE" },
  authors: { label: "Authors", code: "AUTH" },
  doi: { label: "DOI", code: "DOI" },
  venue: { label: "Venue", code: "SRCTITLE" },
  year: { label: "Year", code: "PUBYEAR" },
  filename: { label: "File name", code: "FILE" },
  folder: { label: "Folder", code: "FOLDER" },
  cite_key: { label: "Citation key", code: "KEY" },
} as const;
export type Field = keyof typeof FIELDS;

export type Operator = "and" | "or" | "not";
export const OPERATORS: Record<Operator, string> = {
  and: "AND",
  or: "OR",
  not: "AND NOT",
};

export type Rule = { op: Operator; field: Field; term: string };

export const STATUSES = {
  any: "Any status",
  ready: "Ready",
  processing: "Being read",
  attention: "Failed or needs OCR",
  incomplete: "Missing title, authors or year",
} as const;
export type StatusFilter = keyof typeof STATUSES;

export const SORTS = {
  file: "Folder and file name",
  added: "Recently added",
  title: "Title (A–Z)",
  year_desc: "Year (newest first)",
  year_asc: "Year (oldest first)",
  author: "First author (A–Z)",
  extracted: "Recently extracted",
} as const;
export type Sort = keyof typeof SORTS;

export const EXTRACTION = {
  any: "Any progress",
  not_started: "Not started",
  in_progress: "In progress",
  complete: "Fully extracted",
} as const;
export type ExtractionFilter = keyof typeof EXTRACTION;
export type ExtractionState = Exclude<ExtractionFilter, "any">;

/** `by` values that are not an email. */
export const BY_HAND = "@hand";
export const BY_AI = "@ai";

/** One literature table's progress, which the extraction filters and sort read. */
export type Extraction = {
  columns: number;
  byPaper: Map<number, PaperProgress>;
};

/** Where a ready paper stands in the table; null for papers that are not ready (they have no
 * row to fill) or a table without columns. */
export function extractionState(
  p: Paper,
  x: Extraction,
): ExtractionState | null {
  if (p.status !== "ready" || x.columns === 0) return null;
  const pr = x.byPaper.get(p.id);
  if (!pr || (pr.done === 0 && pr.filling === 0)) return "not_started";
  return pr.done >= x.columns ? "complete" : "in_progress";
}

function matchesBy(p: Paper, x: Extraction, by: string): boolean {
  const people = x.byPaper.get(p.id)?.contributors ?? [];
  if (by === BY_HAND) return people.some((c) => c.by_hand > 0);
  if (by === BY_AI) return people.some((c) => c.by_ai > 0);
  return people.some((c) => c.email === by && c.by_hand + c.by_ai > 0);
}

export type Search = {
  mode: "simple" | "advanced";
  // simple mode
  text: string; // title, DOI or file name
  author: string;
  // advanced mode
  rules: Rule[];
  // filters for both modes
  yearFrom: string;
  yearTo: string;
  status: StatusFilter;
  folder: string | null; // null: every folder; "": papers outside any folder
  // extraction, in one literature table
  table: number | null; // null: the first table
  extraction: ExtractionFilter;
  by: string; // "": anyone; an email, BY_HAND or BY_AI
  sort: Sort;
};

export const EMPTY_RULE: Rule = { op: "and", field: "all", term: "" };

export const DEFAULT_SEARCH: Search = {
  mode: "simple",
  text: "",
  author: "",
  rules: [EMPTY_RULE],
  yearFrom: "",
  yearTo: "",
  status: "any",
  folder: null,
  table: null,
  extraction: "any",
  by: "",
  sort: "file",
};

/** Lower case without accents, so "Müller" matches "muller". */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** A DOI without its resolver prefix: "https://doi.org/10.1/x" and "doi:10.1/x" both give "10.1/x". */
function bareDoi(s: string): string {
  return fold(s.trim()).replace(
    /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/,
    "",
  );
}

function fieldText(p: Paper, field: Exclude<Field, "all">): string {
  switch (field) {
    case "title":
      return p.title ?? "";
    case "authors":
      return (p.authors_json ?? []).join(" ; ");
    case "doi":
      return p.doi ?? "";
    case "venue":
      return p.venue ?? "";
    case "year":
      return p.year != null ? String(p.year) : "";
    case "filename":
      return p.filename;
    case "folder":
      return p.folder ?? "";
    case "cite_key":
      return p.cite_key ?? "";
  }
}

const SEARCHABLE = (Object.keys(FIELDS) as Field[]).filter(
  (f): f is Exclude<Field, "all"> => f !== "all",
);

/** Words and "quoted phrases" of a search term, folded. */
export function tokens(term: string): string[] {
  const out: string[] = [];
  for (const m of fold(term).matchAll(/"([^"]*)"|(\S+)/g)) {
    const t = (m[1] ?? m[2]).trim();
    if (t) out.push(t);
  }
  return out;
}

/** True when every word or phrase of `term` appears in one of `fields` (each may sit in a different field). */
function matchesTerm(p: Paper, fields: Exclude<Field, "all">[], term: string) {
  const words = tokens(term);
  if (words.length === 0) return true;
  const haystacks = fields.map((f) => fold(fieldText(p, f)));
  const doi = fields.includes("doi") && p.doi ? bareDoi(p.doi) : null;
  return words.every((w) => {
    if (haystacks.some((h) => h.includes(w))) return true;
    // A pasted DOI link should still find the paper.
    return doi != null && doi.includes(bareDoi(w));
  });
}

function matchesRule(p: Paper, r: Rule): boolean {
  return matchesTerm(p, r.field === "all" ? SEARCHABLE : [r.field], r.term);
}

/**
 * Rules combined as in Scopus: AND binds tighter than OR, and "AND NOT" excludes. So
 * `A AND B OR C AND NOT D` means `(A AND B) OR (C AND NOT D)`. Empty rules are skipped,
 * and the first rule's operator is ignored unless it is AND NOT.
 */
export function matchesRules(p: Paper, rules: Rule[]): boolean {
  const used = rules.filter((r) => tokens(r.term).length > 0);
  if (used.length === 0) return true;
  const groups: Rule[][] = [];
  used.forEach((r, i) => {
    if (i === 0 || r.op === "or") groups.push([r]);
    else groups[groups.length - 1].push(r);
  });
  return groups.some((g) =>
    g.every((r) => (r.op === "not" ? !matchesRule(p, r) : matchesRule(p, r))),
  );
}

/** The rules written as a Scopus-style query, e.g. `TITLE("deep learning") AND AUTH(smith)`. */
export function queryString(rules: Rule[]): string {
  const used = rules.filter((r) => tokens(r.term).length > 0);
  return used
    .map((r, i) => {
      const clause = `${FIELDS[r.field].code}(${r.term.trim()})`;
      if (i === 0) return r.op === "not" ? `NOT ${clause}` : clause;
      return `${OPERATORS[r.op]} ${clause}`;
    })
    .join(" ");
}

function year(s: string): number | null {
  const n = Number(s.trim());
  return s.trim() && Number.isInteger(n) ? n : null;
}

function matchesStatus(p: Paper, status: StatusFilter): boolean {
  switch (status) {
    case "any":
      return true;
    case "ready":
      return p.status === "ready";
    case "processing":
      return p.status === "queued" || p.status === "parsing";
    case "attention":
      return p.status === "failed" || p.status === "needs_ocr";
    case "incomplete":
      return !p.title || !p.authors_json?.length || p.year == null;
  }
}

export function matches(p: Paper, s: Search, x: Extraction | null): boolean {
  const from = year(s.yearFrom);
  const to = year(s.yearTo);
  if ((from != null || to != null) && p.year == null) return false;
  if (from != null && p.year! < from) return false;
  if (to != null && p.year! > to) return false;
  if (!matchesStatus(p, s.status)) return false;
  if (s.folder != null && (p.folder ?? "") !== s.folder) return false;
  if (x && s.extraction !== "any" && extractionState(p, x) !== s.extraction)
    return false;
  if (x && s.by && !matchesBy(p, x, s.by)) return false;
  if (s.mode === "advanced") return matchesRules(p, s.rules);
  return (
    matchesTerm(p, ["title", "doi", "filename", "cite_key"], s.text) &&
    matchesTerm(p, ["authors"], s.author)
  );
}

const text = (a: string, b: string) =>
  a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });

/** Papers without the sort value (no year, no author) go last in either direction. */
function compare(a: Paper, b: Paper, sort: Sort, x: Extraction | null): number {
  const title = (p: Paper) => p.title ?? p.filename;
  switch (sort) {
    case "file":
      return text(a.filename, b.filename) || a.id - b.id;
    case "added":
      return b.id - a.id;
    case "title":
      return text(title(a), title(b)) || a.id - b.id;
    case "year_desc":
    case "year_asc": {
      if (a.year == null || b.year == null)
        return Number(a.year == null) - Number(b.year == null) || a.id - b.id;
      const d = sort === "year_desc" ? b.year - a.year : a.year - b.year;
      return d || text(title(a), title(b));
    }
    case "extracted": {
      const at = (p: Paper) => x?.byPaper.get(p.id)?.last_edit_at ?? "";
      const [ta, tb] = [at(a), at(b)];
      if (!ta || !tb) return Number(!ta) - Number(!tb) || a.id - b.id;
      return tb.localeCompare(ta) || a.id - b.id;
    }
    case "author": {
      const first = (p: Paper) => p.authors_json?.[0] ?? "";
      const [fa, fb] = [first(a), first(b)];
      if (!fa || !fb) return Number(!fa) - Number(!fb) || a.id - b.id;
      return text(fa, fb) || text(title(a), title(b));
    }
  }
}

/** Whether the list is shown in folder sections: only in the folder and file name order. */
export const byFolder = (s: Search) => s.sort === "file";

/**
 * The papers that match, sorted. In the folder order, folders stay together (papers outside
 * any folder first, then folders A–Z) so each page can show its folder headings.
 */
export function search(
  papers: Paper[],
  s: Search,
  x: Extraction | null = null,
): Paper[] {
  const folder = (a: Paper, b: Paper) =>
    byFolder(s)
      ? Number(a.folder != null) - Number(b.folder != null) ||
        text(a.folder ?? "", b.folder ?? "")
      : 0;
  return papers
    .filter((p) => matches(p, s, x))
    .sort((a, b) => folder(a, b) || compare(a, b, s.sort, x));
}

/** True when any search term or filter narrows the list (sort and mode do not count). */
export function isActive(s: Search): boolean {
  const query =
    s.mode === "advanced"
      ? s.rules.some((r) => tokens(r.term).length > 0)
      : tokens(s.text).length > 0 || tokens(s.author).length > 0;
  return (
    query ||
    year(s.yearFrom) != null ||
    year(s.yearTo) != null ||
    s.status !== "any" ||
    s.folder != null ||
    s.extraction !== "any" ||
    s.by !== ""
  );
}

// ---- URL state: the search survives a refresh and the Back button from a paper ----

const FIELD_KEYS = Object.keys(FIELDS) as Field[];
const OP_KEYS = Object.keys(OPERATORS) as Operator[];

export function toParams(
  s: Search,
  page: number,
  size: number,
): URLSearchParams {
  const q = new URLSearchParams();
  if (s.mode === "advanced") {
    q.set("mode", "advanced");
    for (const r of s.rules)
      if (r.term.trim()) q.append("rule", `${r.op}:${r.field}:${r.term}`);
  } else {
    if (s.text.trim()) q.set("q", s.text);
    if (s.author.trim()) q.set("author", s.author);
  }
  if (year(s.yearFrom) != null) q.set("from", s.yearFrom.trim());
  if (year(s.yearTo) != null) q.set("to", s.yearTo.trim());
  if (s.status !== "any") q.set("status", s.status);
  if (s.folder != null) q.set("folder", s.folder);
  if (s.table != null) q.set("table", String(s.table));
  if (s.extraction !== "any") q.set("extraction", s.extraction);
  if (s.by) q.set("by", s.by);
  if (s.sort !== DEFAULT_SEARCH.sort) q.set("sort", s.sort);
  if (page > 0) q.set("page", String(page + 1));
  if (size !== DEFAULT_PAGE_SIZE) q.set("size", String(size));
  return q;
}

export const PAGE_SIZES = [10, 20, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 20;

export function fromParams(q: URLSearchParams): {
  search: Search;
  page: number;
  size: number;
} {
  const pick = <T extends string>(
    v: string | null,
    keys: readonly T[],
    d: T,
  ) => (v != null && (keys as readonly string[]).includes(v) ? (v as T) : d);
  const rules: Rule[] = q.getAll("rule").flatMap((raw) => {
    const [op, field, ...rest] = raw.split(":");
    const term = rest.join(":");
    if (
      !OP_KEYS.includes(op as Operator) ||
      !FIELD_KEYS.includes(field as Field)
    )
      return [];
    return [{ op: op as Operator, field: field as Field, term }];
  });
  const size = Number(q.get("size"));
  return {
    search: {
      mode: q.get("mode") === "advanced" ? "advanced" : "simple",
      text: q.get("q") ?? "",
      author: q.get("author") ?? "",
      rules: rules.length > 0 ? rules : [EMPTY_RULE],
      yearFrom: q.get("from") ?? "",
      yearTo: q.get("to") ?? "",
      status: pick(
        q.get("status"),
        Object.keys(STATUSES) as StatusFilter[],
        "any",
      ),
      folder: q.get("folder"),
      table: Number(q.get("table")) || null,
      extraction: pick(
        q.get("extraction"),
        Object.keys(EXTRACTION) as ExtractionFilter[],
        "any",
      ),
      by: q.get("by") ?? "",
      sort: pick(q.get("sort"), Object.keys(SORTS) as Sort[], "file"),
    },
    page: Math.max(0, (Number(q.get("page")) || 1) - 1),
    // 0: all papers on one page
    size:
      [0, ...PAGE_SIZES].includes(size) && q.has("size")
        ? size
        : DEFAULT_PAGE_SIZE,
  };
}
