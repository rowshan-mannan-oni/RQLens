"""Per-project AI providers: key encryption, URL checks, config resolution, schema fallback."""

import json
from typing import Any

import httpx2
import pytest
from pydantic import BaseModel

from api.config import get_settings
from api.db.models import ProjectLLMSettings
from api.llm.client import LLMClient
from api.llm.project import KEY_UNREADABLE, environment_config, settings_config
from api.llm.providers import (
    PROVIDERS,
    UnsafeURLError,
    check_base_url,
    decrypt_key,
    encrypt_key,
    key_hint,
)

SECRET = "test-secret-at-least-32-bytes-long!!"


@pytest.fixture
def settings(monkeypatch: pytest.MonkeyPatch) -> Any:
    get_settings.cache_clear()
    monkeypatch.setenv("API_JWT_SECRET", SECRET)
    monkeypatch.setenv("LLM_API_KEY", "")
    yield get_settings()
    get_settings.cache_clear()


def test_key_round_trip_and_wrong_secret() -> None:
    token = encrypt_key("sk-test-1234567890", SECRET)
    assert "sk-test" not in token
    assert decrypt_key(token, SECRET) == "sk-test-1234567890"
    assert decrypt_key(token, "another-secret-at-least-32-bytes!!") is None
    with pytest.raises(ValueError):
        encrypt_key("k", "")


def test_key_hint_shows_only_the_end() -> None:
    assert key_hint("sk-test-1234567890") == "…7890"
    assert key_hint("short") == "…"


@pytest.mark.parametrize("url", ["ftp://x.org/v1", "localhost:11434", "http:///v1", ""])
def test_bad_urls_are_rejected(url: str) -> None:
    with pytest.raises(UnsafeURLError):
        check_base_url(url, allow_private=True)


@pytest.mark.parametrize(
    "url", ["http://127.0.0.1:11434/v1", "http://10.0.0.5/v1", "http://169.254.169.254/latest"]
)
def test_private_addresses_blocked_unless_allowed(url: str) -> None:
    with pytest.raises(UnsafeURLError):
        check_base_url(url, allow_private=False)
    assert check_base_url(f"  {url} ", allow_private=True) == url


def row(**fields: Any) -> ProjectLLMSettings:
    values: dict[str, Any] = {
        "project_id": 1,
        "provider": "openai",
        "base_url": PROVIDERS["openai"].base_url,
        "model": "gpt-x",
        "embedding_model": "",
        "api_key_encrypted": None,
    }
    return ProjectLLMSettings(**(values | fields))


def test_project_settings_resolve(settings: Any) -> None:
    config = settings_config(row(api_key_encrypted=encrypt_key("sk-abc-123456", SECRET)))
    assert config.configured and config.source == "project"
    assert config.api_key == "sk-abc-123456" and config.json_schema


def test_missing_or_unreadable_key_is_a_problem(settings: Any) -> None:
    assert "API key for OpenAI" in (settings_config(row()).problem or "")
    unreadable = encrypt_key("sk-abc-123456", "an-old-secret-at-least-32-bytes!!")
    assert settings_config(row(api_key_encrypted=unreadable)).problem == KEY_UNREADABLE


def test_ollama_needs_no_key(settings: Any) -> None:
    config = settings_config(
        row(provider="ollama", base_url="http://host.docker.internal:11434/v1", model="qwen3:8b")
    )
    assert config.configured and config.api_key == ""


def test_claude_puts_the_schema_in_the_prompt(settings: Any) -> None:
    config = settings_config(
        row(provider="anthropic", api_key_encrypted=encrypt_key("k" * 9, SECRET))
    )
    assert not config.json_schema


def test_environment_without_key_is_not_configured(settings: Any) -> None:
    assert not environment_config().configured


class Answer(BaseModel):
    value: int


async def test_schema_in_prompt_when_provider_lacks_json_schema() -> None:
    requests: list[Any] = []

    def provider(request: httpx2.Request) -> httpx2.Response:
        requests.append(json.loads(request.content))
        message = {"role": "assistant", "content": '{"value": 4}'}
        return httpx2.Response(200, json={
            "id": "x", "object": "chat.completion", "created": 0, "model": "m",
            "choices": [{"index": 0, "finish_reason": "stop", "message": message}],
        })  # fmt: skip

    async def tracer(_: Any) -> None:
        return None

    client = LLMClient(
        base_url="https://llm.test/v1",
        api_key="k",
        model="m",
        max_retries=0,
        tracer=tracer,
        json_schema=False,
        http_client=httpx2.AsyncClient(transport=httpx2.MockTransport(provider)),
    )
    result = await client.complete_structured(
        [{"role": "user", "content": "2+2?"}], Answer, step="t"
    )
    assert result.parsed == Answer(value=4)
    assert "response_format" not in requests[0]
    assert '"value"' in requests[0]["messages"][-1]["content"]
