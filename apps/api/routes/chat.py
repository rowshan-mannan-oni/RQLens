"""Chats: create, list, read, delete, and ask a question (streamed as server-sent events).

The agent runs in a background task that saves the answer itself, so an answer is not lost
when the browser disconnects mid-stream.
"""

import asyncio
import json
import logging
from collections.abc import AsyncIterator, Sequence
from datetime import datetime
from typing import Any

from arq import ArqRedis
from fastapi import APIRouter, HTTPException, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from api.agent.about import About, compose, resolve
from api.agent.context import load_project_context
from api.agent.loop import Event, Outcome, run_agent
from api.agent.papers import database_search, ready_papers
from api.agent.tools import ProjectContext, ToolBox, ToolError
from api.auth import CurrentUser
from api.db.models import Message, Query
from api.db.session import get_sessionmaker
from api.limits import WithinAIBudget
from api.llm.client import LLMClient
from api.llm.project import project_llm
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
from api.routes.deps import OwnedProject, Queue, Session
from api.routes.query import execute_logged
from api.semantic.column_retrieval import ColumnRetriever
from api.sql.executor import QueryResult

router = APIRouter(prefix="/projects/{project_id}/chats", tags=["chat"])

log = logging.getLogger(__name__)

NEW_CHAT_TITLE = "New chat"
_running: set[asyncio.Task[None]] = set()


class ChatIn(BaseModel):
    title: str | None = Field(default=None, max_length=300)


class QuestionIn(BaseModel):
    content: str = Field(min_length=1, max_length=4000)
    # The item the question was asked from; its facts are loaded here, not sent by the browser.
    about: About | None = None
    # Papers the answer may search and cite; None (the default) asks the data only.
    paper_ids: list[int] | None = Field(default=None, max_length=5000)


class AboutOut(BaseModel):
    kind: str
    id: int
    column: str | None = None
    label: str


class QueryOut(BaseModel):
    id: int
    sql: str
    row_count: int | None
    duration_ms: int | None
    error: str | None
    columns: list[str]
    rows: list[list[Any]]


class MessageOut(BaseModel):
    id: int
    role: str
    content: str
    created_at: datetime
    kind: str | None = None  # answer | clarification | cannot_answer | error | pending
    charts: list[dict[str, Any]] = []
    steps: list[dict[str, Any]] = []
    queries: list[QueryOut] = []
    grounding: dict[str, Any] | None = None
    usage: dict[str, Any] | None = None
    stopped: str | None = None
    about: AboutOut | None = None  # user messages asked from an item
    paper_scope: dict[str, Any] | None = None  # user messages: {"count": n} papers chosen
    # Passages of the project's papers the answer cites, each quote checked against the paper.
    paper_citations: list[dict[str, Any]] = []
    asked_by: str | None = None  # user messages someone else asked (shared chats)


class ChatDetail(BaseModel):
    chat: ChatOut
    messages: list[MessageOut]


@router.get("")
async def list_chats(project: OwnedProject, user: CurrentUser, session: Session) -> list[ChatOut]:
    """The user's own chats and those shared with the project."""
    return await list_visible(session, project, "data", user)


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_chat(
    body: ChatIn, project: OwnedProject, user: CurrentUser, session: Session
) -> ChatOut:
    chat = new_chat(project, user, "data", (body.title or "").strip() or NEW_CHAT_TITLE)
    session.add(chat)
    await session.commit()
    await session.refresh(chat)
    return await chat_out(session, chat, project, user)


@router.get("/{chat_id}")
async def get_chat(
    chat_id: int, project: OwnedProject, user: CurrentUser, session: Session
) -> ChatDetail:
    chat = await visible_chat(session, chat_id, project.id, "data", user)
    messages = (
        await session.scalars(
            select(Message).where(Message.chat_id == chat.id).order_by(Message.id)
        )
    ).all()
    queries = await _queries_by_message(session, [m.id for m in messages])
    asked_by = await askers(session, messages, user)
    return ChatDetail(
        chat=await chat_out(session, chat, project, user),
        messages=[_message_out(m, queries.get(m.id, []), asked_by.get(m.id)) for m in messages],
    )


@router.patch("/{chat_id}")
async def update_chat(
    chat_id: int, body: ChatPatch, project: OwnedProject, user: CurrentUser, session: Session
) -> ChatOut:
    """Rename a chat, or share it with the project (or make it private again)."""
    chat = await visible_chat(session, chat_id, project.id, "data", user)
    return await patch_chat(session, chat, body, project, user)


