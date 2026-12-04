import { notFound, redirect } from "next/navigation";

import { auth } from "@/auth";
import { AutoRefresh } from "@/components/auto-refresh";
import { ExtractionView } from "@/components/literature/extraction-view";
import { ApiError, apiFetch } from "@/lib/api";
import type { Project, ReviewTable } from "@/lib/types";

/** One paper of a literature table: the PDF beside the table's fields, to extract by hand. */
export default async function ExtractionPage(
  props: PageProps<"/projects/[id]/literature/[tableId]/papers/[paperId]">,
) {
  const session = await auth();
  if (!session?.user) redirect("/");
  const { id, tableId, paperId } = await props.params;
  let table: ReviewTable;
  let project: Project;
  try {
    [table, project] = await Promise.all([
      apiFetch<ReviewTable>(`/projects/${id}/review-tables/${tableId}`),
      apiFetch<Project>(`/projects/${id}`),
    ]);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 422))
      notFound();
    throw e;
  }
  const paper = table.papers.find((p) => p.id === Number(paperId));
  if (!paper || paper.status !== "ready") notFound();
  const filling = table.cells.some(
    (c) =>
      c.paper_id === paper.id &&
      (c.status === "queued" || c.status === "running"),
  );
  return (
    <>
      <AutoRefresh active={filling} ms={2500} />
      {/* Wider than the page column, like the table itself, so the PDF has room. */}
      <div
        style={{
          width: "min(100vw - 3rem, 110rem)",
          marginLeft: "calc((100% - min(100vw - 3rem, 110rem)) / 2)",
        }}
      >
        <ExtractionView
          projectId={Number(id)}
          table={table}
          paper={paper}
          canEdit={project.role !== "viewer"}
        />
      </div>
    </>
  );
}
