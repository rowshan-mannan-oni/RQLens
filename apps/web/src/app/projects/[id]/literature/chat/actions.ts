"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { auth } from "@/auth";
import type { ActionState } from "@/components/confirm-dialog";
import { ApiError, apiFetch } from "@/lib/api";
import type { Chat } from "@/lib/types";

async function requireUser() {
  const session = await auth();
  if (!session?.user) throw new Error("Unauthorized");
}

const base = (projectId: number) => `/projects/${projectId}/literature/chat`;

/** Only a comma-separated list of ids goes into the address. */
function papersSuffix(papers: string | null): string {
  return papers && /^\d+(,\d+)*$/.test(papers) ? `?papers=${papers}` : "";
}

/** Start a paper chat, keeping the chosen papers (`papers=1,2,3`) for its first question. */
export async function createPaperChat(
  projectId: number,
  papers: string | null,
) {
  await requireUser();
  const chat = await apiFetch<Chat>(`/projects/${projectId}/paper-chats`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  redirect(`${base(projectId)}/${chat.id}${papersSuffix(papers)}`);
}

/** Start a paper chat that asks `question` as soon as it opens (from the literature page). */
export async function askPapers(projectId: number, formData: FormData) {
  await requireUser();
  const question = String(formData.get("question") ?? "").trim();
  if (!question) redirect(base(projectId));
  const chat = await apiFetch<Chat>(`/projects/${projectId}/paper-chats`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  redirect(
    `${base(projectId)}/${chat.id}?q=${encodeURIComponent(question.slice(0, 2000))}`,
  );
}

export async function deletePaperChat(
  projectId: number,
  chatId: number,
  _state: ActionState,
  _formData: FormData,
): Promise<ActionState> {
  await requireUser();
  try {
    await apiFetch(`/projects/${projectId}/paper-chats/${chatId}`, {
      method: "DELETE",
    });
  } catch (e) {
    if (e instanceof ApiError)
      return { error: `Could not delete (${e.status}).` };
    throw e;
  }
  revalidatePath(base(projectId));
  redirect(base(projectId));
}
