import type { CellValue, ReviewCell, TemplateColumn } from "@/lib/types";

/** A cell value as one line of text, for display, search and sorting. */
export function valueText(v: CellValue): string {
  if (v == null) return "";
  if (Array.isArray(v)) return v.join("; ");
  return String(v);
}

/** A cell value as the text of its input: lists one item per line. */
export function editText(column: TemplateColumn, value: CellValue): string {
  return column.kind === "list" && Array.isArray(value)
    ? value.join("\n")
    : valueText(value);
}

/** What the user typed, as the value to store; empty text clears the value. */
export function parseText(column: TemplateColumn, text: string): CellValue {
  const t = text.trim();
  if (!t) return null;
  if (column.kind === "list")
    return t
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
  if (column.kind === "number") {
    const n = Number(t.replace(/,/g, ""));
    return Number.isFinite(n) ? n : t;
  }
  return t;
}

/** No value yet and nothing on the way: never filled, or the AI failed. Matches the API's
 * `_is_empty`, so "Fill with AI" fills exactly these. */
export function isEmpty(cell: ReviewCell | undefined): boolean {
  return !cell || (cell.source !== "user" && cell.status === "failed");
}

/** A value typed in with an AI answer beside it that the user can go back to. */
export function hasAIAnswer(cell: ReviewCell | undefined): boolean {
  return (
    cell?.source === "user" &&
    !!cell.ai_json &&
    cell.ai_json.status !== "failed"
  );
}

/** Why asking the AI about a value typed in last failed (the API's `AI_FAILED` note), or null. */
export function aiFailure(cell: ReviewCell | undefined): string | null {
  const note = cell?.source === "user" ? cell.note : null;
  return note?.startsWith("The AI could not answer: ") ? note : null;
}
