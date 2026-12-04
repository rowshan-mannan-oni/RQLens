import { Download } from "lucide-react";

const FORMATS = [
  {
    format: "md",
    label: "Markdown",
    hint: "Text with citations and references",
  },
  { format: "pdf", label: "PDF", hint: "Ready to print or send" },
  {
    format: "bib",
    label: "BibTeX",
    hint: "The cited papers, for a reference manager",
  },
] as const;

/**
 * Download a paper chat, or one answer of it (`messageId`), with its references. A plain
 * <details> menu, so it works without JavaScript and in server components.
 */
export function ChatExport({
  projectId,
  chatId,
  messageId,
  label = "Export",
  small = false,
}: {
  projectId: number;
  chatId: number;
  messageId?: number;
  label?: string;
  small?: boolean;
}) {
  const base = `/api/projects/${projectId}/paper-chats/${chatId}/export`;
  return (
    <details className="group relative">
      <summary
        className={`btn btn-ghost list-none [&::-webkit-details-marker]:hidden ${small ? "btn-sm h-7 px-2 text-xs" : "btn-sm"}`}
        title={
          messageId
            ? "Download this answer with its references"
            : "Download the whole chat with its references"
        }
      >
        <Download className="h-3.5 w-3.5" aria-hidden />
        {label}
      </summary>
      <ul className="border-line bg-surface shadow-pop absolute right-0 z-30 mt-1 w-60 rounded-xl border p-1 text-sm">
        {FORMATS.map(({ format, label: name, hint }) => {
          const query = new URLSearchParams({ format });
          if (messageId) query.set("message_id", String(messageId));
          return (
            <li key={format}>
              <a
                href={`${base}?${query}`}
                download
                className="hover:bg-surface-3 flex flex-col rounded-lg px-3 py-2"
              >
                <span className="font-medium">{name}</span>
                <span className="text-subtle text-xs">{hint}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
