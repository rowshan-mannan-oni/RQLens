import type { NextRequest } from "next/server";

import { isId, proxyPost } from "@/lib/proxy";

/** What asking each paper would do, before it runs. */
export async function POST(
  req: NextRequest,
  ctx: RouteContext<"/api/projects/[id]/paper-chats/[chatId]/sweeps/estimate">,
) {
  const { id, chatId } = await ctx.params;
  if (!isId(id) || !isId(chatId))
    return Response.json({ detail: "Not found" }, { status: 404 });
  return proxyPost(
    req,
    `/projects/${id}/paper-chats/${chatId}/sweeps/estimate`,
  );
}
