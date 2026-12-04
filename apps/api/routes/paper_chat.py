"""Paper chat: ask questions of a project's papers; answers cite sentences, checked.

Chats are stored like data chats (`chats` with kind "papers", `messages`). A question is
answered in a background task that saves the answer itself; progress is streamed to the
browser as server-sent events, as in routes/chat.py.

Scope: all ready papers, or the ids the browser sends (e.g. the papers matching the literature
search, or one paper). The search finds the passages; the LLM answers from them only.
"""

import asyncio
import json
import logging
from collections.abc import AsyncIterator, Sequence
from datetime import date, datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Query, status
from fastapi.responses import Response, StreamingResponse
from openai import APIStatusError, RateLimitError
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from api.agent.loop import _rate_limited, retry_after
from api.auth import CurrentUser
from api.db.models import Message, Paper
from api.db.session import get_sessionmaker
from api.limits import WithinAIBudget
from api.llm.client import LLMClient
from api.llm.project import project_llm
from api.papers import chat_export, retrieval
from api.papers.chat import Context, PaperRef, answer
from api.report.pdf import to_pdf
from api.review.export import MEDIA, slug, to_bibtex
from api.routes.chat_access import (
    ChatOut,
    ChatPatch,
    askers,
    chat_out,
    list_visible,
    new_chat,
    patch_chat,
    require_manage,
    visible_chat,
)
from api.routes.deps import OwnedProject, Session
from api.routes.paper_sweeps import SweepOut, sweeps_by_message
from api.routes.papers import PaperOut

router = APIRouter(prefix="/projects/{project_id}/paper-chats", tags=["paper chat"])
log = logging.getLogger(__name__)

NEW_CHAT_TITLE = "New chat"
MAX_SCOPE = 5000
EMBED_AT_ASK = 4000  # chunks embedded while a question waits; the rest are found by words
MIN_HITS = 6  # fewer search hits than this: also read each paper's abstract
FOLLOW_UP_WORDS = 8  # a shorter question is searched together with the previous one
_running: set[asyncio.Task[None]] = set()

Event = dict[str, Any]


class ChatIn(BaseModel):
    title: str | None = Field(default=None, max_length=300)


class QuestionIn(BaseModel):
    content: str = Field(min_length=1, max_length=4000)
    # None: every ready paper of the project. Otherwise only these (the ready ones among them).
    paper_ids: list[int] | None = Field(default=None, max_length=MAX_SCOPE)


class MessageOut(BaseModel):
    id: int
    role: str
    content: str
    created_at: datetime
    kind: str | None = None  # answer | not_found | error | pending (assistant)
    statements: list[dict[str, Any]] = []
    reason: str | None = None
    sources: list[int] = []  # cited paper ids, in the order the answer numbers them
    scope: dict[str, Any] | None = None  # user messages: {count, paper_ids}
    retrieval: dict[str, Any] | None = None
    usage: dict[str, Any] | None = None
    mode: str | None = None  # user messages: "each" when asked of each paper in turn
    sweep: SweepOut | None = None  # assistant messages of kind "sweep": one answer per paper
    asked_by: str | None = None  # user messages someone else asked (shared chats)


class ChatDetail(BaseModel):
    chat: ChatOut
    messages: list[MessageOut]


class PassageHit(BaseModel):
    paper_id: int
    passage_id: int
    label: str
    page: int
    section: str | None
    text: str


class SearchOut(BaseModel):
    mode: str
    papers: int
    passages: list[PassageHit]


@router.get("")
async def list_chats(project: OwnedProject, user: CurrentUser, session: Session) -> list[ChatOut]:
    """The user's own chats and those shared with the project."""
    return await list_visible(session, project, "papers", user)


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_chat(
    body: ChatIn, project: OwnedProject, user: CurrentUser, session: Session
) -> ChatOut:
    chat = new_chat(project, user, "papers", (body.title or "").strip() or NEW_CHAT_TITLE)
    session.add(chat)
    await session.commit()
    await session.refresh(chat)
    return await chat_out(session, chat, project, user)


