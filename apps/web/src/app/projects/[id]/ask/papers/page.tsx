import { BookOpen, Plus } from "lucide-react";
import { notFound, redirect } from "next/navigation";

import { auth } from "@/auth";
import { AskSwitch } from "@/components/ask/ask-switch";
import { ApiError, apiFetch } from "@/lib/api";
import type { Chat, Project } from "@/lib/types";
import { createPaperChat } from "./actions";

/** Opens the most recent paper chat (keeping the chosen papers), or offers the first one. */
export default async function PaperChatIndexPage(
  props: PageProps<"/projects/[id]/ask/papers">,
) {
  const session = await auth();
  if (!session?.user) redirect("/");
  const { id } = await props.params;
  const { papers } = await props.searchParams;
  const chosen =
    typeof papers === "string" && /^\d+(,\d+)*$/.test(papers) ? papers : null;

  let project: Project;
  let chats: Chat[];
  try {
    [project, chats] = await Promise.all([
      apiFetch<Project>(`/projects/${id}`),
      apiFetch<Chat[]>(`/projects/${id}/paper-chats`),
    ]);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 422))
      notFound();
    throw e;
  }
  if (chats.length > 0)
    redirect(
      `/projects/${id}/ask/papers/${chats[0].id}${chosen ? `?papers=${chosen}` : ""}`,
    );

  return (
    <div className="flex flex-col gap-6">
      <div className="mx-auto w-full max-w-xs">
        <AskSwitch projectId={project.id} current="papers" />
      </div>
      <div className="card mx-auto flex max-w-xl flex-col items-center gap-3 px-6 py-12 text-center">
        <span className="bg-brand-soft text-brand-fg grid h-12 w-12 place-items-center rounded-2xl">
          <BookOpen className="h-6 w-6" aria-hidden />
        </span>
        <h2 className="text-xl font-semibold tracking-tight">
          Ask your papers
        </h2>
        <p className="lead max-w-md">
          Ask questions across your papers. Every statement in an answer cites
          the sentences it rests on, checked against the paper; click a citation
          to open the PDF at that line.
        </p>
        {project.role === "viewer" ? (
          <p className="text-subtle text-sm">
            Ask the project&rsquo;s owner for editor access to start a chat.
          </p>
        ) : (
          <form
            action={createPaperChat.bind(null, project.id, chosen)}
            className="mt-2"
          >
            <button className="btn btn-primary">
              <Plus className="h-4 w-4" aria-hidden />
              Start a chat
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
