import { BookOpen, Database } from "lucide-react";
import Link from "next/link";

/**
 * The two kinds of chat under "Ask AI": about the project's data, or about its papers.
 * Shown above each chat list so it is always clear which one is open.
 */
export function AskSwitch({
  projectId,
  current,
}: {
  projectId: number;
  current: "data" | "papers";
}) {
  const items = [
    { key: "data", href: "data", label: "Your data", icon: Database },
    { key: "papers", href: "papers", label: "Your papers", icon: BookOpen },
  ] as const;
  return (
    <nav
      aria-label="Ask about"
      className="bg-surface-2 border-line grid grid-cols-2 gap-1 rounded-xl border p-1"
    >
      {items.map(({ key, href, label, icon: Icon }) => (
        <Link
          key={key}
          href={`/projects/${projectId}/ask/${href}`}
          aria-current={current === key ? "page" : undefined}
          className="text-muted hover:text-fg aria-[current=page]:bg-surface-3 aria-[current=page]:text-fg flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors aria-[current=page]:shadow-sm"
        >
          <Icon className="h-3.5 w-3.5" aria-hidden />
          {label}
        </Link>
      ))}
    </nav>
  );
}
