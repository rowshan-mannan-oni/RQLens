import { isId } from "@/lib/proxy";
import { proxyGet } from "@/lib/proxy-get";

/** A sweep and its answers so far (polled while it runs). */
export async function GET(
  _req: Request,
  ctx: RouteContext<"/api/projects/[id]/paper-chats/[chatId]/sweeps/[sweepId]">,
) {
  const { id, chatId, sweepId } = await ctx.params;
  if (!isId(id) || !isId(chatId) || !isId(sweepId))
    return Response.json({ detail: "Not found" }, { status: 404 });
  return proxyGet(
    `/projects/${id}/paper-chats/${chatId}/sweeps/${sweepId}`,
    "application/json",
  );
}
