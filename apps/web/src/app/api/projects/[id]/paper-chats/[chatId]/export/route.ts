import type { NextRequest } from "next/server";

import { isId } from "@/lib/proxy";
import { proxyGet } from "@/lib/proxy-get";

const FORMATS = new Set(["md", "pdf", "bib"]);

/** Download a paper chat, or one answer (`message_id`), with its references. */
export async function GET(
  req: NextRequest,
  ctx: RouteContext<"/api/projects/[id]/paper-chats/[chatId]/export">,
) {
  const { id, chatId } = await ctx.params;
  if (!isId(id) || !isId(chatId))
    return Response.json({ detail: "Not found" }, { status: 404 });
  const params = req.nextUrl.searchParams;
  const requested = params.get("format") ?? "md";
  const query = new URLSearchParams({
    format: FORMATS.has(requested) ? requested : "md",
  });
  const message = params.get("message_id");
  if (message && isId(message)) query.set("message_id", message);
  return proxyGet(
    `/projects/${id}/paper-chats/${chatId}/export?${query}`,
    "application/octet-stream",
  );
}
