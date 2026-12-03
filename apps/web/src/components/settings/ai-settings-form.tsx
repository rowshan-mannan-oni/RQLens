"use client";

import { CheckCircle2, ExternalLink, KeyRound, XCircle } from "lucide-react";
import { useState, useTransition } from "react";

import {
  type LlmInput,
  resetLlmSettings,
  saveLlmSettings,
  testLlmSettings,
} from "@/app/projects/[id]/settings/actions";
import type { LlmProviderId, LlmSettings, LlmTest } from "@/lib/types";

type Fields = {
  provider: LlmProviderId;
  baseUrl: string;
  model: string;
  embeddingModel: string;
  apiKey: string;
};

function fieldsFor(settings: LlmSettings, provider: LlmProviderId): Fields {
  if (settings.source === "project" && settings.provider === provider)
    return {
      provider,
      baseUrl: settings.base_url ?? "",
      model: settings.model,
      embeddingModel: settings.embedding_model,
      apiKey: "",
    };
  const p = settings.providers.find((x) => x.id === provider)!;
  return {
    provider,
    baseUrl: p.base_url,
    model: p.model,
    embeddingModel: p.embedding_model,
    apiKey: "",
  };
}

export function AiSettingsForm({
  projectId,
  initial,
}: {
  projectId: number;
  initial: LlmSettings;
}) {
  const [settings, setSettings] = useState(initial);
  const [fields, setFields] = useState<Fields>(() =>
    fieldsFor(initial, initial.provider ?? "gemini"),
  );
  const [test, setTest] = useState<LlmTest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();
  const [action, setAction] = useState<"test" | "save" | "reset" | null>(null);

  const provider = settings.providers.find((p) => p.id === fields.provider)!;
  // The saved key applies only while the provider and URL are unchanged.
  const keyKept =
    settings.source === "project" &&
    settings.has_key &&
    settings.provider === fields.provider &&
    (provider.fixed_url || settings.base_url === fields.baseUrl.trim());
  const editable = settings.can_edit;

  function update(patch: Partial<Fields>) {
    setFields((f) => ({ ...f, ...patch }));
    setSaved(false);
    setError(null);
  }

  function input(): LlmInput {
    return {
      provider: fields.provider,
      base_url: provider.fixed_url ? null : fields.baseUrl.trim(),
      model: fields.model.trim(),
      embedding_model: fields.embeddingModel.trim(),
      api_key: fields.apiKey.trim() ? fields.apiKey.trim() : null,
    };
  }

  function run(kind: "test" | "save" | "reset") {
    setAction(kind);
    setError(null);
    startTransition(async () => {
      if (kind === "test") {
        setTest(await testLlmSettings(projectId, input()));
      } else if (kind === "save") {
        const r = await saveLlmSettings(projectId, input());
        if (r.error) setError(r.error);
        else if (r.settings) {
          setSettings(r.settings);
          setFields((f) => ({ ...f, apiKey: "" }));
          setSaved(true);
        }
      } else {
        const r = await resetLlmSettings(projectId);
        if (r.error) setError(r.error);
        else {
          const next = {
            ...settings,
            source: "environment" as const,
            provider: null,
          };
          setSettings({ ...next, has_key: false, key_hint: null });
          setFields(fieldsFor(next, fields.provider));
          setTest(null);
          setSaved(false);
        }
      }
      setAction(null);
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <Status settings={settings} />

      <fieldset disabled={!editable || pending} className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <span className="label">Provider</span>
          <div className="grid gap-2 sm:grid-cols-3">
            {settings.providers.map((p) => (
              <label
                key={p.id}
                className="border-line has-[:checked]:border-brand has-[:checked]:bg-brand-soft flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm"
              >
                <input
                  type="radio"
                  name="provider"
                  value={p.id}
                  checked={fields.provider === p.id}
                  onChange={() => {
                    setFields(fieldsFor(settings, p.id));
                    setTest(null);
                    setSaved(false);
                    setError(null);
                  }}
                  className="accent-[var(--color-brand)]"
                />
                {p.label}
              </label>
            ))}
          </div>
        </div>

        {!provider.fixed_url && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="ai-url" className="label">
              Base URL
            </label>
            <input
              id="ai-url"
              className="input font-mono text-sm"
              value={fields.baseUrl}
              placeholder="https://example.com/v1"
              onChange={(e) => update({ baseUrl: e.target.value })}
            />
            <p className="text-muted text-xs">
              {fields.provider === "ollama"
                ? "The API runs in Docker, so use host.docker.internal to reach Ollama on this computer. If the API runs directly on your machine, use http://localhost:11434/v1."
                : "Any service with an OpenAI-compatible chat completions API, such as Groq, OpenRouter, Mistral or LM Studio."}
            </p>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <label htmlFor="ai-key" className="label">
            API key
            {!provider.needs_key && (
              <span className="text-subtle font-normal"> (optional)</span>
            )}
          </label>
          <input
            id="ai-key"
            type="password"
            autoComplete="off"
            className="input font-mono text-sm"
            value={fields.apiKey}
            placeholder={
              keyKept
                ? `Saved key ${settings.key_hint ?? ""}. Leave blank to keep it.`
                : provider.needs_key
                  ? "Paste your API key"
                  : "Not needed for most local servers"
            }
            onChange={(e) => update({ apiKey: e.target.value })}
          />
          <p className="text-muted flex flex-wrap items-center gap-x-3 text-xs">
            <span className="inline-flex items-center gap-1">
              <KeyRound className="h-3 w-3" aria-hidden />
              Stored encrypted. It is never shown again or shared with
              collaborators.
            </span>
            {provider.key_url && (
              <a
                href={provider.key_url}
                target="_blank"
                rel="noreferrer"
                className="link inline-flex items-center gap-1"
              >
                Get a {provider.label} key
                <ExternalLink className="h-3 w-3" aria-hidden />
              </a>
            )}
          </p>
          {settings.source === "project" &&
            settings.has_key &&
            !keyKept &&
            !fields.apiKey && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                The saved key is removed when you change the provider or URL.
                Enter a key for the new one.
              </p>
            )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="ai-model" className="label">
              Model
            </label>
            <input
              id="ai-model"
              list="ai-models"
              className="input font-mono text-sm"
              value={fields.model}
              placeholder={provider.model || "model name"}
              onChange={(e) => update({ model: e.target.value })}
            />
            <datalist id="ai-models">
              {(test?.models ?? []).map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
            <p className="text-muted text-xs">
              {test?.models.length
                ? `${test.models.length} ${test.models.length === 1 ? "model" : "models"} available. Start typing to pick one.`
                : "Test the connection to list the provider's models."}
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="ai-embed" className="label">
              Embedding model{" "}
              <span className="text-subtle font-normal">(optional)</span>
            </label>
            <input
              id="ai-embed"
              list="ai-models"
              className="input font-mono text-sm"
              value={fields.embeddingModel}
              placeholder="none"
              onChange={(e) => update({ embeddingModel: e.target.value })}
            />
            <p className="text-muted text-xs">
              Finds relevant columns in wide tables. Leave empty to use word
              matching.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => run("test")}
            disabled={!fields.model.trim()}
          >
            {action === "test" ? "Testing…" : "Test connection"}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => run("save")}
            disabled={!fields.model.trim()}
          >
            {action === "save" ? "Saving…" : "Save"}
          </button>
          {settings.source === "project" && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => run("reset")}
            >
              {action === "reset" ? "Resetting…" : "Use the server default"}
            </button>
          )}
          {saved && (
            <span className="text-sm text-green-700 dark:text-green-400">
              Saved.
            </span>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-400">
              {error}
            </p>
          )}
        </div>
      </fieldset>

      {test && <TestResult test={test} />}
    </div>
  );
}

