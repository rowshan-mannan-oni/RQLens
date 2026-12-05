import { ArrowRight, BadgeCheck, SquarePen, Table2 } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { auth } from "@/auth";
import { AutoRefresh } from "@/components/auto-refresh";
import { AskPapersPanel } from "@/components/literature/ask-papers-panel";
import { NewTableDialog } from "@/components/literature/new-table-dialog";
import { PaperList } from "@/components/literature/paper-list";
import { PaperIntake } from "@/components/literature/paper-intake";
import { PaperUpload } from "@/components/literature/paper-upload";
import { ReferenceImport } from "@/components/literature/reference-import";
import { ApiError, apiFetch } from "@/lib/api";
import type {
  Chat,
  Paper,
  Project,
  ReferenceEntry,
  ReviewTableSummary,
  ReviewTemplate,
  TableProgress,
} from "@/lib/types";
import { createTable } from "./actions";
import { askPapers } from "../ask/papers/actions";

export default async function LiteraturePage(
  props: PageProps<"/projects/[id]/literature">,
) {
  const session = await auth();
  if (!session?.user) redirect("/");
  const { id } = await props.params;

  let papers: Paper[];
  let tables: ReviewTableSummary[];
  let templates: ReviewTemplate[];
  let references: ReferenceEntry[];
  let progress: TableProgress[];
  let project: Project;
  let chats: Chat[];
  try {
    [papers, tables, templates, references, progress, project, chats] =
      await Promise.all([
        apiFetch<Paper[]>(`/projects/${id}/papers`),
        apiFetch<ReviewTableSummary[]>(`/projects/${id}/review-tables`),
        apiFetch<ReviewTemplate[]>(`/templates`),
        apiFetch<ReferenceEntry[]>(`/projects/${id}/papers/references`),
        apiFetch<TableProgress[]>(`/projects/${id}/review-tables/progress`),
        apiFetch<Project>(`/projects/${id}`),
        apiFetch<Chat[]>(`/projects/${id}/paper-chats`),
      ]);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 422))
      notFound();
    throw e;
  }
  const projectId = Number(id);
  const reading =
    papers.some((p) => p.status === "queued" || p.status === "parsing") ||
    progress.some((t) => t.papers.some((p) => p.filling > 0));
  const ready = papers.filter((p) => p.status === "ready").length;
  const templateName = new Map(templates.map((t) => [t.key, t.name]));
  const readyIds = new Set(
    papers.filter((p) => p.status === "ready").map((p) => p.id),
  );
  // Ready papers whose every field has a value or is marked not found, per table.
  const extracted = new Map(
    progress.map((t) => [
      t.table_id,
      t.columns > 0
        ? t.papers.filter(
            (p) => readyIds.has(p.paper_id) && p.done >= t.columns,
          ).length
        : 0,
    ]),
  );

  // With no papers yet, uploading is the first thing to do; afterwards asking and the
  // tables come first and the paper list below them.
  const paperSection = (
    <section className="flex flex-col gap-3">
      <PaperIntake
        summary={
          papers.length > 0 && (
            <span className="text-muted text-xs">
              {ready} of {papers.length} ready
            </span>
          )
        }
        waiting={references.filter((r) => r.paper_id == null).length}
        startOpen={papers.length === 0}
        upload={<PaperUpload projectId={projectId} />}
        references={
          <ReferenceImport projectId={projectId} entries={references} />
        }
      />
      {papers.length > 0 && (
        <PaperList
          projectId={projectId}
          papers={papers}
          tables={tables}
          progress={progress}
          me={session.user.email?.toLowerCase() ?? null}
        />
      )}
      <p className="text-subtle flex items-start gap-1.5 text-xs">
        <BadgeCheck
          className="mt-px h-3.5 w-3.5 shrink-0 text-emerald-600"
          aria-hidden
        />
        Title, authors and year come from the PDF itself. You can correct them,
        and your edits in the table are never overwritten.
      </p>
    </section>
  );

  return (
    <div className="flex flex-col gap-8">
      <AutoRefresh active={reading} ms={2500} />
      <div>
        <h2 className="text-xl font-semibold tracking-tight">
          Literature review
        </h2>
        <p className="text-muted mt-1 max-w-3xl text-sm">
          Upload papers, ask them questions, and extract them into review
          tables, by hand or with the AI. Every AI value cites its sentences.
        </p>
      </div>

      {papers.length === 0 && paperSection}

      <AskPapersPanel
        projectId={projectId}
        ready={ready}
        total={papers.length}
        chats={chats}
        canAsk={project.role !== "viewer"}
        action={askPapers.bind(null, projectId)}
      />

      <section className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="section-title">Review tables</h3>
          <Link
            href={`/projects/${projectId}/literature/templates`}
            className="link text-xs"
          >
            Templates
          </Link>
        </div>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {tables.map((t) => (
            <li
              key={t.id}
              className="card group hover:border-brand/50 relative flex flex-col gap-3 p-4 transition"
            >
              <Link
                href={`/projects/${projectId}/literature/${t.id}`}
                // The whole card opens the table; the button below sits above this link.
                className="flex items-center gap-3 after:absolute after:inset-0"
              >
                <span className="bg-brand-soft text-brand-fg grid h-9 w-9 shrink-0 place-items-center rounded-lg">
                  <Table2 className="h-4 w-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{t.name}</span>
                  <span className="text-muted block truncate text-xs">
                    {templateName.get(t.template_key) ?? "Custom template"}
                  </span>
                </span>
                <ArrowRight
                  className="text-subtle group-hover:text-brand h-4 w-4 transition group-hover:translate-x-0.5"
                  aria-hidden
                />
              </Link>
              <TableProgressBar done={extracted.get(t.id) ?? 0} ready={ready} />
              {ready > 0 && (
                <Link
                  href={`/projects/${projectId}/literature/${t.id}/papers`}
                  className="btn btn-secondary btn-sm relative z-10 self-start"
                  title="Read each paper beside its form; opens the first paper with empty fields"
                >
                  <SquarePen className="h-3.5 w-3.5" aria-hidden />
                  Extract with PDF
                </Link>
              )}
            </li>
          ))}
          <li data-edit>
            <NewTableDialog
              projectId={projectId}
              templates={templates}
              action={createTable.bind(null, projectId)}
              hint={
                papers.length === 0
                  ? "You can create a table now; papers you upload later are added to it automatically."
                  : undefined
              }
            />
          </li>
        </ul>
      </section>

      {papers.length > 0 && paperSection}
    </div>
  );
}

/** How many ready papers have every field of the table filled or marked not found. */
function TableProgressBar({ done, ready }: { done: number; ready: number }) {
  if (ready === 0) return <p className="text-subtle text-xs">No papers yet</p>;
  const share = Math.min(1, done / ready);
  return (
    <div className="flex flex-col gap-1.5">
      <div
        className="bg-surface-3 h-1.5 overflow-hidden rounded-full"
        role="progressbar"
        aria-label="Papers extracted"
        aria-valuemin={0}
        aria-valuemax={ready}
        aria-valuenow={done}
      >
        <div
          className={`h-full rounded-full ${share >= 1 ? "bg-emerald-500" : "bg-brand"}`}
          style={{ width: `${share * 100}%` }}
        />
      </div>
      <p className="text-muted text-xs">
        {done} of {ready} paper{ready === 1 ? "" : "s"} extracted
      </p>
    </div>
  );
}
