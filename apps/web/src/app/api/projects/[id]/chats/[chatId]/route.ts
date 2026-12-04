import type { NextRequest } from "next/server";

import { isId } from "@/lib/proxy";
import { proxyGet } from "@/lib/proxy-get";

/** One chat with its messages. Used by the chat panel. */
export async function GET(
  _req: NextRequest,
  ctx: RouteContext<"/api/projects/[id]/chats/[chatId]">,
) {
  const { id, chatId } = await ctx.params;
  if (!isId(id) || !isId(chatId))
    return Response.json({ detail: "Not found" }, { status: 404 });
  return proxyGet(`/projects/${id}/chats/${chatId}`, "application/json");
}
