"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/auth";
import { ApiError, apiFetch } from "@/lib/api";
import type {
  LlmProviderId,
  LlmSettings,
  LlmTest,
  Project,
  ResearchBrief,
} from "@/lib/types";

// The API checks that the signed-in user may read or change the project (the AI model: its owner;
// the research brief: owner or editor).

export type LlmInput = {
  provider: LlmProviderId;
  base_url: string | null;
  model: string;
  embedding_model: string;
  /** null keeps the saved key (while the provider and URL stay the same). */
  api_key: string | null;
};

async function requireUser() {
  const session = await auth();
  if (!session?.user) throw new Error("Unauthorized");
}

function message(e: ApiError): string {
  try {
    const body = JSON.parse(e.message);
    if (typeof body.detail === "string") return body.detail;
    if (Array.isArray(body.detail) && body.detail[0]?.msg)
      return String(body.detail[0].msg);
  } catch {}
  return `Something went wrong (${e.status}).`;
}

export async function saveLlmSettings(
  projectId: number,
  input: LlmInput,
): Promise<{ error: string | null; settings?: LlmSettings }> {
  await requireUser();
  try {
    const settings = await apiFetch<LlmSettings>(`/projects/${projectId}/llm`, {
      method: "PUT",
      body: JSON.stringify(input),
    });
    revalidatePath(`/projects/${projectId}`, "layout");
    return { error: null, settings };
  } catch (e) {
    if (e instanceof ApiError) return { error: message(e) };
    throw e;
  }
}

export async function testLlmSettings(
  projectId: number,
  input: LlmInput,
): Promise<LlmTest> {
  await requireUser();
  try {
    return await apiFetch<LlmTest>(`/projects/${projectId}/llm/test`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  } catch (e) {
    if (e instanceof ApiError)
      return {
        ok: false,
        error: message(e),
        latency_ms: null,
        reply: null,
        models: [],
      };
    throw e;
  }
}

export async function resetLlmSettings(
  projectId: number,
): Promise<{ error: string | null }> {
  await requireUser();
  try {
    await apiFetch(`/projects/${projectId}/llm`, { method: "DELETE" });
  } catch (e) {
    if (e instanceof ApiError) return { error: message(e) };
    throw e;
  }
  revalidatePath(`/projects/${projectId}`, "layout");
  return { error: null };
}

export async function saveBrief(
  projectId: number,
  brief: ResearchBrief | null,
): Promise<{ error: string | null; brief?: ResearchBrief | null }> {
  await requireUser();
  try {
    const project = await apiFetch<Project>(`/projects/${projectId}`, {
      method: "PATCH",
      body: JSON.stringify({ brief }),
    });
    revalidatePath(`/projects/${projectId}`, "layout");
    return { error: null, brief: project.brief };
  } catch (e) {
    if (e instanceof ApiError) return { error: message(e) };
    throw e;
  }
}
