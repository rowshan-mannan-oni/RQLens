"""Ask each paper (paper chat, version 2): estimate, run, follow, cancel, and add the answers
to a review table as a column. See papers/sweep.py.

A sweep lives in a paper chat: the question is a user message and the answers an assistant
message of kind "sweep". Each paper is answered by an arq job (`sweep_paper`); the browser
polls GET /{sweep_id} until every answer is in.
"""

from typing import Any

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from api.auth import CurrentUser
from api.config import get_settings
from api.db.models import Chat, Message, PaperSweep, PaperSweepAnswer, ReviewCell, ReviewTable, User
from api.limits import enforce_ai_budget
from api.llm.project import project_llm
from api.papers import retrieval
from api.papers.sweep import (
    FINISHED,
    AnswerKind,
    answer_from_cell,
    estimate,
    passage_chars,
    question_column,
    reusable,
    table_values,
)
from api.review.jobs import table_columns
from api.review.templates import TemplateColumn, slug
from api.routes.chat_access import visible_chat
from api.routes.deps import OwnedProject, Queue, Session

router = APIRouter(
    prefix="/projects/{project_id}/paper-chats/{chat_id}/sweeps", tags=["paper chat"]
)

NEW_CHAT_TITLE = "New chat"
MAX_SCOPE = 5000
MAX_COLUMNS = 60


class ReuseIn(BaseModel):
    table_id: int
    column_key: str = Field(max_length=64)


class SweepIn(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    kind: AnswerKind = "text"
    # None: every ready paper of the project. Otherwise only these (the ready ones among them).
    paper_ids: list[int] | None = Field(default=None, max_length=MAX_SCOPE)
    reuse: ReuseIn | None = None


class EstimateOut(BaseModel):
    estimate: dict[str, Any]
    suggestions: list[dict[str, Any]]  # table columns that may already answer the question
    configured: bool  # an AI model is set up for the project
    message: str | None = None  # why it cannot run, if it cannot


class AnswerOut(BaseModel):
    paper_id: int
    status: str
    source: str | None
    value: Any
    citations: list[dict[str, Any]]
    confidence: str | None
    note: str | None


class SweepOut(BaseModel):
    id: int
    message_id: int
    question: str
    column: dict[str, Any]
    reuse: dict[str, Any] | None
    estimate: dict[str, Any] | None
    counts: dict[str, int]  # answers by status
    finished: bool
    usage: dict[str, Any]
    answers: list[AnswerOut]


class ColumnIn(BaseModel):
    table_id: int
    label: str | None = Field(default=None, max_length=120)


class ColumnOut(BaseModel):
    table_id: int
    column_key: str
    filled: int


async def _chat(session: AsyncSession, project_id: int, chat_id: int, user: User) -> Chat:
    return await visible_chat(session, chat_id, project_id, "papers", user)


async def _plan(
    session: AsyncSession, project_id: int, body: SweepIn
) -> tuple[list[int], dict[int, ReviewCell], dict[str, Any] | None]:
    """The papers to answer, the table cells to reuse, and what was reused."""
    papers = await retrieval.ready_papers(session, project_id, body.paper_ids)
    if not papers:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "None of the chosen papers is ready. Upload papers, or wait until they are read.",
        )
    ids = [p.id for p in papers]
    cells: dict[int, ReviewCell] = {}
    reuse: dict[str, Any] | None = None
    if body.reuse is not None:
        table = await session.get(ReviewTable, body.reuse.table_id)
        if table is None or table.project_id != project_id:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Table not found")
        column = next((c for c in table_columns(table) if c.key == body.reuse.column_key), None)
        if column is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Column not found")
        cells = await table_values(session, table.id, column.key, ids)
        reuse = {
            "table_id": table.id,
            "table": table.name,
            "column_key": column.key,
            "label": column.label,
        }
    return ids, cells, reuse


async def _estimate(
    session: AsyncSession, project_id: int, body: SweepIn
) -> tuple[EstimateOut, list[int], dict[int, ReviewCell], dict[str, Any] | None]:
    ids, cells, reuse = await _plan(session, project_id, body)
    ask = [pid for pid in ids if pid not in cells]
    client, no_llm = await project_llm(session, project_id)
    column = question_column(body.question, body.kind)
    est = estimate(
        await passage_chars(session, ask),
        ask,
        len(cells),
        model=client.model if client else None,
        prices=get_settings().llm_prices,
        column=column,
    )
    suggestions = await reusable(session, project_id, body.question, ids)
    out = EstimateOut(
        estimate=est.to_json(),
        suggestions=[s.to_json() for s in suggestions],
        configured=client is not None,
        message=no_llm if client is None and ask else None,
    )
    return out, ask, cells, reuse


