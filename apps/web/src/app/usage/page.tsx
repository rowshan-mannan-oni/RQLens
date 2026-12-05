import {
  Activity,
  ArrowDownToLine,
  ArrowUpFromLine,
  Database,
  Gauge,
  KeyRound,
} from "lucide-react";
import Link from "next/link";

import { apiFetch } from "@/lib/api";
import { formatInt } from "@/lib/format";
import type { KeyIdentity, ModelUsage, StepUsage, Usage } from "@/lib/types";

const STEP_LABEL: Record<string, string> = {
  chat_agent: "Chat",
  chat_papers: "Chat: paper search",
  describe_columns: "Column descriptions",
  column_retrieval: "Column search (embeddings)",
  rq_parse: "RQ parsing",
  rq_map: "RQ mapping",
  rq_explain: "RQ explanation",
  rq_suggest: "RQ suggestions",
  insights_plan: "Insight planning",
  insights_write: "Insight wording",
  review_extract: "Literature table",
  review_retrieval: "Literature table: search",
  paper_chat: "Paper chat",
  paper_chat_query: "Paper chat: search",
  paper_embed: "Paper embeddings",
  sweep_retrieval: "Ask each paper: search",
};

const PROVIDER_LABEL: Record<string, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  gemini: "Google Gemini",
  huggingface: "Hugging Face",
  ollama: "Ollama (local)",
  custom: "Other provider",
};

