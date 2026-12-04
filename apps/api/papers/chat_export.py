"""Export a paper chat, or one answer of it, with its references.

Markdown is the base format (the PDF is rendered from it). Each statement keeps its citation
markers, written as [n, p. 4] where n numbers the papers in the order they are first cited;
the references at the end list each paper with the sentences quoted from it, so a reader can
check every claim. Statements whose citation check failed are marked "(unverified)".
Answers asked of each paper become a table, one row per paper.

Input is the chat as the API returns it (`MessageOut` dumps) and the papers (`PaperOut`
dumps), so this module needs no database.
"""

from dataclasses import dataclass, field
from datetime import date
from typing import Any

MAX_AUTHORS = 3


@dataclass
class _Ref:
    number: int
    paper_id: int
    quotes: list[tuple[int | None, str, bool]] = field(default_factory=list)  # page, quote, ok

    def add(self, page: int | None, quote: str, verified: bool) -> None:
        if quote and (page, quote, verified) not in self.quotes:
            self.quotes.append((page, quote, verified))


class References:
    """Papers numbered in the order they are first cited."""

    def __init__(self) -> None:
        self.by_paper: dict[int, _Ref] = {}

    def number(self, paper_id: int) -> int:
        if paper_id not in self.by_paper:
            self.by_paper[paper_id] = _Ref(len(self.by_paper) + 1, paper_id)
        return self.by_paper[paper_id].number

    def cite(self, c: dict[str, Any], paper_id: int | None = None) -> int | None:
        pid = paper_id if paper_id is not None else c.get("paper_id")
        if pid is None:
            return None
        n = self.number(pid)
        self.by_paper[pid].add(c.get("page"), str(c.get("quote") or ""), bool(c.get("verified")))
        return n

    @property
    def paper_ids(self) -> list[int]:
        return list(self.by_paper)


def turns(
    messages: list[dict[str, Any]], message_id: int | None = None
) -> list[tuple[dict[str, Any], dict[str, Any]]]:
    """(question, reply) pairs; with `message_id`, only the pair whose reply has that id."""
    out: list[tuple[dict[str, Any], dict[str, Any]]] = []
    question: dict[str, Any] | None = None
    for m in messages:
        if m["role"] == "user":
            question = m
        elif question is not None:
            if message_id is None or m["id"] == message_id:
                out.append((question, m))
            question = None
    return out


def cited_ids(pairs: list[tuple[dict[str, Any], dict[str, Any]]]) -> list[int]:
    """Every paper the replies cite or answer for (to load them before rendering)."""
    ids: list[int] = []
    for _, reply in pairs:
        for s in reply.get("statements") or []:
            ids += [c["paper_id"] for c in s.get("citations") or [] if c.get("paper_id")]
        ids += [a["paper_id"] for a in (reply.get("sweep") or {}).get("answers") or []]
    return list(dict.fromkeys(ids))


def render_markdown(
    title: str,
    pairs: list[tuple[dict[str, Any], dict[str, Any]]],
    papers: dict[int, dict[str, Any]],
    exported_on: date,
) -> tuple[str, list[int]]:
    """The Markdown text, and the cited paper ids in reference order (for BibTeX)."""
    refs = References()
    lines = [
        f"# {_inline(title)}",
        "",
        f"Exported from RQ Lens on {exported_on.day} {exported_on:%B %Y}. Every quoted "
        "sentence was checked against its paper; statements whose check failed are marked "
        "*(unverified)*.",
    ]
    for question, reply in pairs:
        lines += ["", f"## {_inline(question['content'])}", ""]
        meta = _asked(question)
        if meta:
            lines += [f"*{meta}*", ""]
        lines += _reply(reply, refs, papers)
    if refs.paper_ids:
        lines += ["", "## References", ""]
        for ref in refs.by_paper.values():
            lines.append(f"{ref.number}. {reference(papers.get(ref.paper_id))}")
            for page, quote, verified in ref.quotes:
                where = f"p. {page}" if page else "quoted"
                mark = "" if verified else " *(unverified)*"
                lines.append(f"    - {where}: “{_inline(quote)}”{mark}")
    return "\n".join(lines).rstrip() + "\n", refs.paper_ids


def _asked(question: dict[str, Any]) -> str:
    parts = []
    count = (question.get("scope") or {}).get("count")
    if count:
        each = question.get("mode") == "each"
        noun = "paper" if count == 1 else "papers"
        parts.append(f"Asked of each of {count} {noun}" if each else f"Asked of {count} {noun}")
    if question.get("asked_by"):
        parts.append(f"asked by {question['asked_by']}")
    return " · ".join(parts)


