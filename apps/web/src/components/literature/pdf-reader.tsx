"use client";

import {
  AlertTriangle,
  BadgeCheck,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  LoaderCircle,
  X,
} from "lucide-react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { useEffect, useMemo, useRef, useState } from "react";

import type { Citation, Paper, PassageInfo } from "@/lib/types";

import "./pdf-text-layer.css";

// PDF.js is loaded on demand in the browser only; documents and passages are cached per paper.
// The legacy build includes polyfills: the modern one needs JavaScript features that many
// current browsers lack.
type PdfJs = typeof import("pdfjs-dist");
let pdfjsPromise: Promise<PdfJs> | null = null;
function loadPdfJs(): Promise<PdfJs> {
  pdfjsPromise ??= import("pdfjs-dist/legacy/build/pdf.mjs").then((pdfjs) => {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      "pdfjs-dist/legacy/build/pdf.worker.min.mjs",
      import.meta.url,
    ).toString();
    return pdfjs;
  });
  return pdfjsPromise;
}
const docs = new Map<string, Promise<PDFDocumentProxy>>();
const passageCache = new Map<string, Promise<PassageInfo[]>>();

function fileUrl(projectId: number, paperId: number) {
  return `/api/projects/${projectId}/papers/${paperId}/file`;
}

function getDoc(url: string) {
  if (!docs.has(url))
    docs.set(
      url,
      loadPdfJs().then((pdfjs) => pdfjs.getDocument({ url }).promise),
    );
  return docs.get(url)!;
}

function getPassages(projectId: number, paperId: number) {
  const url = `/api/projects/${projectId}/papers/${paperId}/passages`;
  if (!passageCache.has(url))
    passageCache.set(
      url,
      fetch(url).then((r) => {
        if (!r.ok) throw new Error(`Could not load passages (${r.status})`);
        return r.json();
      }),
    );
  return passageCache.get(url)!;
}

/** Wrap the quoted words inside the passage text in <mark>, comparing word by word and
 * ignoring case and punctuation (so a hyphenated line break still matches). */
function markQuote(text: string, quote: string) {
  const key = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const tokens = [...text.matchAll(/\S+/g)].map((m) => ({
    start: m.index,
    end: m.index + m[0].length,
    k: key(m[0]),
  }));
  const q = quote.split(/\s+/).map(key).filter(Boolean);
  if (!q.length) return text;
  for (let i = 0; i + q.length <= tokens.length; i++) {
    const hit = q.every((w, j) => {
      const t = tokens[i + j].k;
      if (q.length === 1) return t.includes(w);
      if (j === 0) return t.endsWith(w);
      if (j === q.length - 1) return t.startsWith(w);
      return t === w;
    });
    if (!hit) continue;
    const a = tokens[i].start;
    const b = tokens[i + q.length - 1].end;
    return (
      <>
        {text.slice(0, a)}
        <mark className="rounded bg-amber-200/70 px-0.5 text-inherit dark:bg-amber-400/30">
          {text.slice(a, b)}
        </mark>
        {text.slice(b)}
      </>
    );
  }
  return text;
}

type Rect = [number, number, number, number];
type Mark = { r: Rect; current: boolean; key: string };

