import { Lock, Users } from "lucide-react";

import { setChatShared, type ChatKind } from "@/app/projects/[id]/ask/actions";
import type { Chat } from "@/lib/types";

/**
 * Who can see a chat. Its owner (or the project's) gets a switch between private and shared
 * with the project; anyone else sees who started it.
 */
export function ChatShare({
  projectId,
  kind,
  chat,
}: {
  projectId: number;
  kind: ChatKind;
  chat: Chat;
}) {
  if (!chat.can_manage)
    return (
      <span className="text-subtle inline-flex items-center gap-1.5 text-xs">
        <Users className="h-3.5 w-3.5" aria-hidden />
        Shared by {chat.started_by ?? "a project member"}
      </span>
    );
  return (
    <form
      action={setChatShared.bind(null, projectId, kind, chat.id, !chat.shared)}
    >
      <button
        className="btn btn-sm btn-ghost"
        title={
          chat.shared
            ? "Everyone in the project can see this chat. Click to make it private."
            : "Only you can see this chat. Click to share it with everyone in the project."
        }
      >
        {chat.shared ? (
          <>
            <Users className="h-3.5 w-3.5" aria-hidden />
            Shared with project
          </>
        ) : (
          <>
            <Lock className="h-3.5 w-3.5" aria-hidden />
            Private · Share
          </>
        )}
      </button>
    </form>
  );
}

/** A small mark for chat lists: shared chats, and who started someone else's. */
export function ChatListMark({ chat }: { chat: Chat }) {
  if (!chat.shared) return null;
  return (
    <Users
      className="h-3 w-3 shrink-0 opacity-60"
      aria-label={
        chat.started_by
          ? `Shared by ${chat.started_by}`
          : "Shared with the project"
      }
    >
      <title>
        {chat.started_by
          ? `Shared by ${chat.started_by}`
          : "Shared with the project"}
      </title>
    </Users>
  );
}