function Status({ settings }: { settings: LlmSettings }) {
  const provider = settings.providers.find((p) => p.id === settings.provider);
  return (
    <div
      className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm ${
        settings.configured
          ? "border-line bg-surface"
          : "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40"
      }`}
    >
      {settings.configured ? (
        <CheckCircle2
          className="mt-0.5 h-4 w-4 shrink-0 text-green-600"
          aria-hidden
        />
      ) : (
        <XCircle
          className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
          aria-hidden
        />
      )}
      <div>
        {settings.configured ? (
          <p>
            Using{" "}
            <strong>
              {settings.source === "project"
                ? provider?.label
                : "the server's default model"}
            </strong>{" "}
            · <code className="font-mono text-xs">{settings.model}</code>
          </p>
        ) : (
          <p>{settings.problem}</p>
        )}
        {!settings.can_edit && (
          <p className="text-muted mt-0.5 text-xs">
            Only the project owner can change the AI model.
          </p>
        )}
      </div>
    </div>
  );
}

function TestResult({ test }: { test: LlmTest }) {
  return (
    <div
      role="status"
      className={`rounded-lg border px-3 py-2.5 text-sm ${
        test.ok
          ? "border-green-300 bg-green-50 dark:border-green-800 dark:bg-green-950/40"
          : "border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950/40"
      }`}
    >
      {test.ok ? (
        <p>
          Connected. The model replied “{test.reply || "(empty)"}” in{" "}
          {((test.latency_ms ?? 0) / 1000).toFixed(1)} s.
        </p>
      ) : (
        <p>{test.error}</p>
      )}
    </div>
  );
}
