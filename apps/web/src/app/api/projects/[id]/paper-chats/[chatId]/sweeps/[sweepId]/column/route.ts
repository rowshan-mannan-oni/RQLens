import type { NextRequest } from "next/server";

import { isId, proxyPost } from "@/lib/proxy";

/** Add the answers to a review table as a column. */
export async function POST(
  req: NextRequest,
  ctx: RouteContext<"/api/projects/[id]/paper-chats/[chatId]/sweeps/[sweepId]/column">,
) {
  const { id, chatId, sweepId } = await ctx.params;
  if (!isId(id) || !isId(chatId) || !isId(sweepId))
    return Response.json({ detail: "Not found" }, { status: 404 });
  return proxyPost(
    req,
    `/projects/${id}/paper-chats/${chatId}/sweeps/${sweepId}/column`,
  );
}