@router.get("/search")
async def search_passages(
    project: OwnedProject,
    session: Session,
    q: Annotated[str, Query(min_length=1, max_length=500)],
    paper_ids: Annotated[list[int] | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=60)] = 20,
) -> SearchOut:
    """Passages matching the words of `q`, without AI (full-text search only)."""
    papers = await retrieval.ready_papers(session, project.id, paper_ids)
    ids = [p.id for p in papers]
    await retrieval.ensure_chunks(session, ids)
    result = await retrieval.search(session, ids, q, limit=limit)
    by_paper = await retrieval.passages_for(session, result.hits)
    order = {h.chunk_id: i for i, h in enumerate(result.hits)}
    hits = sorted(
        (
            (min(order[h.chunk_id] for h in result.hits if h.paper_id == pid), p)
            for pid, passages in by_paper.items()
            for p in passages
        ),
        key=lambda x: (x[0], x[1].ordinal),
    )
    return SearchOut(
        mode=result.mode,
        papers=len(ids),
        passages=[
            PassageHit(
                paper_id=p.paper_id,
                passage_id=p.id,
                label=p.label,
                page=p.page,
                section=p.section,
                text=p.text,
            )
            for _, p in hits
        ],
    )


@router.get("/{chat_id}")
async def get_chat(
    chat_id: int, project: OwnedProject, user: CurrentUser, session: Session
) -> ChatDetail:
    chat = await visible_chat(session, chat_id, project.id, "papers", user)
    messages = (
        await session.scalars(
            select(Message).where(Message.chat_id == chat.id).order_by(Message.id)
        )
    ).all()
    sweeps = await sweeps_by_message(
        session, [m.id for m in messages if (m.trace_json or {}).get("kind") == "sweep"]
    )
    asked_by = await askers(session, messages, user)
    return ChatDetail(
        chat=await chat_out(session, chat, project, user),
        messages=[_message_out(m, sweeps.get(m.id), asked_by.get(m.id)) for m in messages],
    )


@router.patch("/{chat_id}")
async def update_chat(
    chat_id: int, body: ChatPatch, project: OwnedProject, user: CurrentUser, session: Session
) -> ChatOut:
    """Rename a chat, or share it with the project (or make it private again)."""
    chat = await visible_chat(session, chat_id, project.id, "papers", user)
    return await patch_chat(session, chat, body, project, user)


@router.get("/{chat_id}/export")
async def export_chat(
    chat_id: int,
    project: OwnedProject,
    user: CurrentUser,
    session: Session,
    format: Literal["md", "pdf", "bib"] = "md",
    message_id: int | None = None,
) -> Response:
    """The chat, or one answer (`message_id`, the answer's id), with its references:
    Markdown, PDF, or BibTeX of the papers it cites."""
    detail = await get_chat(chat_id, project, user, session)
    pairs = chat_export.turns([m.model_dump() for m in detail.messages], message_id)
    if not pairs:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No answer to export")
    cited = chat_export.cited_ids(pairs)
    rows = (await session.scalars(select(Paper).where(Paper.id.in_(cited)))).all() if cited else []
    papers = {p.id: PaperOut.model_validate(p).model_dump() for p in rows}
    title = pairs[0][0]["content"] if message_id is not None else detail.chat.title
    text, order = chat_export.render_markdown(title, pairs, papers, date.today())
    name = slug(title)[:60] or "paper-chat"
    if format == "bib":
        body: bytes = to_bibtex([papers[i] for i in order if i in papers]).encode()
        media = MEDIA["bib"]
    elif format == "pdf":
        body = await asyncio.to_thread(to_pdf, text, title, "RQ Lens paper chat")
        media = "application/pdf"
    else:
        body, media = text.encode(), MEDIA["md"]
    return Response(
        body,
        media_type=media,
        headers={"Content-Disposition": f'attachment; filename="{name}.{format}"'},
    )