function ms(v: number): string {
  return v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`;
}

/** Compact token counts: 950, 12.4k, 3.1M. */
function tokens(n: number): string {
  if (n < 1000) return formatInt(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

function providerName(k: KeyIdentity): string {
  return k.provider
    ? (PROVIDER_LABEL[k.provider] ?? k.provider)
    : "Provider not recorded";
}

/** Which key paid: the project's own (by its last four characters), the server's, or none. */
function keyName(k: KeyIdentity): string {
  if (!k.provider) return "Calls before keys were recorded";
  if (k.key_source === "server") return "Server's key";
  if (k.key_source === "project") return `Your key ${k.key_hint ?? ""}`.trim();
  return "No key needed";
}

function keyId(k: KeyIdentity): string {
  return `${k.provider}|${k.key_source}|${k.key_hint}`;
}

export default async function UsagePage(props: PageProps<"/usage">) {
  const { period } = await props.searchParams;
  const p = period === "all" ? "all" : "month";
  const u = await apiFetch<Usage>(`/usage?period=${p}`);
  const totalCalls = u.projects.reduce((n, x) => n + x.calls, 0);
  const totalQueries = u.projects.reduce((n, x) => n + x.queries, 0);
  const callShare = u.call_limit
    ? Math.min(1, u.month_calls / u.call_limit)
    : 0;
  const resets = new Date(u.resets_on).toLocaleDateString(undefined, {
    day: "numeric",
    month: "long",
  });
  const when = p === "month" ? "this month" : "all time";

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Usage and limits
          </h1>
          <p className="lead mt-1">
            Tokens used per project, model and API key. Every AI call is logged,
            including failed ones.
          </p>
        </div>
        <nav
          aria-label="Period"
          className="border-line bg-surface flex rounded-lg border p-0.5 text-sm"
        >
          {(["month", "all"] as const).map((v) => (
            <Link
              key={v}
              href={`/usage?period=${v}`}
              aria-current={p === v ? "page" : undefined}
              className="text-muted aria-[current=page]:bg-brand-soft aria-[current=page]:text-brand-fg rounded-md px-3 py-1.5 aria-[current=page]:font-medium"
            >
              {v === "month" ? "This month" : "All time"}
            </Link>
          ))}
        </nav>
      </div>

      <section className="grid gap-4 md:grid-cols-[1fr_2fr]">
        <Meter
          icon={Gauge}
          label="AI calls this month"
          value={`${formatInt(u.month_calls)}${u.call_limit ? ` of ${formatInt(u.call_limit)}` : ""}`}
          share={callShare}
          note={
            u.call_limit
              ? `Resets on ${resets}.`
              : "No monthly call limit is set."
          }
        />
        <dl className="grid grid-cols-2 gap-4">
          <Tile
            icon={ArrowUpFromLine}
            label={`Tokens sent, ${when}`}
            value={formatInt(u.input_tokens)}
            note="Prompts, data summaries and paper passages"
          />
          <Tile
            icon={ArrowDownToLine}
            label={`Tokens received, ${when}`}
            value={formatInt(u.output_tokens)}
            note="The model's replies"
          />
          <Tile
            icon={Activity}
            label="AI calls"
            value={formatInt(totalCalls)}
          />
          <Tile
            icon={Database}
            label="Queries run"
            value={formatInt(totalQueries)}
            note={`Limits: ${u.limits.projects} projects, ${u.limits.datasets_per_project} datasets each, ${formatInt(u.limits.upload_mb)} MB per file`}
          />
        </dl>
      </section>

      <section className="flex flex-col gap-3">
        <div>
          <h2 className="section-title">By API key</h2>
          <p className="text-subtle mt-0.5 text-xs">
            Keys are shown by their last four characters. Check the
            provider&apos;s own billing page for what the tokens cost.
          </p>
        </div>
        {u.keys.length === 0 ? (
          <p className="text-muted text-sm">No AI calls {when}.</p>
        ) : (
          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-subtle text-left text-xs">
                <tr className="border-line border-b">
                  <th className="px-4 py-2.5 font-medium">Key</th>
                  <th className="px-3 py-2.5 font-medium">Models</th>
                  <th className="px-3 py-2.5 font-medium">Projects</th>
                  <th className="px-3 py-2.5 text-right font-medium">
                    AI calls
                  </th>
                  <th className="px-3 py-2.5 text-right font-medium">
                    Tokens sent
                  </th>
                  <th className="px-4 py-2.5 text-right font-medium">
                    Tokens received
                  </th>
                </tr>
              </thead>
              <tbody className="divide-line divide-y">
                {u.keys.map((k) => (
                  <tr key={keyId(k)} className="align-top">
                    <td className="px-4 py-3">
                      <p className="flex items-center gap-1.5 font-medium">
                        <KeyRound
                          className="text-subtle h-3.5 w-3.5"
                          aria-hidden
                        />
                        {keyName(k)}
                      </p>
                      <p className="text-subtle mt-0.5 text-xs">
                        {providerName(k)}
                      </p>
                    </td>
                    <td className="px-3 py-3">
                      <ul className="flex flex-col gap-0.5">
                        {k.models.map((m) => (
                          <li key={m}>
                            <code className="text-xs">{m}</code>
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td className="text-muted px-3 py-3 text-xs">
                      {k.projects.join(", ")}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {formatInt(k.calls)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {formatInt(k.input_tokens)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatInt(k.output_tokens)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="section-title">By project</h2>
        {u.projects.length === 0 ? (
          <p className="text-muted text-sm">No projects yet.</p>
        ) : (
          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-subtle text-left text-xs">
                <tr className="border-line border-b">
                  <th className="px-4 py-2.5 font-medium">Project</th>
                  <th className="px-3 py-2.5 text-right font-medium">
                    Tokens (sent / received)
                  </th>
                  <th className="px-3 py-2.5 font-medium">Model and key</th>
                  <th className="px-3 py-2.5 text-right font-medium">
                    Latency (avg / p95)
                  </th>
                  <th className="px-3 py-2.5 text-right font-medium">
                    Queries
                  </th>
                  <th className="px-4 py-2.5 font-medium">
                    Where the tokens went
                  </th>
                </tr>
              </thead>
              <tbody className="divide-line divide-y">
                {u.projects.map((x) => (
                  <tr key={x.project_id} className="align-top">
                    <td className="px-4 py-3">
                      <Link
                        href={`/projects/${x.project_id}`}
                        className="hover:text-brand-fg dark:hover:text-brand font-medium"
                      >
                        {x.title}
                      </Link>
                      <p className="text-subtle mt-0.5 text-xs">
                        {formatInt(x.calls)} AI call{x.calls === 1 ? "" : "s"}
                      </p>
                      {x.failed_calls > 0 && (
                        <p className="mt-0.5 text-xs text-red-600 dark:text-red-400">
                          {x.failed_calls} failed
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right whitespace-nowrap tabular-nums">
                      {x.calls ? (
                        <>
                          {formatInt(x.input_tokens)}
                          <span className="text-subtle"> / </span>
                          {formatInt(x.output_tokens)}
                        </>
                      ) : (
                        <span className="text-subtle">–</span>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <ModelList models={x.models} />
                    </td>
                    <td className="text-muted px-3 py-3 text-right whitespace-nowrap tabular-nums">
                      {x.calls
                        ? `${ms(x.avg_latency_ms)} / ${ms(x.p95_latency_ms)}`
                        : "–"}
                    </td>
                    <td className="text-muted px-3 py-3 text-right tabular-nums">
                      {formatInt(x.queries)}
                      {x.queries > 0 && (
                        <span className="text-subtle block text-xs">
                          avg {ms(x.avg_query_ms)}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StepBars steps={x.steps} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}

function ModelList({ models }: { models: ModelUsage[] }) {
  if (models.length === 0)
    return <span className="text-subtle text-xs">No AI calls</span>;
  return (
    <ul className="flex min-w-56 flex-col gap-1.5">
      {models.map((m) => (
        <li key={`${keyId(m)}|${m.model}`} className="text-xs">
          <code>{m.model}</code>
          <span className="text-subtle block">
            {keyName(m)}
            {m.provider && ` · ${providerName(m)}`} · {tokens(m.input_tokens)} /{" "}
            {tokens(m.output_tokens)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Meter({
  icon: Icon,
  label,
  value,
  share,
  note,
}: {
  icon: typeof Gauge;
  label: string;
  value: string;
  share: number;
  note: string;
}) {
  const tone =
    share >= 1 ? "bg-red-500" : share >= 0.8 ? "bg-amber-500" : "bg-brand";
  return (
    <div className="card flex flex-col gap-3 p-5">
      <p className="text-muted flex items-center gap-1.5 text-xs font-medium">
        <Icon className="text-subtle h-3.5 w-3.5" aria-hidden />
        {label}
      </p>
      <p className="text-2xl font-semibold tracking-tight tabular-nums">
        {value}
      </p>
      <div
        className="bg-surface-3 h-2 overflow-hidden rounded-full"
        role="meter"
        aria-label={label}
        aria-valuenow={Math.round(share * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={`h-full rounded-full ${tone}`}
          style={{ width: `${share * 100}%` }}
        />
      </div>
      <p className="text-subtle text-xs">{note}</p>
    </div>
  );
}

function Tile({
  icon: Icon,
  label,
  value,
  note,
}: {
  icon: typeof Gauge;
  label: string;
  value: string;
  note?: string;
}) {
  return (
    <div className="card flex flex-col gap-1 p-4">
      <dt className="text-muted flex items-center gap-1.5 text-xs font-medium">
        <Icon className="text-subtle h-3.5 w-3.5" aria-hidden />
        {label}
      </dt>
      <dd className="text-xl font-semibold tracking-tight tabular-nums">
        {value}
      </dd>
      {note && <dd className="text-subtle text-xs">{note}</dd>}
    </div>
  );
}

function StepBars({ steps }: { steps: StepUsage[] }) {
  const total = steps.reduce((n, s) => n + s.input_tokens + s.output_tokens, 0);
  if (!steps.length)
    return <span className="text-subtle text-xs">No AI calls</span>;
  return (
    <ul className="flex min-w-72 flex-col gap-1.5">
      {steps.slice(0, 5).map((s) => {
        const t = s.input_tokens + s.output_tokens;
        return (
          <li key={s.step} className="flex items-center gap-2 text-xs">
            <span className="text-muted w-32 shrink-0 truncate">
              {STEP_LABEL[s.step] ?? s.step}
            </span>
            <span className="bg-surface-3 h-1.5 min-w-16 flex-1 overflow-hidden rounded-full">
              <span
                className="bg-brand/70 block h-full rounded-full"
                style={{ width: `${total ? (100 * t) / total : 0}%` }}
              />
            </span>
            <span className="text-subtle w-10 text-right tabular-nums">
              {tokens(t)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
