"""Ask each paper (paper chat, version 2): one question put to every chosen paper in turn.

Unlike a paper chat answer, which reads only the passages a search finds, a sweep reads each
paper on its own, so every paper gets an answer, or "not reported". Each paper's answer comes
from the review extraction (`review.extract.extract`) with the question as a one-off column,
so its citations are checked the same way as a table cell's, with one retry.

Before running, `estimate` says how many papers the AI will read and roughly how many tokens
that takes. Values already in a review table column can be reused instead of asking again
(`reusable` and `reuse`), and the answers can later be added to a table as a column.
"""

import dataclasses
from collections.abc import Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import Any, Literal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from api.db.models import (
    PaperSweepAnswer,
    Passage,
    ReviewCell,
    ReviewTable,
)
from api.llm.pricing import cost_usd
from api.review.extract import LONG_PAPER_CHARS, PROMPT
from api.review.templates import TemplateColumn
from api.semantic.column_retrieval import words

AnswerKind = Literal["text", "number", "list", "yes_no"]
ANSWER_KEY = "answer"
CHARS_PER_TOKEN = 4
OUTPUT_TOKENS = 400  # per paper: one short answer with its citations
RETRY_SHARE = 0.25  # share of papers whose answer is sent back once, for the "up to" figure
MAX_SUGGESTIONS = 3
REUSABLE = ("done", "not_found")  # table cells whose value can stand for an answer
FINISHED = ("done", "not_found", "unverified", "failed", "cancelled")

_KIND_HINT = {
    "text": "Answer in one or two short sentences.",
    "number": "Answer with a single number.",
    "list": "Answer with a list of short items.",
    "yes_no": "Answer Yes or No.",
}


def question_column(question: str, kind: AnswerKind) -> TemplateColumn:
    """The question as a review column, so extraction can answer it for one paper."""
    label = question.strip()
    if len(label) > 120:
        label = label[:119] + "…"
    return TemplateColumn(
        key=ANSWER_KEY,
        label=label,
        instructions=f"{question.strip()}\n{_KIND_HINT[kind]}",
        kind="category" if kind == "yes_no" else kind,
        options=["Yes", "No"] if kind == "yes_no" else [],
    )


# --- estimate --------------------------------------------------------------------------------


@dataclass(frozen=True)
class Estimate:
    papers: int  # chosen papers that have been read
    reused: int  # answered from the table column
    ask: int  # papers the AI reads
    input_tokens: int
    output_tokens: int
    model: str | None
    cost_usd: Decimal | None  # None when the model's price is not configured
    max_cost_usd: Decimal | None  # with every likely retry

    def to_json(self) -> dict[str, Any]:
        out = dataclasses.asdict(self)
        for k in ("cost_usd", "max_cost_usd"):
            out[k] = None if out[k] is None else str(out[k])
        return out


def estimate(
    chars_by_paper: dict[int, int],
    ask: Sequence[int],
    reused: int,
    *,
    model: str | None,
    prices: dict[str, tuple[float, float]],
    column: TemplateColumn,
) -> Estimate:
    """Tokens the papers in `ask` take: each paper's passages (capped like extraction caps long
    papers), the prompt and the question; plus a short answer each."""
    overhead = len(PROMPT.read_text(encoding="utf-8")) + len(column.instructions) + 400
    chars = sum(min(chars_by_paper.get(pid, 0), LONG_PAPER_CHARS) + overhead for pid in ask)
    input_tokens = chars // CHARS_PER_TOKEN
    output_tokens = OUTPUT_TOKENS * len(ask)
    cost = max_cost = None
    if model and model in prices:
        cost = cost_usd(prices, model, input_tokens, output_tokens)
        # A retry sends the conversation again plus the fix.
        retry_in = int(input_tokens * RETRY_SHARE * 1.1)
        retry_out = int(output_tokens * RETRY_SHARE)
        max_cost = cost + cost_usd(prices, model, retry_in, retry_out)
    return Estimate(
        papers=len(ask) + reused,
        reused=reused,
        ask=len(ask),
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        model=model,
        cost_usd=cost,
        max_cost_usd=max_cost,
    )


async def passage_chars(session: AsyncSession, paper_ids: Sequence[int]) -> dict[int, int]:
    if not paper_ids:
        return {}
    rows = await session.execute(
        select(Passage.paper_id, func.coalesce(func.sum(func.length(Passage.text)), 0))
        .where(Passage.paper_id.in_(list(paper_ids)), Passage.kind != "reference")
        .group_by(Passage.paper_id)
    )
    return {pid: int(n) for pid, n in rows.all()}


# --- reusing a table column ------------------------------------------------------------------


@dataclass(frozen=True)
class Reusable:
    table_id: int
    table: str
    column_key: str
    label: str
    filled: int  # chosen papers with a value (or "not found") in this column
    score: int  # words shared with the question

    def to_json(self) -> dict[str, Any]:
        return dataclasses.asdict(self)


async def reusable(
    session: AsyncSession, project_id: int, question: str, paper_ids: Sequence[int]
) -> list[Reusable]:
    """Table columns that may already answer the question: those sharing words with it, with
    how many of the chosen papers they have a value for. Best first."""
    query = words(question)
    tables = (
        await session.scalars(
            select(ReviewTable).where(ReviewTable.project_id == project_id).order_by(ReviewTable.id)
        )
    ).all()
    found: list[tuple[int, ReviewTable, TemplateColumn]] = []
    for t in tables:
        for raw in t.columns_json:
            c = TemplateColumn.model_validate(raw)
            if c.metadata is not None:
                continue  # title, authors, year: not answers to a question
            score = 2 * len(query & words(c.label)) + len(query & words(c.instructions))
            if score >= 2:
                found.append((score, t, c))
    found.sort(key=lambda x: -x[0])
    out: list[Reusable] = []
    for score, t, c in found[:MAX_SUGGESTIONS]:
        filled = await session.scalar(
            select(func.count(ReviewCell.id)).where(
                ReviewCell.table_id == t.id,
                ReviewCell.column_key == c.key,
                ReviewCell.paper_id.in_(list(paper_ids)),
                ReviewCell.status.in_(REUSABLE),
            )
        )
        out.append(Reusable(t.id, t.name, c.key, c.label, int(filled or 0), score))
    return [r for r in out if r.filled > 0]


async def table_values(
    session: AsyncSession, table_id: int, column_key: str, paper_ids: Sequence[int]
) -> dict[int, ReviewCell]:
    """The column's cells that can stand for an answer, by paper."""
    cells = await session.scalars(
        select(ReviewCell).where(
            ReviewCell.table_id == table_id,
            ReviewCell.column_key == column_key,
            ReviewCell.paper_id.in_(list(paper_ids)),
            ReviewCell.status.in_(REUSABLE),
        )
    )
    return {c.paper_id: c for c in cells}


def answer_from_cell(answer: PaperSweepAnswer, cell: ReviewCell) -> None:
    answer.status = cell.status
    answer.source = "table"
    answer.value_json = cell.value_json
    answer.citations_json = cell.citations_json
    answer.confidence = cell.confidence
    answer.note = cell.note