export function PdfReader({
  projectId,
  paper,
  columnLabel,
  citations,
  index,
  onIndex,
  onClose,
}: {
  projectId: number;
  paper: Paper;
  columnLabel: string;
  citations: Citation[];
  index: number;
  onIndex: (i: number) => void;
  onClose?: () => void; // no close button when the reader is part of the page
}) {
  const citation = citations[index];
  const [passages, setPassages] = useState<Map<number, PassageInfo> | null>(
    null,
  );
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [aspect, setAspect] = useState(11 / 8.5); // page height / width, until page 1 is read
  const [error, setError] = useState<string | null>(null);
  const [width, setWidth] = useState(0);
  const [page, setPage] = useState(citation?.page ?? 1); // the page in view
  const [jump, setJump] = useState(0); // bumped to scroll to the current citation
  const frame = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const pages = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    let live = true;
    getPassages(projectId, paper.id)
      .then((list) => live && setPassages(new Map(list.map((p) => [p.id, p]))))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [projectId, paper.id]);

  useEffect(() => {
    let live = true;
    getDoc(fileUrl(projectId, paper.id))
      .then(async (d) => {
        const first = (await d.getPage(1)).getViewport({ scale: 1 });
        if (!live) return;
        setAspect(first.height / first.width);
        setDoc(d);
      })
      .catch(
        (e: Error) =>
          live && setError(`The PDF could not be shown: ${e.message}`),
      );
    return () => {
      live = false;
    };
  }, [projectId, paper.id]);

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) =>
      setWidth(Math.floor(e.contentRect.width)),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Scroll to the citation's page whenever another citation is shown.
  const citationKey = `${paper.id}:${citation?.label}:${index}`;
  const [shown, setShown] = useState<string | null>(null);
  if (citation?.page && doc && width && shown !== citationKey) {
    setShown(citationKey);
    setJump(jump + 1);
  }
  useEffect(() => {
    if (!jump || !citation?.page) return;
    pages.current[citation.page - 1]?.scrollIntoView({ block: "start" });
    // The page then scrolls its highlight to the middle once drawn (see PdfPage).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jump]);

  const current = citation?.passage_id
    ? passages?.get(citation.passage_id)
    : undefined;

  // Highlights by page: the current citation strongly, the cell's others lightly.
  const marks = useMemo(() => {
    const m = new Map<number, Mark[]>();
    if (!passages) return m;
    citations.forEach((c, i) => {
      const p = c.passage_id ? passages.get(c.passage_id) : undefined;
      if (!p) return;
      const list = m.get(p.page) ?? [];
      p.rects_json.forEach((r, j) =>
        list.push({ r, current: i === index, key: `${i}-${j}` }),
      );
      m.set(p.page, list);
    });
    return m;
  }, [passages, citations, index]);

  // Which page is in view: the last one whose top is above the middle of the reader.
  function trackPage() {
    const box = scroller.current;
    if (!box) return;
    const middle = box.getBoundingClientRect().top + box.clientHeight / 2;
    let n = 1;
    pages.current.forEach((el, i) => {
      if (el && el.getBoundingClientRect().top <= middle) n = i + 1;
    });
    if (n !== page) setPage(n);
  }

  const pageCount = doc?.numPages ?? paper.page_count ?? 1;

  return (
    <aside
      aria-label="Paper reader"
      className="border-line bg-surface flex h-full min-h-0 flex-col border-l"
    >
      <header className="border-line flex items-start gap-3 border-b px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="eyebrow truncate">{columnLabel}</p>
          <p
            className="truncate text-sm font-medium"
            title={paper.title ?? paper.filename}
          >
            {paper.title ?? paper.filename}
          </p>
        </div>
        <span className="text-muted mt-1 flex shrink-0 items-center gap-1.5 text-xs tabular-nums">
          {!doc && !error && (
            <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden />
          )}
          Page {page} of {pageCount}
        </span>
        <a
          href={fileUrl(projectId, paper.id)}
          target="_blank"
          rel="noreferrer"
          className="btn btn-ghost btn-sm"
          title="Open the PDF in a new tab"
        >
          <ExternalLink className="h-4 w-4" aria-hidden />
        </a>
        {onClose && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            aria-label="Close reader"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        )}
      </header>

      {citation && (
        <div className="border-line bg-surface-2 flex flex-col gap-2 border-b px-4 py-3">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-muted">
              Citation {index + 1} of {citations.length} · p. {citation.page}
              {current?.section ? ` · ${current.section}` : ""}
            </span>
            <span className="text-subtle font-mono">{citation.label}</span>
            <span className="ml-auto flex items-center gap-1">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={index === 0}
                onClick={() => onIndex(index - 1)}
                aria-label="Previous citation"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={index >= citations.length - 1}
                onClick={() => onIndex(index + 1)}
                aria-label="Next citation"
              >
                <ChevronRight className="h-4 w-4" aria-hidden />
              </button>
            </span>
          </div>
          <p className="text-sm leading-relaxed">
            {current
              ? markQuote(current.text, citation.quote)
              : `“${citation.quote}”`}
          </p>
          {citation.verified ? (
            <p className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
              <BadgeCheck className="h-3.5 w-3.5" aria-hidden />
              Quote found in this sentence
            </p>
          ) : (
            <p className="flex items-start gap-1 text-xs text-amber-700 dark:text-amber-400">
              <AlertTriangle
                className="mt-px h-3.5 w-3.5 shrink-0"
                aria-hidden
              />
              Unverified{citation.problem ? `: ${citation.problem}` : ""}
            </p>
          )}
        </div>
      )}

      {/* Every page, one under the other: scroll to read. Pages draw as they come near. */}
      <div
        ref={scroller}
        onScroll={trackPage}
        className="bg-surface-3 min-h-0 flex-1 overflow-auto p-3"
      >
        {error && (
          <p role="alert" className="mb-3 text-sm text-red-600">
            {error}
          </p>
        )}
        <div
          ref={frame}
          className="mx-auto flex w-full max-w-3xl flex-col gap-3"
        >
          {doc &&
            width > 0 &&
            Array.from({ length: doc.numPages }, (_, i) => (
              <PdfPage
                key={i}
                ref={(el) => {
                  pages.current[i] = el;
                }}
                doc={doc}
                number={i + 1}
                width={width}
                aspect={aspect}
                root={scroller}
                marks={marks.get(i + 1)}
                focus={citation?.page === i + 1 ? jump : 0}
              />
            ))}
        </div>
      </div>
    </aside>
  );
}

