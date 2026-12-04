import { MessagesSquare, Plus } from "lucide-react";
import { notFound, redirect } from "next/navigation";

import { auth } from "@/auth";
import { AskSwitch } from "@/components/ask/ask-switch";
import { ApiError, apiFetch } from "@/lib/api";
import { aboutFromParams, aboutToParams } from "@/lib/chat-about";
import { createChat, createChatAbout } from "./actions";
import type { Chat, Project } from "@/lib/types";

/** Opens the most recent chat, or offers to start the first one. */
export default async function ChatIndexPage(
  props: PageProps<"/projects/[id]/ask/data">,
) {
  const session = await auth();
  if (!session?.user) redirect("/");
  const { id } = await props.params;
  const about = aboutFromParams(await props.searchParams);

  let project: Project;
  let chats: Chat[];
  try {
    [project, chats] = await Promise.all([
      apiFetch<Project>(`/projects/${id}`),
      apiFetch<Chat[]>(`/projects/${id}/chats`),
    ]);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 422))
      notFound();
    throw e;
  }
  // "Ask about this" on a phone comes here with the item; keep it for the chat page.
  const query = about ? `?${aboutToParams(about)}` : "";
  if (chats.length > 0)
    redirect(`/projects/${id}/ask/data/${chats[0].id}${query}`);

  return (
    <div className="flex flex-col gap-6">
      <div className="mx-auto w-full max-w-xs">
        <AskSwitch projectId={project.id} current="data" />
      </div>
      <div className="card mx-auto flex max-w-xl flex-col items-center gap-3 px-6 py-12 text-center">
        <span className="bg-brand-soft text-brand-fg grid h-12 w-12 place-items-center rounded-2xl">
          <MessagesSquare className="h-6 w-6" aria-hidden />
        </span>
        <h2 className="text-xl font-semibold tracking-tight">Ask your data</h2>
        <p className="lead max-w-md">
          Ask questions about the datasets in this project. The assistant
          answers by running read-only queries and statistical tests, and shows
          each one.
        </p>
        {about && (
          <p className="bg-brand-soft text-brand-fg max-w-full truncate rounded-full px-3 py-0.5 text-xs">
            Your first question will be about{" "}
            <span className="font-medium">{about.label}</span>
          </p>
        )}
        <form
          action={
            about
              ? createChatAbout.bind(null, project.id, aboutToParams(about))
              : createChat.bind(null, project.id)
          }
          className="mt-2"
        >
          <button className="btn btn-primary">
            <Plus className="h-4 w-4" aria-hidden />
            Start a chat
          </button>
        </form>
      </div>
    </div>
  );
}
