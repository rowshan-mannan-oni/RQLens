"""Answer a question from passages of several papers, with checked citations (paper chat).

The LLM gets the retrieved passages grouped by paper, each with an ID `n:P3-S12` (paper n of
this answer, then the passage label), and replies with short statements, each citing passages
with an exact quote. Each statement is checked without an LLM, as table cells are
(`review/citations.py`): the passage must be one that was shown, the quote must be in it, and
every number in the statement must be in a verified cited passage. Statements that fail go
back once with the problems listed; if they fail again they are kept, marked unverified.
"""

import logging
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from decimal import Decimal
from pathlib import Path
from typing import Any, Protocol

from pydantic import BaseModel, Field

from api.agent.grounding import collect_numbers, extract_claims, supported
from api.llm.client import LLMClient
from api.review.citations import FUZZY_THRESHOLD, quote_score

log = logging.getLogger(__name__)

PAPER_CHAT_VERSION = "paper_chat.v1"
PROMPT = Path(__file__).resolve().parent.parent / "prompts" / f"{PAPER_CHAT_VERSION}.md"
HISTORY_TURNS = 2  # earlier question-and-answer pairs sent for context
HISTORY_CHARS = 1500


class PassageLike(Protocol):
    id: int
    paper_id: int
    ordinal: int
    label: str
    page: int
    section: str | None
    text: str


@dataclass(frozen=True)
class PaperRef:
    id: int
    title: str | None
    authors: list[str]
    year: int | None
    filename: str

    def header(self, n: int) -> str:
        who = ", ".join(self.authors[:3]) + (" et al." if len(self.authors) > 3 else "")
        parts = [f"[{n}] {self.title or self.filename}"]
        if who:
            parts.append(who)
        if self.year:
            parts.append(f"({self.year})")
        return " — ".join(parts[:2]) + (f" {parts[2]}" if len(parts) > 2 else "")


class CitationIn(BaseModel):
    passage: str = Field(max_length=40)
    quote: str = Field(max_length=2000)


class StatementIn(BaseModel):
    text: str = Field(max_length=4000)
    citations: list[CitationIn] = Field(default_factory=list)


class AnswerIn(BaseModel):
    answered: bool
    statements: list[StatementIn] = Field(default_factory=list)
    reason: str | None = None


@dataclass
class Context:
    """What the LLM is shown: papers numbered from 1, and their passages by ID `n:label`."""

    papers: list[PaperRef]
    passages: dict[str, PassageLike]  # "n:P3-S12" -> passage

    @classmethod
    def build(
        cls, papers: Sequence[PaperRef], passages: Mapping[int, Sequence[PassageLike]]
    ) -> "Context":
        shown = [p for p in papers if passages.get(p.id)]
        by_key: dict[str, PassageLike] = {}
        for n, paper in enumerate(shown, 1):
            for p in passages[paper.id]:
                by_key[f"{n}:{p.label}"] = p
        return cls(shown, by_key)

    def number(self, key: str) -> int | None:
        head = key.split(":", 1)[0]
        return int(head) if head.isdigit() and 1 <= int(head) <= len(self.papers) else None

    def message(self, question: str) -> str:
        lines = [f"Question: {question}", "", "Papers and passages:"]
        for n, paper in enumerate(self.papers, 1):
            lines += ["", paper.header(n)]
            section = None
            for key, p in self.passages.items():
                if self.number(key) != n:
                    continue
                if p.section != section and p.section:
                    lines.append(f"  ({p.section})")
                section = p.section
                lines.append(f"  [{key}] {p.text}")
        return "\n".join(lines)


@dataclass
class CheckedCitation:
    paper_id: int | None
    passage_id: int | None
    label: str
    page: int | None
    quote: str
    score: float
    verified: bool

    def to_json(self) -> dict[str, Any]:
        return {
            "paper_id": self.paper_id,
            "passage_id": self.passage_id,
            "label": self.label,
            "page": self.page,
            "quote": self.quote,
            "score": self.score,
            "verified": self.verified,
        }


@dataclass
class Statement:
    text: str
    citations: list[CheckedCitation]
    problems: list[str] = field(default_factory=list)

    @property
    def verified(self) -> bool:
        return not self.problems

    def to_json(self) -> dict[str, Any]:
        return {
            "text": self.text,
            "citations": [c.to_json() for c in self.citations],
            "verified": self.verified,
            "problems": self.problems,
        }