@router.delete("/{chat_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_chat(
    chat_id: int, project: OwnedProject, user: CurrentUser, session: Session
) -> None:
    chat = await visible_chat(session, chat_id, project.id, "data", user)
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
    queue: Queue,
    _: WithinAIBudget,
) -> StreamingResponse:
    chat = await visible_chat(session, chat_id, project.id, "data", user)
    about = await resolve(session, project.id, body.about) if body.about else None
    ctx = await load_project_context(session, project)
    if not ctx.tables:
        raise HTTPException(status.HTTP_409_CONFLICT, "Upload a dataset before asking questions")
    client, no_llm = await project_llm(session, project.id)
    if client is None:
        raise HTTPException(status.HTTP_409_CONFLICT, no_llm)
    paper_ids: list[int] = []
    if body.paper_ids is not None:
        paper_ids = [p.id for p in await ready_papers(session, project.id, body.paper_ids)]
        if not paper_ids:
            raise HTTPException(
                status.HTTP_409_CONFLICT, "None of the chosen papers has been read yet"
            )

    previous = (
        await session.scalars(
            select(Message).where(Message.chat_id == chat.id).order_by(Message.id)
        )
    ).all()
    history: list[dict[str, Any]] = []
    for m in previous:
        trace = m.trace_json or {}
        if m.content and trace.get("kind") not in ("pending", "error"):
            # A follow-up keeps the item an earlier question was asked from.
            about_text = (trace.get("about") or {}).get("text")
            history.append({"role": m.role, "content": compose(m.content, about_text)})

    question = body.content.strip()
    if chat.title == NEW_CHAT_TITLE:
        title = f"{about.label} · {question}" if about else question
        chat.title = title if len(title) <= 80 else title[:79] + "…"
    asked: dict[str, Any] = {}
    if about:
        asked["about"] = about.to_json()
    if paper_ids:
        asked["papers"] = {"count": len(paper_ids), "paper_ids": paper_ids}
    user_message = Message(
        chat_id=chat.id, role="user", content=question, trace_json=asked or None, user_id=user.id
    )
    reply = Message(chat_id=chat.id, role="assistant", content="", trace_json={"kind": "pending"})
    session.add_all([user_message, reply])
    await session.commit()

    events: asyncio.Queue[Event | None] = asyncio.Queue()
    task = asyncio.create_task(
        _answer(
            ctx,
            client,
            queue,
            question,
            about.text() if about else None,
            history,
            reply.id,
            events,
            paper_ids,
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


async def _answer(
    ctx: ProjectContext,
    client: LLMClient,
    queue: ArqRedis,
    question: str,
    about: str | None,
    history: list[dict[str, Any]],
    message_id: int,
    events: asyncio.Queue[Event | None],
    paper_ids: list[int],
) -> None:
    async with get_sessionmaker()() as session:

        async def execute(sql: str, row_limit: int) -> tuple[int, QueryResult]:
            try:
                return await execute_logged(
                    ctx.project_id, sql, session, queue, message_id=message_id, row_limit=row_limit
                )
            except HTTPException as exc:
                raise ToolError(str(exc.detail)) from exc

        retriever = None
        if client.embedding_model:

            async def embed(texts: Sequence[str]) -> list[list[float]]:
                return await client.embed(texts, step="column_retrieval", project_id=ctx.project_id)

            retriever = ColumnRetriever(embed)
        # The papers the user chose for this question: the agent may search and cite them.
        papers = await ready_papers(session, ctx.project_id, paper_ids)
        box = ToolBox(
            ctx,
            execute,
            retriever,
            papers=database_search(session, client, ctx.project_id, papers) if papers else None,
            paper_count=len(papers),
        )
        outcome: Outcome | None = None
        try:
            async for event in run_agent(client, box, question, history, about=about):
                if event["type"] == "done":
                    outcome = event["outcome"]
                else:
                    events.put_nowait(event)
        except Exception as exc:
            log.exception("chat agent failed (message %s)", message_id)
            outcome = Outcome("error", f"Something went wrong: {type(exc).__name__}.", [], [], None)
        finally:
            if outcome is None:
                outcome = Outcome("error", "The answer was interrupted.", [], [], None)
            reply = await session.get(Message, message_id)
            if reply is not None:
                charts = [c for c in box.state.charts if c["id"] in outcome.chart_ids]
                reply.content = outcome.answer
                reply.chart_json = charts or None
                reply.trace_json = {
                    "kind": outcome.kind,
                    "steps": [s.to_json() for s in box.state.steps],
                    "query_ids": outcome.query_ids,
                    "grounding": outcome.grounding,
                    "usage": outcome.usage,
                    "stopped": outcome.stopped,
                    "paper_citations": outcome.paper_citations,
                }
                await session.commit()
                queries = await _queries_by_message(session, [reply.id])
                events.put_nowait(
                    {
                        "type": "done",
                        "message": _message_out(reply, queries.get(reply.id, [])).model_dump(
                            mode="json"
                        ),
                    }
                )
            events.put_nowait(None)


def _sse(event: Event) -> str:
    return f"data: {json.dumps(event, ensure_ascii=False, default=str)}\n\n"


async def _queries_by_message(
    session: AsyncSession, message_ids: list[int]
) -> dict[int, list[QueryOut]]:
    if not message_ids:
        return {}
    out: dict[int, list[QueryOut]] = {}
    for q in await session.scalars(
        select(Query).where(Query.message_id.in_(message_ids)).order_by(Query.id)
    ):
        preview = q.result_preview_json or {}
        assert q.message_id is not None
        out.setdefault(q.message_id, []).append(
            QueryOut(
                id=q.id,
                sql=q.sql,
                row_count=q.row_count,
                duration_ms=q.duration_ms,
                error=q.error,
                columns=preview.get("columns", []),
                rows=preview.get("rows", []),
            )
        )
    return out


def _message_out(m: Message, queries: list[QueryOut], asked_by: str | None = None) -> MessageOut:
    trace = m.trace_json or {}
    return MessageOut(
        id=m.id,
        asked_by=asked_by,
        role=m.role,
        content=m.content,
        created_at=m.created_at,
        kind=trace.get("kind"),
        charts=m.chart_json or [],
        steps=trace.get("steps", []),
        queries=queries,
        grounding=trace.get("grounding"),
        usage=trace.get("usage"),
        stopped=trace.get("stopped"),
        paper_scope={"count": scope["count"]} if (scope := trace.get("papers")) else None,
        paper_citations=trace.get("paper_citations") or [],
        about=AboutOut(**{k: v for k, v in about.items() if k != "text"})
        if (about := trace.get("about"))
        else None,
    )
