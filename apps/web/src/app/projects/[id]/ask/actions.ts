"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/auth";
import { apiFetch } from "@/lib/api";

export type ChatKind = "data" | "papers";

const API_PATH: Record<ChatKind, string> = {
  data: "chats",
  papers: "paper-chats",
};

/** Share a chat with everyone in the project, or make it private again. */
export async function setChatShared(
  projectId: number,
  kind: ChatKind,
  chatId: number,
  shared: boolean,
) {
  const session = await auth();
  if (!session?.user) throw new Error("Unauthorized");
  await apiFetch(`/projects/${projectId}/${API_PATH[kind]}/${chatId}`, {
    method: "PATCH",
    body: JSON.stringify({ shared }),
  });
  revalidatePath(`/projects/${projectId}/ask`, "layout");
}
