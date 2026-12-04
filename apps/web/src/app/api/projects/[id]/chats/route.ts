import type { NextRequest } from "next/server";

import { isId, proxyPost } from "@/lib/proxy";
import { proxyGet } from "@/lib/proxy-get";

/** The project's chats, most recent first. Used by the chat panel. */
export async function GET(
  _req: NextRequest,
  ctx: RouteContext<"/api/projects/[id]/chats">,
) {
  const { id } = await ctx.params;
  if (!isId(id)) return Response.json({ detail: "Not found" }, { status: 404 });
  return proxyGet(`/projects/${id}/chats`, "application/json");
}

/** Start a chat without leaving the page (the chat page uses a Server Action that redirects). */
export async function POST(
  req: NextRequest,
  ctx: RouteContext<"/api/projects/[id]/chats">,
) {
  const { id } = await ctx.params;
  if (!isId(id)) return Response.json({ detail: "Not found" }, { status: 404 });
  return proxyPost(req, `/projects/${id}/chats`);
}