@router.delete("/{chat_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_chat(
    chat_id: int, project: OwnedProject, user: CurrentUser, session: Session
) -> None:
    chat = await visible_chat(session, chat_id, project.id, "papers", user)
    require_manage(chat, project, user)
    await session.delete(chat)
    await session.commit()


@router.post("/{chat_id}/messages")
async def ask(
    chat_id: int,
    body: QuestionIn,
    project: OwnedProject,
    user: CurrentUser,
    session: Session,
    _: WithinAIBudget,
) -> StreamingResponse:
    chat = await visible_chat(session, chat_id, project.id, "papers", user)
    papers = await retrieval.ready_papers(session, project.id, body.paper_ids)
    if not papers:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "None of the chosen papers is ready. Upload papers, or wait until they are read."
            if body.paper_ids is not None
            else "Upload papers before asking questions about them.",
        )
    client, no_llm = await project_llm(session, project.id)
    if client is None:
        raise HTTPException(status.HTTP_409_CONFLICT, no_llm)

    history = await _history(session, chat.id)
    question = body.content.strip()
    if chat.title == NEW_CHAT_TITLE:
        chat.title = question if len(question) <= 80 else question[:79] + "…"
    scope = {
        "count": len(papers),
        "paper_ids": [p.id for p in papers] if body.paper_ids is not None else None,
    }
    user_message = Message(
        chat_id=chat.id,
        role="user",
        content=question,
        trace_json={"scope": scope},
        user_id=user.id,
    )
    reply = Message(chat_id=chat.id, role="assistant", content="", trace_json={"kind": "pending"})
    session.add_all([user_message, reply])
    await session.commit()

    events: asyncio.Queue[Event | None] = asyncio.Queue()
    task = asyncio.create_task(
        _answer(
            project.id,
            client,
            question,
            [p.id for p in papers],
            history,
            reply.id,
            events,
        )
    )
    _running.add(task)
    task.add_done_callback(_running.discard)

    async def stream() -> AsyncIterator[str]:
        yield _sse({"type": "accepted", "user_message_id": user_message.id, "id": reply.id})
        while (event := await events.get()) is not None:
            yield _sse(event)

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


async def _history(session: AsyncSession, chat_id: int) -> list[tuple[str, str]]:
    """Earlier (question, answer) pairs that were answered."""
    messages = (
        await session.scalars(
            select(Message).where(Message.chat_id == chat_id).order_by(Message.id)
        )
    ).all()
    pairs: list[tuple[str, str]] = []
    question: str | None = None
    for m in messages:
        if m.role == "user":
            question = m.content
        elif question is not None and (m.trace_json or {}).get("kind") in ("answer", "not_found"):
            pairs.append((question, m.content))
            question = None
    return pairs


