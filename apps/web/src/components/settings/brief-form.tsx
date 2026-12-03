"use client";

import { Plus, X } from "lucide-react";
import { useState, useTransition } from "react";

import { saveBrief } from "@/app/projects/[id]/settings/actions";
import type { DataRole, ResearchBrief, StudyType } from "@/lib/types";

const STUDY_TYPES: { value: StudyType; label: string; hint: string }[] = [
  {
    value: "data_analysis",
    label: "Data analysis",
    hint: "Describe or explain what the data records.",
  },
  {
    value: "experiment",
    label: "Controlled experiment",
    hint: "You set the conditions that are compared.",
  },
  {
    value: "method_evaluation",
    label: "Method evaluation",
    hint: "You compare methods or models that run on the data.",
  },
  { value: "mixed", label: "Both", hint: "Analysis and method evaluation." },
];

const DATA_ROLES: { value: DataRole; label: string }[] = [
  { value: "analysed", label: "Analysed directly" },
  {
    value: "benchmark",
    label: "Input to my method (training and test data)",
  },
  { value: "both", label: "Both" },
];

const EMPTY: ResearchBrief = {
  aim: "",
  study_type: null,
  data_role: null,
  unit_of_analysis: "",
  definitions: [],
};

/** The research brief: what the study is about, so the AI reads each question in that light. */
export function BriefForm({
  projectId,
  initial,
  editable,
}: {
  projectId: number;
  initial: ResearchBrief | null;
  editable: boolean;
}) {
  const [brief, setBrief] = useState<ResearchBrief>(initial ?? EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();

  function update(patch: Partial<ResearchBrief>) {
    setBrief((b) => ({ ...b, ...patch }));
    setSaved(false);
    setError(null);
  }

  function setDefinition(
    i: number,
    patch: { term?: string; meaning?: string },
  ) {
    update({
      definitions: brief.definitions.map((d, j) =>
        j === i ? { ...d, ...patch } : d,
      ),
    });
  }

  function submit() {
    // Rows with an empty term or meaning are dropped rather than refused.
    const cleaned: ResearchBrief = {
      ...brief,
      aim: brief.aim.trim(),
      unit_of_analysis: brief.unit_of_analysis.trim(),
      definitions: brief.definitions
        .map((d) => ({ term: d.term.trim(), meaning: d.meaning.trim() }))
        .filter((d) => d.term && d.meaning),
    };
    start(async () => {
      const r = await saveBrief(projectId, cleaned);
      if (r.error) setError(r.error);
      else {
        setBrief(r.brief ?? EMPTY);
        setSaved(true);
      }
    });
  }

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <fieldset disabled={!editable || pending} className="flex flex-col gap-5">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="brief-aim" className="label">
            Aim of the study
          </label>
          <textarea
            id="brief-aim"
            rows={4}
            maxLength={3000}
            className="input text-sm"
            value={brief.aim}
            placeholder="For example: We study whether federated learning across software projects improves story-point estimation, compared with training one model per project."
            onChange={(e) => update({ aim: e.target.value })}
          />
          <p className="text-muted text-xs">
            A few sentences, like an abstract: what you want to find out and
            how.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="brief-type" className="label">
              Type of study
            </label>
            <select
              id="brief-type"
              className="input text-sm"
              value={brief.study_type ?? ""}
              onChange={(e) =>
                update({
                  study_type: (e.target.value || null) as StudyType | null,
                })
              }
            >
              <option value="">Not set</option>
              {STUDY_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
            <p className="text-muted text-xs">
              {STUDY_TYPES.find((t) => t.value === brief.study_type)?.hint ??
                "Helps the AI tell analysis questions from experiments."}
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="brief-role" className="label">
              How the data is used
            </label>
            <select
              id="brief-role"
              className="input text-sm"
              value={brief.data_role ?? ""}
              onChange={(e) =>
                update({
                  data_role: (e.target.value || null) as DataRole | null,
                })
              }
            >
              <option value="">Not set</option>
              {DATA_ROLES.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
            <p className="text-muted text-xs">
              With training and test data, outcomes such as accuracy come from
              running your method, not from a column.
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="brief-unit" className="label">
            Unit of analysis{" "}
            <span className="text-subtle font-normal">(optional)</span>
          </label>
          <input
            id="brief-unit"
            maxLength={300}
            className="input text-sm"
            value={brief.unit_of_analysis}
            placeholder="For example: an issue, within a project"
            onChange={(e) => update({ unit_of_analysis: e.target.value })}
          />
        </div>

        <div className="flex flex-col gap-2">
          <span className="label">
            Definitions{" "}
            <span className="text-subtle font-normal">(optional)</span>
          </span>
          <p className="text-muted -mt-1 text-xs">
            What your key terms mean in this study, for example “accuracy” =
            “mean absolute error of the predicted story points”.
          </p>
          {brief.definitions.map((d, i) => (
            <div key={i} className="flex flex-wrap items-start gap-2">
              <input
                aria-label={`Term ${i + 1}`}
                maxLength={120}
                className="input w-40 text-sm"
                value={d.term}
                placeholder="Term"
                onChange={(e) => setDefinition(i, { term: e.target.value })}
              />
              <input
                aria-label={`Meaning of term ${i + 1}`}
                maxLength={600}
                className="input min-w-0 flex-1 text-sm"
                value={d.meaning}
                placeholder="What it means here"
                onChange={(e) => setDefinition(i, { meaning: e.target.value })}
              />
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                aria-label={`Remove term ${i + 1}`}
                onClick={() =>
                  update({
                    definitions: brief.definitions.filter((_, j) => j !== i),
                  })
                }
              >
                <X className="h-3.5 w-3.5" aria-hidden />
              </button>
            </div>
          ))}
          {brief.definitions.length < 12 && (
            <button
              type="button"
              className="btn btn-secondary btn-sm w-fit"
              onClick={() =>
                update({
                  definitions: [
                    ...brief.definitions,
                    { term: "", meaning: "" },
                  ],
                })
              }
            >
              <Plus className="h-3.5 w-3.5" aria-hidden />
              Add a definition
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button className="btn btn-primary">
            {pending ? "Saving…" : "Save research context"}
          </button>
          {saved && !pending && (
            <span className="text-sm text-green-700 dark:text-green-400">
              Saved. Use “Map again” on a research question to apply it.
            </span>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-400">
              {error}
            </p>
          )}
        </div>
      </fieldset>
      {!editable && (
        <p className="text-muted text-xs">
          You can view this project but not change its research context.
        </p>
      )}
    </form>
  );
}