/** One page: drawn on a canvas with its text laid over it (selectable, copyable) and the
 * citation highlights on top. Draws once it comes near the visible part of the reader. */
function PdfPage({
  ref,
  doc,
  number,
  width,
  aspect,
  root,
  marks,
  focus,
}: {
  ref: (el: HTMLDivElement | null) => void;
  doc: PDFDocumentProxy;
  number: number;
  width: number;
  aspect: number;
  root: React.RefObject<HTMLDivElement | null>;
  marks: Mark[] | undefined;
  focus: number; // when it changes (and is not 0), scroll the current highlight into view
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [size, setSize] = useState<{ h: number; scale: number } | null>(null);
  const [drawing, setDrawing] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (!el || near) return;
    const io = new IntersectionObserver(
      ([e]) => e.isIntersecting && setNear(true),
      { root: root.current, rootMargin: "800px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [near, root]);

  useEffect(() => {
    if (!near || !canvas.current || !text.current) return;
    let live = true;
    let task: RenderTask | null = null;
    let layer: { cancel(): void } | null = null;
    setDrawing(true);
    (async () => {
      const pdfjs = await loadPdfJs();
      const p = await doc.getPage(number);
      if (!live) return;
      const scale = width / p.getViewport({ scale: 1 }).width;
      const viewport = p.getViewport({ scale });
      const ratio = window.devicePixelRatio || 1;
      const el = canvas.current!;
      el.width = Math.floor(viewport.width * ratio);
      el.height = Math.floor(viewport.height * ratio);
      el.style.width = `${viewport.width}px`;
      el.style.height = `${viewport.height}px`;
      task = p.render({
        canvas: el,
        viewport,
        transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
      });
      await task.promise;
      if (!live) return;
      setSize({ h: viewport.height, scale });
      const div = text.current!;
      div.replaceChildren();
      div.style.setProperty("--total-scale-factor", String(scale));
      div.style.setProperty("--scale-round-x", "1px");
      div.style.setProperty("--scale-round-y", "1px");
      const tl = new pdfjs.TextLayer({
        textContentSource: p.streamTextContent(),
        container: div,
        viewport,
      });
      layer = tl;
      await tl.render();
    })()
      .catch((e: Error) => {
        if (live && e?.name !== "RenderingCancelledException")
          console.error(`Page ${number} could not be drawn`, e);
      })
      .finally(() => live && setDrawing(false));
    return () => {
      live = false;
      task?.cancel();
      layer?.cancel();
    };
  }, [near, doc, number, width]);

  useEffect(() => {
    if (!focus || !size) return;
    box.current
      ?.querySelector("[data-current='true']")
      ?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focus, size]);

  return (
    <div
      ref={(el) => {
        box.current = el;
        ref(el);
      }}
      className="relative bg-white shadow-sm"
      style={{ width, height: size?.h ?? width * aspect }}
      aria-label={`Page ${number}`}
    >
      <canvas ref={canvas} className="block" />
      <div ref={text} className="textLayer" />
      {drawing && !size && (
        <LoaderCircle
          className="text-subtle absolute top-1/2 left-1/2 h-5 w-5 -translate-1/2 animate-spin"
          aria-hidden
        />
      )}
      {size &&
        marks?.map(({ r, current: isCurrent, key }) => (
          <span
            key={key}
            data-current={isCurrent}
            className={`pointer-events-none absolute z-[2] rounded-[2px] mix-blend-multiply ${
              isCurrent
                ? "bg-amber-300/60 ring-2 ring-amber-500/70"
                : "bg-sky-300/40"
            }`}
            style={{
              left: r[0] * size.scale - 1,
              top: r[1] * size.scale - 1,
              width: (r[2] - r[0]) * size.scale + 2,
              height: (r[3] - r[1]) * size.scale + 2,
            }}
          />
        ))}
    </div>
  );
}
