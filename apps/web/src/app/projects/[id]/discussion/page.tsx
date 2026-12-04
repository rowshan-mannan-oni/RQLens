import { ArrowLeft } from "lucide-react";
import Link from "next/link";

import { CommentAuthor } from "@/components/sharing/comment-author";
import { CommentThread } from "@/components/sharing/comment-thread";
import { apiFetch } from "@/lib/api";
import type { Project, ProjectComment } from "@/lib/types";

const TARGET_LABEL = {
  rq: "a research question",
  cell: "a literature table",
  insight: "an insight",
  paper: "a paper",
  project: "the project",
};

/** Where an item's comments live, for the "elsewhere in the project" list. */
function commentHref(projectId: number, c: ProjectComment): string {
  return c.target_type === "rq"
    ? `/projects/${projectId}/rqs#rq-${c.target_id}`
    : c.target_type === "insight"
      ? `/projects/${projectId}/insights`
      : `/projects/${projectId}/literature`;
}

export default async function DiscussionPage(
  props: PageProps<"/projects/[id]/discussion">,
) {
  const { id } = await props.params;
  // The layout already checked that the user can open the project.
  const [project, comments] = await Promise.all([
    apiFetch<Project>(`/projects/${id}`),
    apiFetch<ProjectComment[]>(`/projects/${id}/comments`),
  ]);
  const projectComments = comments.filter((c) => c.target_type === "project");
  const elsewhere = comments.filter(
    (c) => c.target_type !== "project" && !c.resolved,
  );

  return (
    <div className="flex flex-col gap-6">
      <Link
        href={`/projects/${project.id}`}
        className="text-muted hover:text-fg flex w-fit items-center gap-1.5 text-sm"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
        Overview
      </Link>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="flex min-w-0 flex-col gap-4">
          <div>
            <h2 className="section-title">Discussion</h2>
            <p className="lead">
              Messages to everyone on the project. Resolve a message once
              it&apos;s dealt with; resolved ones stay available below.
            </p>
          </div>
          <div className="card p-4">
            <CommentThread
              projectId={project.id}
              targetType="project"
              targetId={null}
              comments={projectComments}
              canModerate={project.role !== "viewer"}
              placeholder="Write to everyone on the project"
            />
          </div>
        </section>

        <aside className="flex flex-col gap-3">
          <p className="eyebrow">Open comments elsewhere</p>
          {elsewhere.length === 0 ? (
            <p className="text-subtle text-sm">
              No open comments on research questions, insights or the
              literature.
            </p>
          ) : (
            <ul className="card divide-line divide-y text-sm">
              {elsewhere.map((c) => (
                <li key={c.id}>
                  <Link
                    href={commentHref(project.id, c)}
                    className="hover:bg-surface-2 block px-4 py-3 transition-colors first:rounded-t-xl last:rounded-b-xl"
                  >
                    <CommentAuthor comment={c} />
                    <span className="text-subtle">
                      {" "}
                      on {TARGET_LABEL[c.target_type]}
                    </span>
                    <span className="text-muted mt-0.5 line-clamp-2 block wrap-anywhere">
                      {c.body}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
