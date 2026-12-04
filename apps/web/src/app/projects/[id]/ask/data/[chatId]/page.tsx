import { MessageSquare, Plus, ShieldCheck, Trash2 } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { auth } from "@/auth";
import { AskSwitch } from "@/components/ask/ask-switch";
import { ChatListMark, ChatShare } from "@/components/ask/chat-share";
import { ChatView } from "@/components/chat/chat-view";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ApiError, apiFetch } from "@/lib/api";
import { aboutFromParams } from "@/lib/chat-about";
import { createChat, deleteChat } from "../actions";
import type { Chat, ChatDetail, Dataset, Paper, Project } from "@/lib/types";

export default async function ChatPage(
  props: PageProps<"/projects/[id]/ask/data/[chatId]">,
) {
  const session = await auth();
  if (!session?.user) redirect("/");
  const { id, chatId } = await props.params;
  const about = aboutFromParams(await props.searchParams);

  let project: Project;
  let chats: Chat[];
  let detail: ChatDetail;
  let datasets: Dataset[];
  let papers: Paper[];
  try {
    [project, chats, detail, datasets, papers] = await Promise.all([
      apiFetch<Project>(`/projects/${id}`),
      apiFetch<Chat[]>(`/projects/${id}/chats`),
      apiFetch<ChatDetail>(`/projects/${id}/chats/${chatId}`),
      apiFetch<Dataset[]>(`/projects/${id}/datasets`),
      apiFetch<Paper[]>(`/projects/${id}/papers`),
    ]);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 422))
      notFound();
    throw e;
  }
  const ready = datasets.filter((d) => d.status === "ready");
  const readPapers = papers.filter((p) => p.status === "ready").length;

  return (
    <div
      data-chat-page
      // grid-cols-1 is minmax(0, 1fr): on phones the column keeps the screen's width
      // instead of growing to fit its widest content.
      className="grid grid-cols-1 gap-6 md:min-h-0 md:flex-1 md:grid-cols-[15rem_minmax(0,1fr)]"
    >
      <aside className="flex flex-col gap-3 text-sm md:sticky md:top-20 md:self-start">
        <AskSwitch projectId={project.id} current="data" />
        <form action={createChat.bind(null, project.id)}>
          <button className="btn btn-secondary w-full justify-start">
            <Plus className="h-4 w-4" aria-hidden />
            New chat
          </button>
        </form>
        <nav aria-label="Data chats" className="flex flex-col gap-1">
          <p className="eyebrow px-2 pt-2 pb-1">Recent</p>
          <ul className="flex max-h-48 flex-col gap-0.5 overflow-y-auto md:max-h-[60vh]">
            {chats.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/projects/${project.id}/ask/data/${c.id}`}
                  aria-current={c.id === detail.chat.id ? "page" : undefined}
                  className="text-muted hover:bg-surface-3 hover:text-fg aria-[current=page]:bg-brand-soft aria-[current=page]:text-brand-fg flex items-center gap-2 truncate rounded-lg px-2 py-1.5 transition-colors aria-[current=page]:font-medium"
                >
                  <MessageSquare
                    className="h-3.5 w-3.5 shrink-0 opacity-70"
                    aria-hidden
                  />
                  <span className="truncate">{c.title}</span>
                  <ChatListMark chat={c} />
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </aside>

      <section className="card flex min-w-0 flex-col md:min-h-0">
        <header className="border-line flex items-start justify-between gap-4 border-b px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate font-semibold tracking-tight">
              {detail.chat.title}
            </h2>
            <p className="text-subtle mt-0.5 flex items-start gap-1.5 text-xs">
              <ShieldCheck className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>
                {ready.length === 0
                  ? "No datasets are ready yet. "
                  : `Tables: ${ready.map((d) => d.table_name).join(", ")}. `}
                The AI sees the schema, column statistics
                {project.share_samples ? ", masked example values" : ""} and up
                to 50 rows of each query result; personal-data columns are
                masked.
                {readPapers > 0 &&
                  " Under the question box you can also let it search and cite your papers."}
              </span>
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <ChatShare projectId={project.id} kind="data" chat={detail.chat} />
            {detail.chat.can_manage && (
              <ConfirmDialog
                triggerLabel={
                  <>
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    <span className="sr-only sm:not-sr-only">Delete</span>
                  </>
                }
                triggerClassName="btn btn-sm btn-ghost"
                title={`Delete the chat “${detail.chat.title}”?`}
                confirmLabel="Delete chat"
                action={deleteChat.bind(null, project.id, detail.chat.id)}
              >
                <p>
                  The questions and answers in this chat are removed
                  {detail.chat.shared ? ", for everyone in the project" : ""}.
                </p>
              </ConfirmDialog>
            )}
          </div>
        </header>
        <div className="flex min-h-0 flex-1 flex-col p-5">
          <ChatView
            key={detail.chat.id}
            projectId={project.id}
            chatId={detail.chat.id}
            initialMessages={detail.messages}
            initialAbout={about}
            aboutInUrl={about !== null}
          />
        </div>
      </section>
    </div>
  );
}
