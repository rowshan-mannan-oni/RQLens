"""A project's AI provider: read, set, test and reset (back to the environment's LLM_*).

API keys are stored encrypted and never returned; the owner sees only the last four characters.
Only the owner can see or change these settings, since the key is theirs.
"""

import contextlib
import time
from typing import Literal

import openai
from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select

from api.auth import CurrentUser
from api.config import get_settings
from api.db.models import ProjectLLMSettings
from api.llm.project import environment_config, settings_config
from api.llm.providers import (
    FIXED_URL,
    PROVIDERS,
    UnsafeURLError,
    check_base_url,
    decrypt_key,
    encrypt_key,
    key_hint,
)
from api.routes.deps import OwnedProject, OwnerProject, Session, project_role

router = APIRouter(prefix="/projects/{project_id}/llm", tags=["ai settings"])

ProviderId = Literal["openai", "anthropic", "gemini", "huggingface", "ollama", "custom"]


class ProviderOut(BaseModel):
    id: str
    label: str
    base_url: str
    model: str
    embedding_model: str
    needs_key: bool
    fixed_url: bool
    key_url: str


class LLMSettingsOut(BaseModel):
    source: str  # project | environment
    provider: str | None  # None when using the environment
    base_url: str | None
    model: str
    embedding_model: str
    has_key: bool
    key_hint: str | None
    configured: bool
    problem: str | None
    can_edit: bool
    providers: list[ProviderOut]


class LLMSettingsIn(BaseModel):
    provider: ProviderId
    base_url: str | None = Field(default=None, max_length=500)
    model: str = Field(min_length=1, max_length=200)
    embedding_model: str = Field(default="", max_length=200)
    # None: keep the saved key (only while the provider and URL stay the same); "": remove it.
    api_key: str | None = Field(default=None, max_length=1000)


class TestOut(BaseModel):
    ok: bool
    error: str | None = None
    latency_ms: int | None = None
    reply: str | None = None
    models: list[str] = []


def _providers() -> list[ProviderOut]:
    return [
        ProviderOut(
            id=p.id,
            label=p.label,
            base_url=p.base_url,
            model=p.model,
            embedding_model=p.embedding_model,
            needs_key=p.needs_key,
            fixed_url=p.id in FIXED_URL,
            key_url=p.key_url,
        )
        for p in PROVIDERS.values()
    ]


async def _row(session: Session, project_id: int) -> ProjectLLMSettings | None:
    return await session.scalar(
        select(ProjectLLMSettings).where(ProjectLLMSettings.project_id == project_id)
    )


def _base_url(body: LLMSettingsIn) -> str:
    provider = PROVIDERS[body.provider]
    if body.provider in FIXED_URL:
        return provider.base_url
    url = (body.base_url or provider.base_url).strip()
    if not url:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Enter the provider's URL.")
    try:
        return check_base_url(url, allow_private=get_settings().allow_private_llm_urls)
    except UnsafeURLError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc


def _key(body: LLMSettingsIn, base_url: str, row: ProjectLLMSettings | None) -> str:
    """The key to use: the one entered, else the saved one if it still applies."""
    if body.api_key is not None:
        return body.api_key.strip()
    same_target = row is not None and row.provider == body.provider and row.base_url == base_url
    if same_target and row is not None and row.api_key_encrypted:
        return decrypt_key(row.api_key_encrypted, get_settings().api_jwt_secret) or ""
    return ""


def _out(row: ProjectLLMSettings | None, can_edit: bool) -> LLMSettingsOut:
    if row is None:
        env = environment_config()
        return LLMSettingsOut(
            source="environment",
            provider=None,
            base_url=None,
            model=env.model if env.configured else "",
            embedding_model=env.embedding_model if env.configured else "",
            has_key=False,
            key_hint=None,
            configured=env.configured,
            problem=env.problem,
            can_edit=can_edit,
            providers=_providers(),
        )
    config = settings_config(row)
    return LLMSettingsOut(
        source="project",
        provider=row.provider,
        base_url=row.base_url,
        model=row.model,
        embedding_model=row.embedding_model,
        has_key=bool(row.api_key_encrypted),
        key_hint=row.key_hint if can_edit else None,
        configured=config.configured,
        problem=config.problem,
        can_edit=can_edit,
        providers=_providers(),
    )


@router.get("")
async def get_llm_settings(
    project: OwnedProject, user: CurrentUser, session: Session
) -> LLMSettingsOut:
    can_edit = await project_role(session, project, user) == "owner"
    return _out(await _row(session, project.id), can_edit)


@router.put("")
async def put_llm_settings(
    body: LLMSettingsIn, project: OwnerProject, session: Session
) -> LLMSettingsOut:
    row = await _row(session, project.id)
    base_url = _base_url(body)
    api_key = _key(body, base_url, row)
    if PROVIDERS[body.provider].needs_key and not api_key:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            f"Enter an API key for {PROVIDERS[body.provider].label}.",
        )
    try:
        encrypted = encrypt_key(api_key, get_settings().api_jwt_secret) if api_key else None
    except ValueError as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(exc)) from exc
    if row is None:
        row = ProjectLLMSettings(project_id=project.id)
        session.add(row)
    row.provider = body.provider
    row.base_url = base_url
    row.model = body.model.strip()
    row.embedding_model = body.embedding_model.strip()
    row.api_key_encrypted = encrypted
    row.key_hint = key_hint(api_key) if api_key else None
    await session.commit()
    await session.refresh(row)
    return _out(row, can_edit=True)


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
async def reset_llm_settings(project: OwnerProject, session: Session) -> None:
    row = await _row(session, project.id)
    if row is not None:
        await session.delete(row)
        await session.commit()


@router.post("/test")
async def test_llm_settings(
    body: LLMSettingsIn, project: OwnerProject, session: Session
) -> TestOut:
    """Try the settings (before saving them): list the models and ask for a short reply."""
    base_url = _base_url(body)
    api_key = _key(body, base_url, await _row(session, project.id))
    client = openai.AsyncOpenAI(
        base_url=base_url, api_key=api_key or "unset", timeout=60.0, max_retries=0
    )
    models: list[str] = []
    # Some endpoints do not list models; the reply below is the real test.
    with contextlib.suppress(Exception):
        models = sorted(m.id for m in (await client.models.list()).data)[:300]
    started = time.perf_counter()
    try:
        response = await client.chat.completions.create(
            model=body.model.strip(),
            messages=[{"role": "user", "content": "Reply with the single word: ready"}],
        )
    except Exception as exc:
        return TestOut(ok=False, error=_describe(exc), models=models)
    finally:
        await client.close()
    text = (response.choices[0].message.content or "") if response.choices else ""
    return TestOut(
        ok=True,
        latency_ms=round((time.perf_counter() - started) * 1000),
        reply=text.strip()[:200],
        models=models,
    )


def _describe(exc: Exception) -> str:
    if isinstance(exc, openai.AuthenticationError):
        return "The provider rejected the API key."
    if isinstance(exc, openai.NotFoundError):
        return "The provider does not know this model (or the URL is wrong)."
    if isinstance(exc, openai.APIConnectionError):
        return "Could not connect to the provider. Check the URL and that the service is running."
    if isinstance(exc, openai.RateLimitError):
        return "The provider says the rate limit or quota is used up."
    message = getattr(exc, "message", None) or str(exc)
    return f"{type(exc).__name__}: {message}"[:500]
