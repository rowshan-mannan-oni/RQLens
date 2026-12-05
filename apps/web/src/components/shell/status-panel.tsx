import { FileQuestion, TriangleAlert, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

/** A centred message for a missing page or a failure, with a way back. */
export function StatusPanel({
  kind,
  title,
  children,
  actions,
}: {
  kind: "not-found" | "error";
  title: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  const Icon: LucideIcon = kind === "error" ? TriangleAlert : FileQuestion;
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center gap-4 px-4 py-20 text-center">
      <span
        className={`grid h-12 w-12 place-items-center rounded-xl ${
          kind === "error"
            ? "bg-red-50 text-red-600 dark:bg-red-950/40 dark:text-red-400"
            : "bg-brand-soft text-brand-fg"
        }`}
      >
        <Icon className="h-6 w-6" aria-hidden />
      </span>
      <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
      <div className="text-muted text-sm leading-relaxed">{children}</div>
      <div className="flex flex-wrap justify-center gap-2">
        {actions}
        <Link href="/projects" className="btn btn-secondary">
          Back to projects
        </Link>
      </div>
    </main>
  );
}

/** What a page shows when it cannot be found: wrong link, deleted, or not shared with you. */
export function NotFoundPanel() {
  return (
    <StatusPanel kind="not-found" title="This page could not be found">
      <p>
        The link may be wrong, the item may have been deleted, or it belongs to
        a project that has not been shared with you. If someone sent you the
        link, ask them to share the project with the email address you signed in
        with.
      </p>
    </StatusPanel>
  );
}
