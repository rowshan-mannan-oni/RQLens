"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { auth } from "@/auth";
import type { ActionState } from "@/components/confirm-dialog";
import { ApiError, apiFetch } from "@/lib/api";
import { aboutFromParams, aboutToParams } from "@/lib/chat-about";
import type { Chat } from "@/lib/types";

async function requireUser() {
  const session = await auth();
  if (!session?.user) throw new Error("Unauthorized");
}

async function newChat(projectId: number): Promise<Chat> {
  await requireUser();
  return apiFetch<Chat>(`/projects/${projectId}/chats`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export async function createChat(projectId: number) {
  const chat = await newChat(projectId);
  redirect(`/projects/${projectId}/ask/data/${chat.id}`);
}

/** Start the first chat from "Ask about this" on a phone, keeping the item for it. */
export async function createChatAbout(projectId: number, query: string) {
  const chat = await newChat(projectId);
  // Parsed again rather than trusted: only a well-formed item goes into the address.
  const about = aboutFromParams(Object.fromEntries(new URLSearchParams(query)));
  const suffix = about ? `?${aboutToParams(about)}` : "";
  redirect(`/projects/${projectId}/ask/data/${chat.id}${suffix}`);
}

export async function deleteChat(
  projectId: number,
  chatId: number,
  _state: ActionState,
  _formData: FormData,
): Promise<ActionState> {
  await requireUser();
  try {
    await apiFetch(`/projects/${projectId}/chats/${chatId}`, {
      method: "DELETE",
    });
  } catch (e) {
    if (e instanceof ApiError)
      return { error: `Could not delete (${e.status}).` };
    throw e;
  }
  revalidatePath(`/projects/${projectId}/ask/data`);
  redirect(`/projects/${projectId}/ask/data`);
}
