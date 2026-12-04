"use client";

import {
  BookOpenText,
  ChartNoAxesColumn,
  Database,
  Lightbulb,
  Settings,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

type Tab = {
  href: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  match: RegExp;
};

export function ProjectTabs({ projectId }: { projectId: number }) {
  const pathname = usePathname();
  const base = `/projects/${projectId}`;
  // Named after what each holds, in the order a project usually goes.
  const tabs: Tab[] = [
    {
      href: base,
      label: "Data",
      hint: "Your datasets, how they join, and the dataset report",
      icon: Database,
      match: new RegExp(`^${base}(/datasets/.*|/compare.*|/discussion.*)?$`),
    },
    {
      href: `${base}/literature`,
      label: "Papers",
      hint: "Your papers and the review tables built from them",
      icon: BookOpenText,
      match: new RegExp(`^${base}/literature`),
    },
    {
      href: `${base}/rqs`,
      label: "Research questions",
      hint: "Your questions, mapped to the data that can answer them",
      icon: ChartNoAxesColumn,
      match: new RegExp(`^${base}/rqs`),
    },
    {
      href: `${base}/insights`,
      label: "Insights",
      hint: "Findings from your data, checked against your questions",
      icon: Lightbulb,
      match: new RegExp(`^${base}/insights`),
    },
    {
      href: `${base}/ask`,
      label: "Ask AI",
      hint: "Ask about your data or your papers; all your chats",
      icon: Sparkles,
      match: new RegExp(`^${base}/ask`),
    },
    {
      href: `${base}/settings`,
      label: "Settings",
      hint: "Research context, the AI model, and deleting the project",
      icon: Settings,
      match: new RegExp(`^${base}/settings`),
    },
  ];
  return (
    <nav
      aria-label="Project sections"
      className="-mb-px flex [scrollbar-width:none] gap-1 overflow-x-auto"
    >
      {tabs.map(({ href, label, hint, icon: Icon, match }) => {
        const active = match.test(pathname);
        return (
          <Link
            key={href}
            href={href}
            title={hint}
            aria-current={active ? "page" : undefined}
            className="group text-muted hover:text-fg aria-[current=page]:border-brand aria-[current=page]:text-fg flex shrink-0 items-center gap-2 border-b-2 border-transparent px-3 py-2.5 text-sm font-medium transition-colors"
          >
            <Icon
              className="text-subtle group-hover:text-muted group-aria-[current=page]:text-brand h-4 w-4"
              aria-hidden
            />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
