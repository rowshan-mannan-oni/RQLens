import type { NextRequest } from "next/server";

import { isId, proxyPost } from "@/lib/proxy";

/** Ask the papers a question; progress and the answer stream back as server-sent events. */
export async function POST(
  req: NextRequest,
  ctx: RouteContext<"/api/projects/[id]/paper-chats/[chatId]/messages">,
) {
  const { id, chatId } = await ctx.params;
  if (!isId(id) || !isId(chatId))
    return Response.json({ detail: "Not found" }, { status: 404 });
  return proxyPost(req, `/projects/${id}/paper-chats/${chatId}/messages`);
}
