"use client";

import { Plus, X } from "lucide-react";
import { useId, useRef } from "react";

import type { ActionState } from "@/components/confirm-dialog";
import type { ReviewTemplate } from "@/lib/types";
import { NewTableForm } from "./new-table-form";

/** "New table" as a dashed card in the tables grid; the form opens in a dialog. */
export function NewTableDialog({
  projectId,
  templates,
  action,
  hint,
}: {
  projectId: number;
  templates: ReviewTemplate[];
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  hint?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        className="border-line-strong text-muted hover:border-brand hover:text-brand-fg hover:bg-brand-soft/40 flex min-h-24 w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed p-4 text-sm font-medium transition"
      >
        <Plus className="h-4 w-4" aria-hidden />
        New table
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="border-line bg-surface text-fg shadow-pop m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border p-0 backdrop:bg-black/40"
      >
        <div className="flex flex-col gap-3 p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id={titleId} className="text-lg font-semibold tracking-tight">
                New table
              </h2>
              <p className="text-muted text-sm">
                One row per paper, one column per field of the template.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm -mt-1 -mr-2"
              aria-label="Close"
              onClick={() => dialog.current?.close()}
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
          <NewTableForm
            projectId={projectId}
            templates={templates}
            action={action}
          />
          {hint && <p className="text-subtle text-xs">{hint}</p>}
        </div>
      </dialog>
    </>
  );
}
