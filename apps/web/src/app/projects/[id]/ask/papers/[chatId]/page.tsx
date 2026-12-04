import { BookOpen, MessageSquare, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { auth } from "@/auth";
import { AskSwitch } from "@/components/ask/ask-switch";
import { ChatExport } from "@/components/ask/chat-export";
import { ChatListMark, ChatShare } from "@/components/ask/chat-share";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PaperChat } from "@/components/literature/paper-chat";
import { ApiError, apiFetch } from "@/lib/api";
import type {
  Chat,
  Paper,
  PaperChatDetail,
  Project,
  ReviewTableSummary,
} from "@/lib/types";
import { createPaperChat, deletePaperChat } from "../actions";

const MAX_QUESTION = 2000;

export default async function PaperChatPage(
  props: PageProps<"/projects/[id]/ask/papers/[chatId]">,
) {
  const session = await auth();
  if (!session?.user) redirect("/");
  const { id, chatId } = await props.params;
  const { papers: papersParam, q } = await props.searchParams;
  const question =
    typeof q === "string" && q.trim() ? q.trim().slice(0, MAX_QUESTION) : null;
  const chosen =
    typeof papersParam === "string" && /^\d+(,\d+)*$/.test(papersParam)
      ? papersParam
      : null;

  let project: Project;
  let chats: Chat[];
  let detail: PaperChatDetail;
  let papers: Paper[];
  let tables: ReviewTableSummary[];
  try {
    [project, chats, detail, papers, tables] = await Promise.all([
      apiFetch<Project>(`/projects/${id}`),
      apiFetch<Chat[]>(`/projects/${id}/paper-chats`),
      apiFetch<PaperChatDetail>(`/projects/${id}/paper-chats/${chatId}`),
      apiFetch<Paper[]>(`/projects/${id}/papers`),
      apiFetch<ReviewTableSummary[]>(`/projects/${id}/review-tables`),
    ]);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 422))
      notFound();
    throw e;
  }
  const ready = papers.filter((p) => p.status === "ready").length;
  const canAsk = project.role !== "viewer";

  return (
    <div className="grid grid-cols-1 gap-6 md:min-h-0 md:flex-1 md:grid-cols-[15rem_minmax(0,1fr)]">
      <aside className="flex flex-col gap-3 text-sm md:sticky md:top-20 md:self-start">
        <AskSwitch projectId={project.id} current="papers" />
        {canAsk && (
          <form action={createPaperChat.bind(null, project.id, chosen)}>
            <button className="btn btn-secondary w-full justify-start">
              <Plus className="h-4 w-4" aria-hidden />
              New chat
            </button>
          </form>
        )}
        <nav aria-label="Paper chats" className="flex flex-col gap-1">
          <p className="eyebrow px-2 pt-2 pb-1">Recent</p>
          <ul className="flex max-h-48 flex-col gap-0.5 overflow-y-auto md:max-h-[60vh]">
            {chats.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/projects/${project.id}/ask/papers/${c.id}`}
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
              <BookOpen className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>
                {ready === 0
                  ? "No papers are ready yet. Upload papers on the Papers tab."
                  : `Answers come only from sentences of your ${ready} paper${ready === 1 ? "" : "s"} that a search finds for each question; each citation is checked against the paper.`}
              </span>
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {detail.messages.some((m) => m.role === "assistant") && (
              <ChatExport projectId={project.id} chatId={detail.chat.id} />
            )}
            <ChatShare
              projectId={project.id}
              kind="papers"
              chat={detail.chat}
            />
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
                action={deletePaperChat.bind(null, project.id, detail.chat.id)}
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
          <PaperChat
            key={`${detail.chat.id}:${chosen ?? ""}`}
            projectId={project.id}
            chatId={detail.chat.id}
            initialMessages={detail.messages}
            papers={papers}
            initialScope={chosen ? chosen.split(",").map(Number) : null}
            initialQuestion={question}
            canAsk={canAsk}
            tables={tables.map((t) => ({ id: t.id, name: t.name }))}
          />
        </div>
      </section>
    </div>
  );
}