@router.post("/estimate")
async def estimate_sweep(
    chat_id: int, body: SweepIn, project: OwnedProject, user: CurrentUser, session: Session
) -> EstimateOut:
    """What a sweep would do, before it runs: papers, reused answers, tokens and cost."""
    await _chat(session, project.id, chat_id, user)
    out, *_ = await _estimate(session, project.id, body)
    return out


@router.post("", status_code=status.HTTP_201_CREATED)
async def start_sweep(
    chat_id: int,
    body: SweepIn,
    project: OwnedProject,
    user: CurrentUser,
    session: Session,
    queue: Queue,
) -> SweepOut:
    chat = await _chat(session, project.id, chat_id, user)
    out, ask, cells, reuse = await _estimate(session, project.id, body)
    if ask:
        if out.message:
            raise HTTPException(status.HTTP_409_CONFLICT, out.message)
        await enforce_ai_budget(session, project.user_id)

    question = body.question.strip()
    if chat.title == NEW_CHAT_TITLE:
        chat.title = question if len(question) <= 80 else question[:79] + "…"
    ids = [*cells, *ask]
    scope = {"count": len(ids), "paper_ids": ids if body.paper_ids is not None else None}
    session.add(
        Message(
            chat_id=chat.id,
            role="user",
            content=question,
            trace_json={"scope": scope, "mode": "each"},
            user_id=user.id,
        )
    )
    reply = Message(chat_id=chat.id, role="assistant", content="", trace_json={"kind": "sweep"})
    session.add(reply)
    await session.flush()
    sweep = PaperSweep(
        project_id=project.id,
        message_id=reply.id,
        question=question,
        column_json=question_column(question, body.kind).model_dump(),
        reuse_json=reuse,
        estimate_json=out.estimate,
        created_by=user.id,
    )
    session.add(sweep)
    await session.flush()
    reply.trace_json = {"kind": "sweep", "sweep_id": sweep.id}
    queued: list[PaperSweepAnswer] = []
    for pid in sorted(ids):
        answer = PaperSweepAnswer(sweep_id=sweep.id, paper_id=pid)
        if pid in cells:
            answer_from_cell(answer, cells[pid])
        else:
            queued.append(answer)
        session.add(answer)
    await session.commit()
    for a in queued:
        await queue.enqueue_job("sweep_paper", a.id)
    return await sweep_out(session, sweep)


async def _sweep(
    session: AsyncSession, project_id: int, chat_id: int, sweep_id: int, user: User
) -> PaperSweep:
    await _chat(session, project_id, chat_id, user)
    sweep = await session.get(PaperSweep, sweep_id)
    message = await session.get(Message, sweep.message_id) if sweep else None
    if sweep is None or sweep.project_id != project_id or message is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    if message.chat_id != chat_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    return sweep


@router.get("/{sweep_id}")
async def get_sweep(
    chat_id: int, sweep_id: int, project: OwnedProject, user: CurrentUser, session: Session
) -> SweepOut:
    return await sweep_out(session, await _sweep(session, project.id, chat_id, sweep_id, user))


@router.post("/{sweep_id}/cancel")
async def cancel_sweep(
    chat_id: int, sweep_id: int, project: OwnedProject, user: CurrentUser, session: Session
) -> SweepOut:
    """Stop asking: papers not yet started are skipped; those being read still finish."""
    sweep = await _sweep(session, project.id, chat_id, sweep_id, user)
    await session.execute(
        update(PaperSweepAnswer)
        .where(PaperSweepAnswer.sweep_id == sweep.id, PaperSweepAnswer.status == "queued")
        .values(status="cancelled", note="Stopped before this paper was read.")
    )
    await session.commit()
    return await sweep_out(session, sweep)


