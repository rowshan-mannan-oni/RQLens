/**
 * Failure text from the API: a plain sentence for the researcher, then the technical details
 * after DETAILS (see apps/api/llm/errors.py). Older failures have no details part and are shown
 * as they are.
 */
export const DETAILS = "\n\nDetails: ";

export function splitError(text: string): {
  message: string;
  details: string | null;
} {
  const at = text.indexOf(DETAILS);
  if (at < 0) return { message: text, details: null };
  return {
    message: text.slice(0, at),
    details: text.slice(at + DETAILS.length),
  };
}

/** The plain sentence only, for tooltips and one-line labels. */
export function errorMessage(
  text: string | null | undefined,
): string | undefined {
  return text ? splitError(text).message : undefined;
}

/** The plain sentence, with the technical details folded under "Details". Not inside a <p>. */
export function ErrorText({
  text,
  prefix,
  suffix,
}: {
  text: string;
  prefix?: string;
  suffix?: string;
}) {
  const { message, details } = splitError(text);
  return (
    <>
      <span>
        {prefix}
        {message}
        {suffix}
      </span>
      {details && (
        <details className="mt-1 text-xs opacity-80">
          <summary className="cursor-pointer select-none">Details</summary>
          <pre className="mt-1 font-mono text-[11px] break-words whitespace-pre-wrap">
            {details}
          </pre>
        </details>
      )}
    </>
  );
}
