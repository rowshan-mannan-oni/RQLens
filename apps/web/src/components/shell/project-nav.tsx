"use client";

import {
  BookOpenText,
  ChartNoAxesColumn,
  ChevronRight,
  Database,
  FolderOpen,
  Lightbulb,
  Menu,
  MessagesSquare,
  Settings,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type Section = {
  href: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  match: RegExp;
};

/** The project's sections, named after what each holds, in the order a project usually goes. */
function sections(base: string): Section[] {
  return [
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
      icon: MessagesSquare,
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
}

/**
 * The project's sections: a strip of icons down the left edge, on every screen size, and a
 * menu with names and descriptions that opens over the page (which is dimmed and blurred)
 * from the button at the top of the strip. Escape, a click outside or choosing a section
 * closes the menu.
 */
export function ProjectNav({
  projectId,
  title,
}: {
  projectId: number;
  title: string;
}) {
  const pathname = usePathname();
  const items = sections(`/projects/${projectId}`);
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const closer = useRef<HTMLButtonElement>(null);

  // A new page closes the menu.
  const [shownFor, setShownFor] = useState(pathname);
  if (shownFor !== pathname) {
    setShownFor(pathname);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    closer.current?.focus();
    const button = opener.current;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      button?.focus();
    };
  }, [open]);

  return (
    <>
      <nav
        aria-label="Project sections"
        className="border-line bg-surface sticky top-14 flex h-[calc(100dvh-3.5rem)] w-(--rail) shrink-0 flex-col items-center gap-1 self-start border-r py-3"
      >
        <button
          ref={opener}
          type="button"
          onClick={() => setOpen(true)}
          aria-expanded={open}
          aria-controls="project-menu"
          title="Project menu"
          className="text-muted hover:bg-surface-3 hover:text-fg grid h-10 w-10 place-items-center rounded-lg transition-colors"
        >
          <Menu className="h-5 w-5" aria-hidden />
          <span className="sr-only">Open the project menu</span>
        </button>
        <span className="bg-line my-1 h-px w-6" aria-hidden />
        {items.map(({ href, label, icon: Icon, match }) => {
          const active = match.test(pathname);
          return (
            <Link
              key={href}
              href={href}
              title={label}
              aria-current={active ? "page" : undefined}
              className="text-muted hover:bg-surface-3 hover:text-fg aria-[current=page]:bg-brand-soft aria-[current=page]:text-brand-fg grid h-10 w-10 place-items-center rounded-lg transition-colors"
            >
              <Icon className="h-5 w-5" aria-hidden />
              <span className="sr-only">{label}</span>
            </Link>
          );
        })}
      </nav>

      {open && (
        <div className="fixed inset-0 z-50">
          <button
            type="button"
            tabIndex={-1}
            aria-hidden
            onClick={() => setOpen(false)}
            className="fade-in absolute inset-0 h-full w-full cursor-default bg-black/40 backdrop-blur-sm"
          />
          <nav
            id="project-menu"
            aria-label="Project menu"
            className="border-line bg-surface shadow-pop drawer-in absolute inset-y-0 left-0 flex w-[min(20rem,calc(100vw-3rem))] flex-col border-r"
          >
            <div className="flex h-14 items-center gap-2 px-3">
              <button
                ref={closer}
                type="button"
                onClick={() => setOpen(false)}
                title="Close"
                className="text-muted hover:bg-surface-3 hover:text-fg grid h-10 w-10 place-items-center rounded-lg transition-colors"
              >
                <X className="h-5 w-5" aria-hidden />
                <span className="sr-only">Close the project menu</span>
              </button>
              <span className="text-subtle text-xs font-medium">Project</span>
            </div>
            <div className="border-line border-b px-5 pb-4">
              <p className="line-clamp-2 font-semibold">{title}</p>
              <Link
                href="/projects"
                className="link mt-1 inline-flex items-center gap-1.5 text-xs"
              >
                <FolderOpen className="h-3.5 w-3.5" aria-hidden />
                All projects
              </Link>
            </div>
            <ul className="flex flex-col gap-0.5 overflow-y-auto p-3">
              {items.map(({ href, label, hint, icon: Icon, match }) => {
                const active = match.test(pathname);
                return (
                  <li key={href}>
                    <Link
                      href={href}
                      onClick={() => setOpen(false)}
                      aria-current={active ? "page" : undefined}
                      className="group hover:bg-surface-3 aria-[current=page]:bg-brand-soft flex gap-3 rounded-lg px-3 py-2.5 transition-colors"
                    >
                      <Icon
                        className="text-subtle group-aria-[current=page]:text-brand-fg mt-0.5 h-5 w-5 shrink-0"
                        aria-hidden
                      />
                      <span className="min-w-0">
                        <span className="group-aria-[current=page]:text-brand-fg block text-sm font-medium">
                          {label}
                        </span>
                        <span className="text-muted block text-xs leading-snug">
                          {hint}
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
        </div>
      )}
    </>
  );
}

/** The current section's name, for the breadcrumb: the strip shows only icons. */
export function CurrentSection({ projectId }: { projectId: number }) {
  const pathname = usePathname();
  const section = sections(`/projects/${projectId}`).find((s) =>
    s.match.test(pathname),
  );
  if (!section) return null;
  return (
    <>
      <ChevronRight className="h-3 w-3 shrink-0" aria-hidden />
      <Link href={section.href} className="hover:text-fg shrink-0">
        {section.label}
      </Link>
    </>
  );
}
