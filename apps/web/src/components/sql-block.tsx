"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";

/** A SQL query in a code block, with a small button that copies the query (not the label). */
export function SqlBlock({
  sql,
  label,
  className = "",
}: {
  sql: string;
  label?: string; // shown above the query as an SQL comment, e.g. "query 178"
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);

  async function copy() {
    if (await copyText(sql)) setCopied(true);
  }

  return (
    <div className={`relative ${className}`}>
      {/* Right padding keeps the query clear of the button. */}
      <pre className="code-block pr-10">
        {label && (
          <>
            <span className="text-subtle">-- {label}</span>
            {"\n"}
          </>
        )}
        {sql}
      </pre>
      <button
        type="button"
        onClick={() => void copy()}
        className="text-subtle hover:text-fg hover:bg-surface-3 border-line bg-surface-2 absolute top-1.5 right-1.5 grid h-7 w-7 place-items-center rounded-md border transition-colors"
        aria-label={copied ? "Copied" : "Copy SQL"}
        title={copied ? "Copied" : "Copy SQL"}
      >
        {copied ? (
          <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
        ) : (
          <Copy className="h-3.5 w-3.5" aria-hidden />
        )}
      </button>
      <span className="sr-only" aria-live="polite">
        {copied ? "SQL copied" : ""}
      </span>
    </div>
  );
}

/** Copy to the clipboard; the fallback covers pages served over plain HTTP. */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the older way
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}