async def _answer(
    project_id: int,
    client: LLMClient,
    question: str,
    paper_ids: list[int],
    history: list[tuple[str, str]],
    message_id: int,
    events: asyncio.Queue[Event | None],
) -> None:
    def status_event(text: str) -> None:
        events.put_nowait({"type": "status", "text": text})

    trace: dict[str, Any] = {"kind": "error"}
    content = ""
    async with get_sessionmaker()() as session:
        try:
            n = len(paper_ids)
            status_event(f"Searching {n} paper{'' if n == 1 else 's'}")
            await retrieval.ensure_chunks(session, paper_ids)

            query = question
            if history and len(question.split()) < FOLLOW_UP_WORDS:
                query = f"{history[-1][0]} {question}"  # "and in adults?" needs the topic
            vector = None
            if client.embedding_model:
                try:
                    embedded = await retrieval.embed_chunks(
                        session, client, project_id, paper_ids, limit=EMBED_AT_ASK
                    )
                    if embedded:
                        log.info("paper chat embedded %s chunks at ask time", embedded)
                    vector = (
                        await client.embed([query], step="paper_chat_query", project_id=project_id)
                    )[0]
                except Exception as exc:  # the provider may not offer embeddings; words work
                    await session.rollback()
                    log.warning("paper chat embeddings unavailable: %s", exc)
            result = await retrieval.search(
                session,
                paper_ids,
                query,
                query_vector=vector,
                embedding_model=client.embedding_model if vector is not None else None,
            )
            hits = list(result.hits)
            if len(hits) < MIN_HITS:
                hits += (
                    await retrieval.opening_chunks(
                        session, paper_ids, skip={h.chunk_id for h in hits}
                    )
                )[: 24 - len(hits)]
            by_paper = await retrieval.passages_for(session, hits)
            papers = await _paper_refs(session, _best_first(hits))
            ctx = Context.build(papers, by_paper)
            trace["retrieval"] = {
                **retrieval.describe(result),
                "chunks": len(hits),
                "passages": len(ctx.passages),
                "papers": len(ctx.papers),
            }
            if not ctx.passages:
                trace.update(kind="not_found", reason="No passage in these papers matches.")
                content = trace["reason"]
                return
            status_event(
                f"Reading {len(ctx.passages)} passages from {len(ctx.papers)} "
                f"paper{'' if len(ctx.papers) == 1 else 's'}"
            )
            out = await answer(client, question, ctx, history=history, project_id=project_id)
            content = out.text
            trace.update(
                kind=out.kind,
                statements=[s.to_json() for s in out.statements],
                reason=out.reason,
                sources=out.cited_papers(),
                retried=out.retried,
                usage={
                    "calls": out.calls,
                    "input_tokens": out.input_tokens,
                    "output_tokens": out.output_tokens,
                    "cost_usd": float(out.cost_usd),
                },
            )
        except Exception as exc:
            log.exception("paper chat failed (message %s)", message_id)
            content = _error_text(exc)
            trace.update(kind="error", reason=content)
        finally:
            await session.rollback()
            reply = await session.get(Message, message_id)
            if reply is not None:
                reply.content = content
                reply.trace_json = trace
                await session.commit()
                events.put_nowait({"type": "done", "message": _message_out(reply).model_dump()})
            events.put_nowait(None)


def _best_first(hits: Sequence[retrieval.Hit]) -> list[int]:
    """Paper ids in the order of their best hit, so the most relevant paper is paper 1."""
    return list(dict.fromkeys(h.paper_id for h in hits))


async def _paper_refs(session: AsyncSession, paper_ids: list[int]) -> list[PaperRef]:
    rows = {p.id: p for p in await session.scalars(select(Paper).where(Paper.id.in_(paper_ids)))}
    return [
        PaperRef(
            id=p.id,
            title=p.title,
            authors=list(p.authors_json or []),
            year=p.year,
            filename=p.filename,
        )
        for pid in paper_ids
        if (p := rows.get(pid)) is not None
    ]


def _error_text(exc: Exception) -> str:
    if isinstance(exc, RateLimitError):
        return _rate_limited(retry_after(exc))
    if isinstance(exc, APIStatusError) and exc.status_code == 503:
        return "The AI service is busy. Please try again in a moment."
    return f"Something went wrong while answering: {type(exc).__name__}."


def _message_out(
    m: Message, sweep: SweepOut | None = None, asked_by: str | None = None
) -> MessageOut:
    trace = m.trace_json or {}
    return MessageOut(
        id=m.id,
        asked_by=asked_by,
        role=m.role,
        content=m.content,
        created_at=m.created_at,
        kind=trace.get("kind") if m.role == "assistant" else None,
        statements=trace.get("statements") or [],
        reason=trace.get("reason"),
        sources=trace.get("sources") or [],
        scope=trace.get("scope"),
        retrieval=trace.get("retrieval"),
        usage=trace.get("usage"),
        mode=trace.get("mode") if m.role == "user" else None,
        sweep=sweep,
    )


def _sse(event: Event) -> str:
    return f"data: {json.dumps(event, ensure_ascii=False, default=str)}\n\n"
