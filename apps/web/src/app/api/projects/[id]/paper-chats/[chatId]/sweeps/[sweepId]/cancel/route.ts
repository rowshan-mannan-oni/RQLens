import type { NextRequest } from "next/server";

import { isId, proxyPost } from "@/lib/proxy";

/** Stop asking: papers not yet read are skipped. */
export async function POST(
  req: NextRequest,
  ctx: RouteContext<"/api/projects/[id]/paper-chats/[chatId]/sweeps/[sweepId]/cancel">,
) {
  const { id, chatId, sweepId } = await ctx.params;
  if (!isId(id) || !isId(chatId) || !isId(sweepId))
    return Response.json({ detail: "Not found" }, { status: 404 });
  return proxyPost(
    req,
    `/projects/${id}/paper-chats/${chatId}/sweeps/${sweepId}/cancel`,
  );
}
