"use client";

import { MessageSquarePlus } from "lucide-react";
import { createContext, useContext } from "react";

import type { ChatAbout } from "@/lib/types";

/** Opens the chat with an item attached to the next question. Set by ChatBubble. */
export const AskAboutContext = createContext<
  ((about: ChatAbout) => void) | null
>(null);

/**
 * "Ask about this" for a dataset, column, insight or research question. Renders nothing
 * outside a project (no chat there) and is hidden from viewers, who cannot ask.
 */
export function AskAboutButton({
  about,
  className = "btn btn-sm btn-ghost",
}: {
  about: ChatAbout;
  className?: string;
}) {
  const askAbout = useContext(AskAboutContext);
  if (!askAbout) return null;
  return (
    <button
      type="button"
      data-edit
      onClick={(e) => {
        e.stopPropagation(); // e.g. a table row that toggles on click
        askAbout(about);
      }}
      className={`${className} shrink-0`}
      title={`Ask about ${about.label}`}
    >
      <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden />
      Ask about this
    </button>
  );
}