def check_statement(s: StatementIn, ctx: Context) -> Statement:
    """Check one statement's citations and numbers against the passages that were shown."""
    checks: list[CheckedCitation] = []
    problems: list[str] = []
    cited = [ctx.passages[c.passage] for c in s.citations if c.passage in ctx.passages]
    for c in s.citations:
        p = ctx.passages.get(c.passage)
        if p is None:
            problems.append(f"{c.passage} is not one of the passages shown")
            continue
        score = quote_score(c.quote, p.text)
        if score < 1.0:
            joined = _adjacent_text(p, cited)  # a quote may run into the next cited passage
            if joined is not None:
                score = max(score, quote_score(c.quote, joined))
        verified = score >= FUZZY_THRESHOLD
        if not verified:
            problems.append(f'the quote "{c.quote[:120]}" is not in {c.passage}')
        checks.append(
            CheckedCitation(p.paper_id, p.id, c.passage, p.page, c.quote, score, verified)
        )
    pool = collect_numbers([ctx.passages[c.label].text for c in checks if c.verified])
    pool += [float(p.year) for p in ctx.papers if p.year]  # "Okafor et al. (2023)" is fine
    unsupported = [c.text for c in extract_claims(s.text) if not supported(c, pool)]
    if unsupported:
        problems.append(
            "these numbers are not in the cited passages: " + ", ".join(dict.fromkeys(unsupported))
        )
    if not s.citations and _looks_factual(s.text):
        problems.append("this statement has no citation")
    return Statement(s.text.strip(), checks, problems)


def _looks_factual(text: str) -> bool:
    """Uncited statements may only link cited ones; a long one, or one naming a paper, is
    treated as a claim that needs a citation. Numbers are caught by the number check."""
    return len(text) > 220 or bool(re.search(r"\bet al\b|\(\d{4}\)", text))


def _adjacent_text(p: PassageLike, cited: Sequence[PassageLike]) -> str | None:
    same = {c.ordinal: c for c in cited if c.paper_id == p.paper_id}
    run = [p]
    o = p.ordinal - 1
    while o in same:
        run.insert(0, same[o])
        o -= 1
    o = p.ordinal + 1
    while o in same:
        run.append(same[o])
        o += 1
    return " ".join(x.text for x in run) if len(run) > 1 else None


@dataclass
class Answer:
    kind: str  # answer | not_found
    statements: list[Statement]
    reason: str | None = None
    retried: bool = False
    input_tokens: int = 0
    output_tokens: int = 0
    cost_usd: Decimal = Decimal(0)
    calls: int = 0

    def count(self, result: Any) -> None:
        self.calls += 1
        self.input_tokens += result.input_tokens
        self.output_tokens += result.output_tokens
        self.cost_usd += result.cost_usd

    @property
    def text(self) -> str:
        """Plain text, for the conversation history and the chat title."""
        if self.kind == "not_found":
            return self.reason or "The papers do not answer this."
        return " ".join(s.text for s in self.statements)

    def cited_papers(self) -> list[int]:
        """Paper ids in the order they are first cited, which is how the answer numbers them."""
        out: list[int] = []
        for s in self.statements:
            for c in s.citations:
                if c.paper_id is not None and c.paper_id not in out:
                    out.append(c.paper_id)
        return out


async def answer(
    client: LLMClient,
    question: str,
    ctx: Context,
    *,
    history: Sequence[tuple[str, str]] = (),
    project_id: int | None = None,
) -> Answer:
    """Ask the LLM, check every statement, and send failing ones back once."""
    messages: list[dict[str, str]] = [
        {"role": "system", "content": PROMPT.read_text(encoding="utf-8")}
    ]
    for q, a in list(history)[-HISTORY_TURNS:]:
        messages += [
            {"role": "user", "content": f"Earlier question: {q}"},
            {"role": "assistant", "content": a[:HISTORY_CHARS]},
        ]
    messages.append({"role": "user", "content": ctx.message(question)})

    out = Answer("answer", [])
    reply = await _call(client, messages, project_id)
    out.count(reply)
    parsed: AnswerIn = reply.parsed
    checked = [check_statement(s, ctx) for s in parsed.statements]
    if parsed.answered and any(s.problems for s in checked):
        out.retried = True
        fix = "\n".join(
            f"- Statement {i}: " + "; ".join(s.problems)
            for i, s in enumerate(checked, 1)
            if s.problems
        )
        retry = [
            *messages,
            {"role": "assistant", "content": reply.text},
            {
                "role": "user",
                "content": "Some statements failed the citation check:\n"
                f"{fix}\n\nReply with the whole answer again, fixed: copy quotes exactly from "
                "the cited passage, cite a passage for every number, and drop any claim the "
                "passages do not support.",
            },
        ]
        try:
            again = await _call(client, retry, project_id)
            out.count(again)
            second = [check_statement(s, ctx) for s in again.parsed.statements]
            # Keep the second answer if it is no worse.
            if again.parsed.answered and sum(bool(s.problems) for s in second) <= sum(
                bool(s.problems) for s in checked
            ):
                parsed, checked = again.parsed, second
        except Exception as exc:  # keep the first answer, marked unverified
            log.warning("paper chat retry failed: %s", exc)

    if not parsed.answered or not checked:
        out.kind = "not_found"
        out.reason = (parsed.reason or "").strip() or "The passages found do not answer this."
        return out
    out.statements = checked
    return out


async def _call(client: LLMClient, messages: list[dict[str, str]], project_id: int | None) -> Any:
    return await client.complete_structured(
        messages,
        AnswerIn,
        step="paper_chat",
        prompt_version=PAPER_CHAT_VERSION,
        project_id=project_id,
    )
