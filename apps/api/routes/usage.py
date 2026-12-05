"""AI and query usage for the signed-in user: calls and tokens per project, broken down by
provider, model and API key (the project's own key or the server's, by its last four
characters), plus latency and queries."""

from datetime import date, datetime
from typing import Any, Literal

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import ColumnElement, Float, cast, func, select

from api.auth import CurrentUser
from api.config import get_settings
from api.db.models import LLMCall, Project, Query
from api.limits import ai_usage, month_start
from api.routes.deps import Session

router = APIRouter(prefix="/usage", tags=["usage"])


class Tokens(BaseModel):
    calls: int
    input_tokens: int
    output_tokens: int


class StepUsage(Tokens):
    step: str
    avg_latency_ms: float


class ModelUsage(Tokens):
    """One model on one key. provider and key_source are None for calls made before they
    were recorded; key_source is None too when the provider needs no key (Ollama)."""

    provider: str | None
    model: str
    key_source: str | None  # project | server
    key_hint: str | None


class KeyUsage(Tokens):
    """One API key across all the user's projects."""

    provider: str | None
    key_source: str | None
    key_hint: str | None
    projects: list[str]
    models: list[str]


class ProjectUsage(Tokens):
    project_id: int
    title: str
    failed_calls: int
    avg_latency_ms: float
    p95_latency_ms: float
    queries: int
    avg_query_ms: float
    models: list[ModelUsage]
    steps: list[StepUsage]


class UsageOut(BaseModel):
    period: str
    since: datetime | None
    month_calls: int
    call_limit: int
    resets_on: date
    limits: dict[str, int]
    input_tokens: int  # in the period, all projects
    output_tokens: int
    keys: list[KeyUsage]
    projects: list[ProjectUsage]


def _tokens() -> list[Any]:
    return [
        func.count(LLMCall.id).label("calls"),
        func.coalesce(func.sum(LLMCall.input_tokens), 0).label("input_tokens"),
        func.coalesce(func.sum(LLMCall.output_tokens), 0).label("output_tokens"),
    ]


@router.get("")
async def get_usage(
    user: CurrentUser, session: Session, period: Literal["month", "all"] = "month"
) -> UsageOut:
    since = month_start() if period == "month" else None
    projects = {
        p.id: p.title
        for p in await session.scalars(
            select(Project).where(Project.user_id == user.id).order_by(Project.id)
        )
    }
    in_scope: list[ColumnElement[bool]] = [LLMCall.project_id.in_(projects)]
    if since is not None:
        in_scope.append(LLMCall.created_at >= since)
    failed = LLMCall.response_json.has_key("error")  # failed calls store {"error": ...}

    totals = {
        r.project_id: r
        for r in await session.execute(
            select(
                LLMCall.project_id,
                *_tokens(),
                func.count(LLMCall.id).filter(failed).label("failed"),
                func.coalesce(func.avg(cast(LLMCall.latency_ms, Float)), 0).label("avg_ms"),
                func.coalesce(func.percentile_cont(0.95).within_group(LLMCall.latency_ms), 0).label(
                    "p95_ms"
                ),
            )
            .where(*in_scope)
            .group_by(LLMCall.project_id)
        )
    }

    who = (LLMCall.provider, LLMCall.key_source, LLMCall.key_hint)
    models: dict[int, list[ModelUsage]] = {}
    keys: dict[tuple[str | None, str | None, str | None], KeyUsage] = {}
    for r in await session.execute(
        select(LLMCall.project_id, *who, LLMCall.model, *_tokens())
        .where(*in_scope)
        .group_by(LLMCall.project_id, *who, LLMCall.model)
        .order_by(func.sum(LLMCall.input_tokens + LLMCall.output_tokens).desc())
    ):
        m = ModelUsage(
            provider=r.provider,
            model=r.model,
            key_source=r.key_source,
            key_hint=r.key_hint,
            calls=r.calls,
            input_tokens=int(r.input_tokens),
            output_tokens=int(r.output_tokens),
        )
        models.setdefault(r.project_id, []).append(m)
        k = keys.setdefault(
            (r.provider, r.key_source, r.key_hint),
            KeyUsage(
                provider=r.provider,
                key_source=r.key_source,
                key_hint=r.key_hint,
                projects=[],
                models=[],
                calls=0,
                input_tokens=0,
                output_tokens=0,
            ),
        )
        k.calls += m.calls
        k.input_tokens += m.input_tokens
        k.output_tokens += m.output_tokens
        if projects[r.project_id] not in k.projects:
            k.projects.append(projects[r.project_id])
        if m.model not in k.models:
            k.models.append(m.model)

    steps: dict[int, list[StepUsage]] = {}
    for r in await session.execute(
        select(
            LLMCall.project_id,
            LLMCall.step,
            *_tokens(),
            func.coalesce(func.avg(cast(LLMCall.latency_ms, Float)), 0).label("avg_ms"),
        )
        .where(*in_scope)
        .group_by(LLMCall.project_id, LLMCall.step)
        .order_by(func.sum(LLMCall.input_tokens + LLMCall.output_tokens).desc())
    ):
        steps.setdefault(r.project_id, []).append(
            StepUsage(
                step=r.step,
                calls=r.calls,
                input_tokens=int(r.input_tokens),
                output_tokens=int(r.output_tokens),
                avg_latency_ms=float(r.avg_ms),
            )
        )

    query_scope: list[ColumnElement[bool]] = [Query.project_id.in_(projects)]
    if since is not None:
        query_scope.append(Query.created_at >= since)
    queries = {
        r[0]: (int(r[1]), float(r[2] or 0))
        for r in await session.execute(
            select(Query.project_id, func.count(Query.id), func.avg(cast(Query.duration_ms, Float)))
            .where(*query_scope)
            .group_by(Query.project_id)
        )
    }

    out = []
    for pid, title in projects.items():
        t = totals.get(pid)
        q = queries.get(pid, (0, 0.0))
        out.append(
            ProjectUsage(
                project_id=pid,
                title=title,
                calls=t.calls if t else 0,
                failed_calls=t.failed if t else 0,
                input_tokens=int(t.input_tokens) if t else 0,
                output_tokens=int(t.output_tokens) if t else 0,
                avg_latency_ms=float(t.avg_ms) if t else 0.0,
                p95_latency_ms=float(t.p95_ms) if t else 0.0,
                queries=q[0],
                avg_query_ms=q[1],
                models=models.get(pid, []),
                steps=steps.get(pid, []),
            )
        )
    out.sort(key=lambda p: (-(p.input_tokens + p.output_tokens), -p.calls, p.project_id))

    month = await ai_usage(session, user.id)
    s = get_settings()
    return UsageOut(
        period=period,
        since=since,
        month_calls=month.calls,
        call_limit=month.call_limit,
        resets_on=month.resets_on,
        limits={
            "projects": s.max_projects_per_user,
            "datasets_per_project": s.max_datasets_per_project,
            "upload_mb": s.max_upload_bytes // 2**20,
        },
        input_tokens=sum(p.input_tokens for p in out),
        output_tokens=sum(p.output_tokens for p in out),
        keys=sorted(keys.values(), key=lambda k: -(k.input_tokens + k.output_tokens)),
        projects=out,
    )
