import { Compass, Sparkles } from "lucide-react";

import { AiSettingsForm } from "@/components/settings/ai-settings-form";
import { BriefForm } from "@/components/settings/brief-form";
import { apiFetch } from "@/lib/api";
import type { LlmSettings, Project } from "@/lib/types";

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
    </div>
  );
}