def _reply(reply: dict[str, Any], refs: References, papers: dict[int, dict[str, Any]]) -> list[str]:
    kind = reply.get("kind")
    if kind == "answer":
        out = []
        for s in reply.get("statements") or []:
            markers = _markers(s.get("citations") or [], refs)
            mark = "" if s.get("verified", True) else " *(unverified)*"
            out.append(f"{_inline(s['text'])}{markers}{mark}")
        return [" ".join(out)] if out else ["*No answer.*"]
    if kind == "not_found":
        reason = reply.get("reason") or reply.get("content") or ""
        return [f"*The papers do not answer this.* {_inline(reason)}".rstrip()]
    if kind == "sweep" and reply.get("sweep"):
        return _sweep_table(reply["sweep"], refs, papers)
    return ["*No answer was saved for this question.*"]


def _markers(citations: list[dict[str, Any]], refs: References) -> str:
    seen: list[str] = []
    for c in citations:
        n = refs.cite(c)
        if n is None:
            continue
        text = f"{n}, p. {c['page']}" if c.get("page") else str(n)
        if text not in seen:
            seen.append(text)
    return f" [{'; '.join(seen)}]" if seen else ""


SWEEP_TEXT = {
    "not_found": "Not reported",
    "failed": "Could not be read",
    "cancelled": "Stopped before this paper was read",
    "queued": "Not answered yet",
    "running": "Not answered yet",
}


def _sweep_table(
    sweep: dict[str, Any], refs: References, papers: dict[int, dict[str, Any]]
) -> list[str]:
    rows = ["| Paper | Answer | Cited |", "|---|---|---|"]
    for a in sweep.get("answers") or []:
        pid = a["paper_id"]
        n = refs.number(pid)
        pages = []
        for c in a.get("citations") or []:
            refs.cite(c, pid)
            if c.get("page") and f"p. {c['page']}" not in pages:
                pages.append(f"p. {c['page']}")
        status = a.get("status")
        if status in ("done", "unverified"):
            text = _inline(answer_text(a.get("value")))
            if status == "unverified":
                text += " *(unverified)*"
        else:
            text = f"*{SWEEP_TEXT.get(status or '', status or '')}*"
        if a.get("source") == "table":
            pages.append("from the review table")
        name = _inline(short_name(papers.get(pid)))
        cited = _cell(", ".join(pages))
        rows.append(f"| \\[{n}\\] {_cell(name)} | {_cell(text)} | {cited} |")
    return rows


def answer_text(value: Any) -> str:
    if isinstance(value, list):
        return "; ".join(str(v) for v in value)
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return "" if value is None else str(value)


def short_name(p: dict[str, Any] | None) -> str:
    if p is None:
        return "A deleted paper"
    authors = p.get("authors_json") or []
    year = p.get("year")
    if authors:
        surname = authors[0].split()[-1]
        who = surname if len(authors) == 1 else f"{surname} et al."
        return f"{who} ({year})" if year else who
    return str(p.get("title") or p.get("filename") or "Untitled")


def reference(p: dict[str, Any] | None) -> str:
    """One reference-list entry: authors (year). Title. Venue. DOI."""
    if p is None:
        return "A paper that has since been deleted from the project."
    authors = p.get("authors_json") or []
    if len(authors) > MAX_AUTHORS:
        who = f"{', '.join(authors[:MAX_AUTHORS])} et al."
    else:
        who = ", ".join(authors)
    parts = []
    head = _inline(who) if who else ""
    if p.get("year"):
        head = f"{head} ({p['year']})".strip()
    if head:
        parts.append(head + ".")
    parts.append(f"*{_inline(str(p.get('title') or p.get('filename') or 'Untitled'))}*.")
    if p.get("venue"):
        parts.append(_inline(str(p["venue"])) + ".")
    if p.get("doi"):
        parts.append(f"https://doi.org/{p['doi']}")
    return " ".join(parts)


def _inline(text: str) -> str:
    """One line of text, with Markdown's emphasis and heading characters made literal."""
    flat = " ".join(str(text).split())
    for ch in ("\\", "*", "_", "`", "[", "]", "<", ">"):
        flat = flat.replace(ch, f"\\{ch}")
    return "\\" + flat if flat.startswith(("#", "-", "+")) else flat


def _cell(text: str) -> str:
    return text.replace("|", "\\|")
