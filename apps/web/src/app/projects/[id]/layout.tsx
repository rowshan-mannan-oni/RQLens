import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { auth } from "@/auth";
import { ChatBubble } from "@/components/chat/chat-bubble";
import { ShareDialog } from "@/components/sharing/share-dialog";
import { CurrentSection, ProjectNav } from "@/components/shell/project-nav";
import { ApiError, apiFetch } from "@/lib/api";
import type { Project } from "@/lib/types";

export default async function ProjectLayout({
  children,
  params,
}: LayoutProps<"/projects/[id]">) {
  const { id } = await params;
  let project: Project;
  const session = await auth();
  try {
    project = await apiFetch<Project>(`/projects/${id}`);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 422))
      notFound();
    throw e;
  }
  return (
    <div
      data-project-body
      className="flex flex-1 [--rail:3rem] sm:[--rail:3.5rem]"
    >
      <ProjectNav projectId={project.id} title={project.title} />
      <div data-project-column className="flex min-w-0 flex-1 flex-col">
        <div className="border-line bg-surface border-b">
          <div className="mx-auto w-full max-w-6xl px-4 py-5 sm:px-6">
            <nav
              aria-label="Breadcrumb"
              className="text-subtle flex items-center gap-1 text-xs"
            >
              <Link href="/projects" className="hover:text-fg">
                Projects
              </Link>
              <ChevronRight className="h-3 w-3" aria-hidden />
              <Link
                href={`/projects/${project.id}`}
                className="text-muted hover:text-fg truncate"
              >
                {project.title}
              </Link>
              <CurrentSection projectId={project.id} />
            </nav>
            <div className="mt-1.5 flex items-center gap-3">
              <h1 className="min-w-0 flex-1 truncate text-2xl font-semibold tracking-tight">
                {project.title}
              </h1>
              <ShareDialog
                projectId={project.id}
                role={project.role}
                myEmail={session?.user?.email?.toLowerCase() ?? null}
              />
            </div>
            {project.role !== "owner" && (
              <p className="text-muted mt-1 text-xs">
                Shared by {project.owner ?? "its owner"} ·{" "}
                {project.role === "viewer"
                  ? "you can view and comment"
                  : "you can edit; AI use counts against the owner's limit"}
              </p>
            )}
            {project.topic && (
              <p className="text-muted mt-1 line-clamp-2 max-w-3xl text-sm">
                {project.topic}
              </p>
            )}
          </div>
        </div>
        <div
          data-role={project.role}
          data-project-main
          className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6"
        >
          {/* The bubble wraps the page so its "Ask about this" buttons can open the chat. */}
          <ChatBubble projectId={project.id}>{children}</ChatBubble>
        </div>
      </div>
    </div>
  );
}
