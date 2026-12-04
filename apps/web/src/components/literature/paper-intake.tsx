"use client";

import { BookMarked, ChevronDown, UploadCloud } from "lucide-react";
import { useState, type ReactNode } from "react";

type Panel = "upload" | "references" | null;

/**
 * The Papers heading with its two ways to bring papers in: upload PDFs, or import a reference
 * library. Each opens a panel below; both stay mounted while closed, so an upload in progress
 * keeps going and its list is still there when the panel opens again.
 */
export function PaperIntake({
  summary,
  waiting,
  startOpen,
  upload,
  references,
}: {
  summary: ReactNode;
  waiting: number; // imported references still waiting for their PDF
  startOpen: boolean; // open the upload panel at first (no papers yet)
  upload: ReactNode;
  references: ReactNode;
}) {
  const [open, setOpen] = useState<Panel>(startOpen ? "upload" : null);
  const toggle = (p: Exclude<Panel, null>) =>
    setOpen((now) => (now === p ? null : p));
  const button = (
    p: Exclude<Panel, null>,
    icon: ReactNode,
    label: string,
    extra?: ReactNode,
  ) => (
    <button
      type="button"
      aria-expanded={open === p}
      aria-controls={`paper-intake-${p}`}
      onClick={() => toggle(p)}
      className={`btn btn-sm ${open === p ? "btn-secondary border-brand/50" : p === "upload" ? "btn-primary" : "btn-secondary"}`}
    >
      {icon}
      {label}
      {extra}
      <ChevronDown
        className={`h-3.5 w-3.5 transition ${open === p ? "rotate-180" : ""}`}
        aria-hidden
      />
    </button>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-2">
          <h3 className="section-title">Papers</h3>
          {summary}
        </div>
        <div data-edit className="flex flex-wrap items-center gap-2">
          {button(
            "references",
            <BookMarked className="h-3.5 w-3.5" aria-hidden />,
            "Import references",
            waiting > 0 && (
              <span
                className="badge badge-warning px-1.5 py-0 text-[10px]"
                title={`${waiting} imported entr${waiting === 1 ? "y is" : "ies are"} waiting for a PDF`}
              >
                {waiting}
              </span>
            ),
          )}
          {button(
            "upload",
            <UploadCloud className="h-3.5 w-3.5" aria-hidden />,
            "Upload papers",
          )}
        </div>
      </div>
      <div id="paper-intake-upload" hidden={open !== "upload"}>
        {upload}
      </div>
      <div id="paper-intake-references" hidden={open !== "references"}>
        {references}
      </div>
    </div>
  );
}
