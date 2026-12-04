import { notFound, redirect } from "next/navigation";

import { auth } from "@/auth";
import { isEmpty } from "@/components/literature/cell-value";
import { ApiError, apiFetch } from "@/lib/api";
import type { ReviewTable } from "@/lib/types";

/** "Extract with PDF" on a table: open the first paper that still has an empty field, so
 * extraction picks up where it stopped (the first paper when all are filled). */
export default async function ExtractStartPage(
  props: PageProps<"/projects/[id]/literature/[tableId]/papers">,
) {
  const session = await auth();
  if (!session?.user) redirect("/");
  const { id, tableId } = await props.params;
  let table: ReviewTable;
  try {
    table = await apiFetch<ReviewTable>(
      `/projects/${id}/review-tables/${tableId}`,
    );
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 422))
      notFound();
    throw e;
  }
  const base = `/projects/${id}/literature/${table.id}`;
  const ready = table.papers.filter((p) => p.status === "ready");
  if (ready.length === 0) redirect(base);
  const cells = new Map(
    table.cells.map((c) => [`${c.paper_id}:${c.column_key}`, c]),
  );
  const next =
    ready.find((p) =>
      table.columns.some((col) => isEmpty(cells.get(`${p.id}:${col.key}`))),
    ) ?? ready[0];
  redirect(`${base}/papers/${next.id}`);
}
