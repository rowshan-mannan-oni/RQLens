"use client";

import {
  ArrowRight,
  ArrowUp,
  BookOpen,
  LoaderCircle,
  MessageSquare,
  Quote,
} from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { useFormStatus } from "react-dom";

import { formatInt } from "@/lib/format";
import type { Chat } from "@/lib/types";
import { EXAMPLES } from "./paper-chat";

/**
 * The literature page's way into paper chat: type a question and it is asked in a new chat,
 * or open one of the recent chats.
 */
export function AskPapersPanel({
  projectId,
  ready,
  total,
  chats,
  canAsk,
  action,
}: {
  projectId: number;
  ready: number; // papers that can be asked
  total: number;
  chats: Chat[];
  canAsk: boolean;
  action: (formData: FormData) => Promise<void>;
}) {
  const [question, setQuestion] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const chatsHref = `/projects/${projectId}/ask/papers`;
  const available = ready > 0;

  return (
    <section
      aria-labelledby="ask-papers-title"
      className="border-brand/30 from-brand-soft via-surface to-surface shadow-card relative overflow-hidden rounded-2xl border bg-linear-to-br p-5 sm:p-6"
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="bg-brand grid h-10 w-10 shrink-0 place-items-center rounded-xl text-white shadow-sm">
              <BookOpen className="h-5 w-5" aria-hidden />
            </span>
            <div>
              <h2
                id="ask-papers-title"
                className="text-lg font-semibold tracking-tight"
              >
                Ask your papers
              </h2>
              <p className="text-muted text-sm">
                {available
                  ? `Ask a question across ${ready === total ? "all " : ""}${formatInt(ready)} ${ready === 1 ? "paper" : "papers"}. Every answer cites the sentences it rests on, checked against the paper.`
                  : total > 0
                    ? "Your papers are being read. You can ask questions as soon as the first one is ready."
                    : "Once your papers are uploaded, ask questions across them. Every answer cites the sentences it rests on."}
              </p>
            </div>
          </div>
          {chats.length > 0 && (
            <Link href={chatsHref} className="btn btn-ghost btn-sm">
              All chats
              <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          )}
        </div>

        {available && canAsk && (
          <form
            action={action}
            className="border-line bg-surface focus-within:border-brand flex items-end gap-2 rounded-xl border p-2 shadow-sm transition focus-within:ring-4 focus-within:ring-[var(--ring)]"
          >
            <label className="sr-only" htmlFor="ask-papers-question">
              Your question
            </label>
            <textarea
              ref={input}
              id="ask-papers-question"
              name="question"
              rows={1}
              maxLength={2000}
              required
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  if (question.trim()) e.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder="e.g. What sample sizes did the trials use?"
              className="[field-sizing:content] max-h-40 min-h-9 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none focus-visible:outline-none"
            />
            <AskButton disabled={!question.trim()} />
          </form>
        )}

        {available && canAsk && (
          <div className="flex flex-wrap gap-2">
            {EXAMPLES.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => {
                  setQuestion(q);
                  input.current?.focus();
                }}
                className="border-line bg-surface/70 text-muted hover:border-brand/50 hover:text-fg rounded-full border px-3 py-1 text-xs transition"
              >
                {q}
              </button>
            ))}
          </div>
        )}

        {available && !canAsk && (
          <Link
            href={chatsHref}
            className="btn btn-secondary btn-sm self-start"
          >
            <MessageSquare className="h-3.5 w-3.5" aria-hidden />
            Open the chats
          </Link>
        )}

        {chats.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-1 gap-y-1.5 text-xs">
            <span className="text-subtle mr-1">Recent</span>
            {chats.slice(0, 3).map((c) => (
              <Link
                key={c.id}
                href={`${chatsHref}/${c.id}`}
                className="border-line bg-surface/70 hover:border-brand/50 hover:text-fg text-muted inline-flex max-w-64 items-center gap-1.5 rounded-md border px-2 py-1 transition"
              >
                <MessageSquare className="h-3 w-3 shrink-0" aria-hidden />
                <span className="truncate">{c.title}</span>
              </Link>
            ))}
          </div>
        )}

        <p className="text-subtle flex items-start gap-1.5 text-xs">
          <Quote
            className="text-brand mt-px h-3.5 w-3.5 shrink-0"
            aria-hidden
          />
          The AI may only cite sentences it was shown, and must quote them. A
          check compares every quote and number with the cited sentence.
        </p>
      </div>
    </section>
  );
}

function AskButton({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      className="btn btn-primary btn-sm shrink-0"
      disabled={disabled || pending}
    >
      {pending ? (
        <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />
      ) : (
        <ArrowUp className="h-4 w-4" aria-hidden />
      )}
      Ask
    </button>
  );
}
