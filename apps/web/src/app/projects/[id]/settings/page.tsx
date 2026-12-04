import { Compass, Sparkles, TriangleAlert } from "lucide-react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { AiSettingsForm } from "@/components/settings/ai-settings-form";
import { BriefForm } from "@/components/settings/brief-form";
import { apiFetch } from "@/lib/api";
import type { LlmSettings, Project } from "@/lib/types";
import { deleteProject } from "../actions";

export default async function ProjectSettingsPage({
  params,
}: PageProps<"/projects/[id]/settings">) {
  const { id } = await params;
  const [project, settings] = await Promise.all([
    apiFetch<Project>(`/projects/${id}`),
    apiFetch<LlmSettings>(`/projects/${id}/llm`),
  ]);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <section id="research-context" className="card flex flex-col gap-5 p-5">
        <div>
          <div className="flex items-center gap-2">
            <Compass className="text-brand h-4 w-4" aria-hidden />
            <h2 className="text-base font-semibold">Research context</h2>
          </div>
          <p className="text-muted mt-1 text-sm">
            What your study is about. The AI reads every research question and
            chat message in this light, so terms like “accuracy” or “effect”
            mean what they mean in your study.
          </p>
        </div>
        <BriefForm
          projectId={project.id}
          initial={project.brief}
          editable={project.role !== "viewer"}
        />
      </section>

      <section className="card flex flex-col gap-5 p-5">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="text-brand h-4 w-4" aria-hidden />
            <h2 className="text-base font-semibold">AI model</h2>
          </div>
          <p className="text-muted mt-1 text-sm">
            Chat, research question checks, insights, column descriptions and
            literature extraction use this model. Without project settings, the
            server&apos;s default from its environment is used.
          </p>
        </div>
        <AiSettingsForm projectId={Number(id)} initial={settings} />
      </section>

      {project.role === "owner" && (
        <section className="card flex flex-col gap-4 border-red-300 p-5 dark:border-red-900">
          <div>
            <div className="flex items-center gap-2">
              <TriangleAlert className="h-4 w-4 text-red-600" aria-hidden />
              <h2 className="text-base font-semibold">Danger zone</h2>
            </div>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold">Delete this project</h3>
              <p className="text-muted mt-0.5 text-sm">
                Removes every dataset, upload, profile, research question, chat,
                query log and AI call log in this project. This cannot be
                undone.
              </p>
            </div>
            <ConfirmDialog
              triggerLabel="Delete project"
              triggerClassName="btn btn-sm btn-danger shrink-0 self-start sm:self-center"
              title="Delete this project?"
              confirmLabel="Delete project"
              typeToConfirm={project.title}
              action={deleteProject.bind(null, project.id)}
            >
              <p className="font-medium break-words">{project.title}</p>
              <p className="mt-2">
                This permanently removes all datasets, uploaded files, profiles,
                descriptions, chats, query logs and AI call logs in this
                project.
              </p>
              <p className="mt-2 font-medium">This cannot be undone.</p>
            </ConfirmDialog>
          </div>
        </section>
      )}
    </div>
  );
}
