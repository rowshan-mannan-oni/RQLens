"use client";

import { RotateCcw } from "lucide-react";

import { StatusPanel } from "@/components/shell/status-panel";

/**
 * The body of an error.tsx boundary. In production, Next.js hides server error messages and
 * passes a digest instead, which matches the server's log entry.
 */
export function ErrorBoundaryPanel({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <StatusPanel
      kind="error"
      title="Something went wrong"
      actions={
        <button className="btn btn-primary" onClick={() => retry()}>
          <RotateCcw className="h-4 w-4" aria-hidden />
          Try again
        </button>
      }
    >
      <p>
        This page could not be loaded. The server may be restarting or busy: try
        again in a moment. Your data is safe.
      </p>
      {error.digest && (
        <p className="text-subtle mt-2 text-xs">
          If it keeps happening, report this reference:{" "}
          <code>{error.digest}</code>
        </p>
      )}
    </StatusPanel>
  );
}
