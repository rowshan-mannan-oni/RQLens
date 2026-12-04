import type { ProjectComment } from "@/lib/types";

/** A comment's author; your own comments carry a "You" badge, since two members can share a name. */
export function CommentAuthor({ comment }: { comment: ProjectComment }) {
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <span className="font-medium">{comment.author}</span>
      {comment.mine && (
        <span className="badge badge-brand px-1.5 py-0 text-[0.65rem]">
          You
        </span>
      )}
    </span>
  );
}
