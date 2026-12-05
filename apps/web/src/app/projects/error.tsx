"use client"; // Error boundaries must be Client Components

import { ErrorBoundaryPanel } from "@/components/shell/error-boundary-panel";

export default function ErrorPage(props: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return <ErrorBoundaryPanel {...props} />;
}