@router.post("/{sweep_id}/column", status_code=status.HTTP_201_CREATED)
async def add_as_column(
    chat_id: int,
    sweep_id: int,
    body: ColumnIn,
    project: OwnedProject,
    user: CurrentUser,
    session: Session,
) -> ColumnOut:
    """Add the answers to a review table as a new column, with their citations. Papers
    without an answer get an empty cell; the column can be filled or re-run like any other."""
    sweep = await _sweep(session, project.id, chat_id, sweep_id, user)
    table = await session.get(ReviewTable, body.table_id)
    if table is None or table.project_id != project.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Table not found")
    columns = table_columns(table)
    if len(columns) >= MAX_COLUMNS:
        raise HTTPException(status.HTTP_409_CONFLICT, f"A table has at most {MAX_COLUMNS} columns")
    template = TemplateColumn.model_validate(sweep.column_json)
    label = (body.label or "").strip() or template.label
    taken = {c.key for c in columns}
    base = key = slug(label)
    n = 2
    while key in taken:
        key, n = f"{base[:60]}_{n}", n + 1
    column = template.model_copy(update={"key": key, "label": label[:120]})
    table.columns_json = [*(c.model_dump() for c in columns), column.model_dump()]

    answers = (
        await session.scalars(select(PaperSweepAnswer).where(PaperSweepAnswer.sweep_id == sweep.id))
    ).all()
    # Reused answers keep where their value came from (typed in, the PDF or the AI) and who
    # set it; the AI's answers are the user's request, like "Fill with AI".
    origin: dict[int, ReviewCell] = {}
    if sweep.reuse_json:
        origin = await table_values(
            session,
            int(sweep.reuse_json["table_id"]),
            str(sweep.reuse_json["column_key"]),
            [a.paper_id for a in answers],
        )
    filled = 0
    for a in answers:
        if a.status not in ("done", "not_found", "unverified"):
            continue
        filled += 1
        from_table = origin.get(a.paper_id) if a.source == "table" else None
        if from_table is not None:
            source, by, ai = from_table.source, from_table.updated_by, from_table.ai_json
        else:
            source = a.source if a.source in ("llm", "metadata") else "llm"
            by = user.id
            ai = {
                "column_key": key,
                "status": a.status,
                "value": a.value_json,
                "source": source,
                "citations": a.citations_json or [],
                "confidence": a.confidence,
                "note": a.note,
            }
        session.add(
            ReviewCell(
                table_id=table.id,
                paper_id=a.paper_id,
                column_key=key,
                status=a.status,
                value_json=a.value_json,
                source=source,
                citations_json=a.citations_json or [],
                confidence=a.confidence,
                note=a.note,
                ai_json=ai,
                updated_by=by,
            )
        )
    await session.commit()
    return ColumnOut(table_id=table.id, column_key=key, filled=filled)


async def sweep_out(session: AsyncSession, sweep: PaperSweep) -> SweepOut:
    answers = (
        await session.scalars(
            select(PaperSweepAnswer)
            .where(PaperSweepAnswer.sweep_id == sweep.id)
            .order_by(PaperSweepAnswer.paper_id)
        )
    ).all()
    counts: dict[str, int] = {}
    calls = tokens = 0
    cost = 0.0
    for a in answers:
        counts[a.status] = counts.get(a.status, 0) + 1
        u = a.usage_json or {}
        calls += int(u.get("llm_calls") or 0)
        tokens += int(u.get("input_tokens") or 0) + int(u.get("output_tokens") or 0)
        cost += float(u.get("cost_usd") or 0)
    return SweepOut(
        id=sweep.id,
        message_id=sweep.message_id,
        question=sweep.question,
        column=sweep.column_json,
        reuse=sweep.reuse_json,
        estimate=sweep.estimate_json,
        counts=counts,
        finished=all(a.status in FINISHED for a in answers),
        usage={"llm_calls": calls, "tokens": tokens, "cost_usd": f"{cost:.6f}"},
        answers=[
            AnswerOut(
                paper_id=a.paper_id,
                status=a.status,
                source=a.source,
                value=a.value_json,
                citations=a.citations_json or [],
                confidence=a.confidence,
                note=a.note,
            )
            for a in answers
        ],
    )


async def sweeps_by_message(session: AsyncSession, message_ids: list[int]) -> dict[int, SweepOut]:
    if not message_ids:
        return {}
    sweeps = await session.scalars(select(PaperSweep).where(PaperSweep.message_id.in_(message_ids)))
    return {s.message_id: await sweep_out(session, s) for s in sweeps}
