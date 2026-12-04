import {
  ArrowRight,
  BookOpen,
  Database,
  MessageSquare,
  Plus,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";

import { auth } from "@/auth";
import { ChatListMark } from "@/components/ask/chat-share";
import { ApiError, apiFetch } from "@/lib/api";
import { formatInt } from "@/lib/format";
import type { Chat, Dataset, Paper, Project } from "@/lib/types";
import { createChat } from "./data/actions";
import { createPaperChat } from "./papers/actions";

const RECENT = 12;

/** "Ask AI": the one place for chats, about the project's data or about its papers. */
export default async function AskPage(props: PageProps<"/projects/[id]/ask">) {
  const session = await auth();
  if (!session?.user) redirect("/");
  const { id } = await props.params;

  let project: Project;
  let dataChats: Chat[];
  let paperChats: Chat[];
  let datasets: Dataset[];
  let papers: Paper[];
  try {
    [project, dataChats, paperChats, datasets, papers] = await Promise.all([
      apiFetch<Project>(`/projects/${id}`),
      apiFetch<Chat[]>(`/projects/${id}/chats`),
      apiFetch<Chat[]>(`/projects/${id}/paper-chats`),
      apiFetch<Dataset[]>(`/projects/${id}/datasets`),
      apiFetch<Paper[]>(`/projects/${id}/papers`),
    ]);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 422))
      notFound();
    throw e;
  }
  const base = `/projects/${project.id}`;
  const readyData = datasets.filter((d) => d.status === "ready").length;
  const readyPapers = papers.filter((p) => p.status === "ready").length;
  const canAskPapers = project.role !== "viewer";
  const recent = [
    ...dataChats.map((c) => ({ ...c, kind: "data" as const })),
    ...paperChats.map((c) => ({ ...c, kind: "papers" as const })),
  ]
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, RECENT);

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">Ask AI</h2>
        <p className="lead mt-1">
          Choose what the AI should answer from. Each answer shows what it rests
          on, so you can check it. A new chat is private until you share it with
          the project.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Choice
          icon={Database}
          title="Ask your data"
          text="Counts, comparisons, tests and charts from your datasets. Every answer shows the SQL and statistics behind it."
          status={
            readyData === 0
              ? "No datasets are ready yet."
              : `${formatInt(readyData)} dataset${readyData === 1 ? "" : "s"} ready`
          }
          empty={
            readyData === 0 ? (
              <Link href={base} className="text-brand hover:underline">
                Add a dataset
              </Link>
            ) : null
          }
          latest={dataChats[0]}
          latestHref={dataChats[0] && `${base}/ask/data/${dataChats[0].id}`}
          start={createChat.bind(null, project.id)}
        />
        <Choice
          icon={BookOpen}
          title="Ask your papers"
          text="Answers that cite the sentences they rest on, checked against the paper. Or ask each paper in turn and get one answer per paper, as a table."
          status={
            readyPapers === 0
              ? "No papers are ready yet."
              : `${formatInt(readyPapers)} paper${readyPapers === 1 ? "" : "s"} ready`
          }
          empty={
            readyPapers === 0 ? (
              <Link
                href={`${base}/literature`}
                className="text-brand hover:underline"
              >
                Upload papers
              </Link>
            ) : null
          }
          latest={paperChats[0]}
          latestHref={paperChats[0] && `${base}/ask/papers/${paperChats[0].id}`}
          start={
            canAskPapers ? createPaperChat.bind(null, project.id, null) : null
          }
          viewerNote={
            canAskPapers
              ? null
              : "Ask the project's owner for editor access to start a chat."
          }
        />
      </div>

      {recent.length > 0 && (
        <section aria-labelledby="recent-chats" className="flex flex-col gap-2">
          <h3 id="recent-chats" className="eyebrow">
            Recent chats
          </h3>
          <ul className="card divide-line divide-y">
            {recent.map((c) => (
              <li key={`${c.kind}-${c.id}`}>
                <Link
                  href={`${base}/ask/${c.kind}/${c.id}`}
                  className="hover:bg-surface-2 flex items-center gap-3 px-4 py-2.5 text-sm transition-colors"
                >
                  <MessageSquare
                    className="text-subtle h-4 w-4 shrink-0"
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1 truncate">{c.title}</span>
                  {c.started_by && (
                    <span className="text-subtle hidden shrink-0 text-xs sm:inline">
                      by {c.started_by}
                    </span>
                  )}
                  <ChatListMark chat={c} />
                  <span className="bg-surface-3 text-muted shrink-0 rounded-full px-2 py-0.5 text-xs">
                    {c.kind === "data" ? "Data" : "Papers"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Choice({
  icon: Icon,
  title,
  text,
  status,
  empty,
  latest,
  latestHref,
  start,
  viewerNote = null,
}: {
  icon: LucideIcon;
  title: string;
  text: string;
  status: string;
  empty: ReactNode;
  latest: Chat | undefined;
  latestHref: string | undefined;
  start: (() => Promise<void>) | null;
  viewerNote?: string | null;
}) {
  return (
    <section className="card flex flex-col gap-3 p-5">
      <div className="flex items-center gap-3">
        <span className="bg-brand-soft text-brand-fg grid h-10 w-10 shrink-0 place-items-center rounded-xl">
          <Icon className="h-5 w-5" aria-hidden />
        </span>
        <h3 className="text-base font-semibold tracking-tight">{title}</h3>
      </div>
      <p className="text-muted text-sm">{text}</p>
      <p className="text-subtle text-xs">
        {status} {empty}
      </p>
      <div className="mt-auto flex flex-wrap items-center gap-2 pt-2">
        {start && (
          <form action={start}>
            <button className="btn btn-primary btn-sm">
              <Plus className="h-4 w-4" aria-hidden />
              New chat
            </button>
          </form>
        )}
        {latest && latestHref && (
          <Link
            href={latestHref}
            className="btn btn-secondary btn-sm max-w-full min-w-0"
          >
            <span className="truncate">Continue “{latest.title}”</span>
            <ArrowRight className="h-4 w-4 shrink-0" aria-hidden />
          </Link>
        )}
        {viewerNote && <p className="text-subtle text-xs">{viewerNote}</p>}
      </div>
    </section>
  );
}
