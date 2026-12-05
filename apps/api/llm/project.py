"""Which AI provider a project uses: its own settings if it has them, else LLM_* from the env."""

from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from api.config import get_settings
from api.db.models import ProjectLLMSettings
from api.llm.client import LLMClient
from api.llm.providers import PROVIDERS, decrypt_key, provider_for_url
from api.llm.tracing import Tracer, db_tracer

NOT_CONFIGURED = "No AI model is set up for this project. Add one in the project's Settings tab."
KEY_UNREADABLE = (
    "The saved API key can no longer be read (the server's API_JWT_SECRET changed). "
    "Enter the key again in the project's Settings tab."
)


@dataclass(frozen=True)
class LLMConfig:
    source: str  # project | environment
    provider: str
    base_url: str
    model: str
    embedding_model: str
    api_key: str
    json_schema: bool
    problem: str | None = None  # why it cannot be used, if it cannot

    @property
    def configured(self) -> bool:
        return self.problem is None


def environment_config() -> LLMConfig:
    s = get_settings()
    return LLMConfig(
        source="environment",
        provider="environment",
        base_url=s.llm_base_url,
        model=s.llm_model,
        embedding_model=s.llm_embedding_model,
        api_key=s.llm_api_key,
        json_schema="anthropic.com" not in s.llm_base_url,
        # As before: without LLM_API_KEY the AI features are off.
        problem=None if s.llm_api_key else NOT_CONFIGURED,
    )


def settings_config(row: ProjectLLMSettings) -> LLMConfig:
    provider = PROVIDERS.get(row.provider, PROVIDERS["custom"])
    api_key, problem = "", None
    if row.api_key_encrypted:
        decrypted = decrypt_key(row.api_key_encrypted, get_settings().api_jwt_secret)
        if decrypted is None:
            problem = KEY_UNREADABLE
        else:
            api_key = decrypted
    if problem is None and provider.needs_key and not api_key:
        problem = f"Add an API key for {provider.label} in the project's Settings tab."
    if problem is None and not row.model:
        problem = "Choose a model in the project's Settings tab."
    return LLMConfig(
        source="project",
        provider=provider.id,
        base_url=row.base_url,
        model=row.model,
        embedding_model=row.embedding_model,
        api_key=api_key,
        json_schema=provider.json_schema,
        problem=problem,
    )


async def project_llm_config(session: AsyncSession, project_id: int) -> LLMConfig:
    row = await session.scalar(
        select(ProjectLLMSettings).where(ProjectLLMSettings.project_id == project_id)
    )
    return settings_config(row) if row is not None else environment_config()


def client_from_config(config: LLMConfig, tracer: Tracer = db_tracer) -> LLMClient:
    s = get_settings()
    return LLMClient(
        base_url=config.base_url,
        api_key=config.api_key,
        model=config.model,
        timeout_s=s.llm_timeout_s,
        max_retries=s.llm_max_retries,
        tracer=tracer,
        embedding_model=config.embedding_model,
        provider=(
            provider_for_url(config.base_url) if config.source == "environment" else config.provider
        ),
        key_source="server" if config.source == "environment" else "project",
        json_schema=config.json_schema,
    )


async def project_llm(
    session: AsyncSession, project_id: int, tracer: Tracer = db_tracer
) -> tuple[LLMClient | None, str | None]:
    """The project's client, or None and the reason it has none."""
    config = await project_llm_config(session, project_id)
    if not config.configured:
        return None, config.problem
    return client_from_config(config, tracer), None
