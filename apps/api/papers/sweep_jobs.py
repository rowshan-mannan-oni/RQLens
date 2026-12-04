"""The background job of "Ask each paper": answer the sweep's question for one paper (run
by the arq worker). See papers/sweep.py."""

import logging
from collections.abc import Sequence
from typing import Any

from arq import Retry
from sqlalchemy import select

from api.db.models import Paper, PaperSweep, PaperSweepAnswer, Passage, Project
from api.db.session import get_sessionmaker
from api.limits import ai_usage, over_limit_message
from api.llm.project import project_llm
from api.review.extract import CellResult, PaperInput, extract
from api.review.templates import TemplateColumn
from api.rq.jobs import TRANSIENT

log = logging.getLogger(__name__)

TRIES = 4
RETRY_S = 30


async def sweep_paper(ctx: dict[str, Any], answer_id: int) -> str:
    """Answer the sweep's question for one paper."""
    async with get_sessionmaker()() as session:
        answer = await session.get(PaperSweepAnswer, answer_id)
        if answer is None:
            return "missing"
        if answer.status not in ("queued", "running"):
            return answer.status  # cancelled, or answered by an earlier try
        sweep = await session.get(PaperSweep, answer.sweep_id)
        paper = await session.get(Paper, answer.paper_id)
        if sweep is None or paper is None:
            return "missing"
        if paper.status != "ready":
            answer.status, answer.note = "failed", "The paper is no longer readable."
            await session.commit()
            return "failed"
        column = TemplateColumn.model_validate(sweep.column_json)
        passages = list(
            await session.scalars(
                select(Passage).where(Passage.paper_id == paper.id).order_by(Passage.ordinal)
            )
        )
        paper_in = PaperInput(
            passages,
            paper.title,
            list(paper.authors_json or []) or None,
            paper.year,
            paper.venue,
            paper.doi,
        )
        client, reason = await project_llm(session, sweep.project_id)
        if reason is None:
            project = await session.get(Project, sweep.project_id)
            assert project is not None
            reason = over_limit_message(await ai_usage(session, project.user_id))
            client = client if reason is None else None
        answer.status = "running"
        await session.commit()
        project_id = sweep.project_id

    embed = None
    if client is not None and client.embedding_model:
        llm = client

        async def embed(texts: Sequence[str]) -> list[list[float]]:
            return await llm.embed(texts, step="sweep_retrieval", project_id=project_id)

    try:
        result = await extract(
            client,
            [column],
            paper_in,
            project_id=project_id,
            embed=embed,
            no_ai_reason=reason or "",
        )
    except TRANSIENT as exc:
        attempt = int(ctx.get("job_try", 1))
        if attempt < TRIES:
            delay = RETRY_S * attempt
            await _store(
                answer_id, status="queued", note=f"AI provider busy; retrying in {delay} s"
            )
            raise Retry(defer=delay) from exc
        await _store(answer_id, status="failed", note=f"AI provider busy: {exc}")
        return "failed"
    except Exception as exc:
        log.exception("sweep_paper %s failed", answer_id)
        await _store(answer_id, status="failed", note=f"{type(exc).__name__}: {exc}")
        return "failed"

    cell: CellResult = result.cells[0]
    usage = {
        "llm_calls": result.llm_calls,
        "input_tokens": result.input_tokens,
        "output_tokens": result.output_tokens,
        "cost_usd": str(result.cost_usd),
        "retried": bool(result.retried),
    }
    await _store(
        answer_id,
        status=cell.status,
        source=cell.source,
        value=cell.value,
        citations=cell.citations,
        confidence=cell.confidence,
        note=cell.note,
        usage=usage,
    )
    return cell.status


async def _store(answer_id: int, *, status: str, note: str | None = None,
                 source: str | None = None, value: Any = None,
                 citations: list[dict[str, Any]] | None = None, confidence: str | None = None,
                 usage: dict[str, Any] | None = None) -> None:  # fmt: skip
    async with get_sessionmaker()() as session:
        answer = await session.get(PaperSweepAnswer, answer_id)
        if answer is None or answer.status == "cancelled":
            return
        answer.status = status
        answer.note = note[:2000] if note else None
        if status not in ("queued", "failed"):
            answer.source = source
            answer.value_json = value
            answer.citations_json = citations or []
            answer.confidence = confidence
        if usage is not None:
            answer.usage_json = usage
        await session.commit()
