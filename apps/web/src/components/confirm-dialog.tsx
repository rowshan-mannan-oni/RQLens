"use client";

import { useActionState, useId, useRef, useState } from "react";

export type ActionState = { error: string | null };

const PHRASE_MAX = 24;

/**
 * What the user has to type to confirm. Long names are cut to their first whole words
 * (at most PHRASE_MAX characters, but always at least the first word, itself capped), so
 * a 120-character project title asks for something like "Effects of sleep on".
 */
export function confirmPhrase(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const full = words.join(" ");
  if (full.length <= PHRASE_MAX) return full;
  let phrase = words[0].slice(0, PHRASE_MAX);
  for (const w of words.slice(1)) {
    if (phrase.length + 1 + w.length > PHRASE_MAX) break;
    phrase += ` ${w}`;
  }
  return phrase;
}

const normalize = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * A button that opens a modal asking for confirmation before running a server action.
 * Uses the native <dialog> element: focus is trapped, Esc closes it, the page behind is inert.
 * With `typeToConfirm`, the confirm button stays disabled until the user types the name
 * (or, for a long name, its first few words: see confirmPhrase).
 */
export function ConfirmDialog({
  triggerLabel,
  triggerClassName,
  title,
  children,
  confirmLabel,
  action,
  typeToConfirm,
}: {
  triggerLabel: React.ReactNode;
  triggerClassName?: string;
  title: string;
  children: React.ReactNode;
  confirmLabel: string;
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  typeToConfirm?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const inputId = useId();
  const [state, formAction, pending] = useActionState(action, { error: null });
  const [typed, setTyped] = useState("");
  const phrase = typeToConfirm ? confirmPhrase(typeToConfirm) : null;
  const isShortened =
    phrase !== null && normalize(phrase) !== normalize(typeToConfirm ?? "");
  const confirmed = phrase === null || normalize(typed) === normalize(phrase);

  return (
    <>
      <button
        type="button"
        data-edit
        onClick={(e) => {
          e.stopPropagation();
          dialog.current?.showModal();
        }}
        className={triggerClassName ?? "btn btn-sm btn-danger"}
      >
        {triggerLabel}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClose={() => setTyped("")}
        onClick={(e) => {
          // Clicking the backdrop (the dialog element itself) closes it.
          if (e.target === dialog.current && !pending) dialog.current.close();
        }}
        className="border-line bg-surface text-fg shadow-pop m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border p-0 backdrop:bg-black/40 backdrop:backdrop-blur-[2px]"
      >
        <form action={formAction} className="flex flex-col gap-4 p-6">
          <h2 id={titleId} className="text-lg font-semibold tracking-tight">
            {title}
          </h2>
          <div className="text-muted text-sm leading-relaxed">{children}</div>
          {phrase !== null && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={inputId} className="text-sm">
                {isShortened ? "Type the start of the name, " : "Type "}
                <span className="bg-surface-3 rounded px-1.5 py-0.5 font-mono font-semibold break-all">
                  {phrase}
                </span>
                , to confirm.
              </label>
              <input
                id={inputId}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoFocus
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                disabled={pending}
                className="input"
                placeholder={phrase}
              />
            </div>
          )}
          {state.error && (
            <p role="alert" className="text-sm text-red-600">
              {state.error}
            </p>
          )}
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              autoFocus={phrase === null}
              disabled={pending}
              onClick={() => dialog.current?.close()}
              className="btn btn-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={pending || !confirmed}
              className="btn bg-red-600 text-white shadow-sm hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pending ? "Deleting…" : confirmLabel}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
