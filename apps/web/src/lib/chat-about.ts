import type { ChatAbout } from "@/lib/types";

const KINDS: ChatAbout["kind"][] = ["dataset", "column", "insight", "rq"];

/** The URL parameters that carry the item. */
export const ABOUT_PARAMS = ["about", "about_label"] as const;

/**
 * The item a question is asked from, in the chat page's URL (used on phones, where "Ask
 * about this" opens the chat page): `about=column:12:creation_date&about_label=…`. Column
 * names are SQL identifiers ([a-z0-9_]), so they need no escaping beyond the URL's own.
 */
export function aboutToParams(about: ChatAbout): string {
  const ref = [about.kind, about.id, about.column].filter((x) => x != null);
  return new URLSearchParams({
    about: ref.join(":"),
    about_label: about.label,
  }).toString();
}

/** The item from the URL, or null when it is missing or malformed. */
export function aboutFromParams(
  params: Record<string, string | string[] | undefined>,
): ChatAbout | null {
  const ref = typeof params.about === "string" ? params.about : null;
  const label =
    typeof params.about_label === "string" ? params.about_label : null;
  if (!ref || !label) return null;
  const [kind, id, column] = ref.split(":");
  if (!KINDS.includes(kind as ChatAbout["kind"]) || !/^\d+$/.test(id ?? ""))
    return null;
  if (kind === "column" && !column) return null;
  return {
    kind: kind as ChatAbout["kind"],
    id: Number(id),
    column: column ?? null,
    label: label.slice(0, 200),
  };
}
