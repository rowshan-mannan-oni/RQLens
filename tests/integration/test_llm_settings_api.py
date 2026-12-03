"""Per-project AI settings against a running API (Postgres, Redis).

Skipped unless RQLENS_API_URL is set, for example:

    RQLENS_API_URL=http://localhost:8000 API_JWT_SECRET=... pytest tests/integration
"""

import os
import time

import httpx
import jwt
import pytest

URL = os.environ.get("RQLENS_API_URL")
pytestmark = pytest.mark.skipif(not URL, reason="needs a running API (RQLENS_API_URL)")


def client(email: str) -> httpx.Client:
    now = int(time.time())
    claims = {"email": email, "name": email, "iss": "rq-lens-web", "aud": "rq-lens-api",
              "iat": now, "exp": now + 600}  # fmt: skip
    tok = jwt.encode(claims, os.environ.get("API_JWT_SECRET", ""), algorithm="HS256")
    return httpx.Client(base_url=URL or "", headers={"Authorization": "Bearer " + tok}, timeout=90)


def test_owner_sets_tests_and_resets_ai_settings() -> None:
    owner = client("llm-owner@example.org")
    editor = client("llm-editor@example.org")
    project = owner.post("/projects", json={"title": "AI settings test"}).json()["id"]
    base = f"/projects/{project}/llm"
    owner.post(f"/projects/{project}/members", json={"email": "llm-editor@example.org",
                                                     "role": "editor"})  # fmt: skip
    try:
        start = owner.get(base).json()
        assert start["source"] == "environment" and start["can_edit"]
        assert {p["id"] for p in start["providers"]} >= {"openai", "anthropic", "ollama"}

        # A paid provider needs a key; the key is never returned, only its last characters.
        assert owner.put(base, json={"provider": "openai", "model": "gpt-x"}).status_code == 422
        saved = owner.put(
            base, json={"provider": "openai", "model": "gpt-x", "api_key": "sk-secret-123456"}
        ).json()
        assert saved["source"] == "project" and saved["has_key"] and saved["configured"]
        assert saved["key_hint"] == "…3456"
        assert "sk-secret" not in owner.get(base).text

        # Saving again without a key keeps it; switching provider without one drops it.
        kept = owner.put(base, json={"provider": "openai", "model": "gpt-y"}).json()
        assert kept["has_key"] and kept["model"] == "gpt-y"
        moved = owner.put(base, json={"provider": "ollama", "model": "qwen3:8b"}).json()
        assert not moved["has_key"] and moved["configured"]
        assert moved["base_url"] == "http://host.docker.internal:11434/v1"

        # Editors see the settings without the key hint and cannot change them.
        seen = editor.get(base).json()
        assert not seen["can_edit"] and seen["key_hint"] is None
        assert editor.put(base, json={"provider": "ollama", "model": "x"}).status_code == 403
        assert (
            editor.post(base + "/test", json={"provider": "ollama", "model": "x"}).status_code
            == 403
        )

        # A provider that cannot be reached gives a readable error, not a server error.
        bad = owner.post(
            base + "/test",
            json={"provider": "custom", "base_url": "http://127.0.0.1:9/v1", "model": "m"},
        )
        assert bad.status_code == 200 and not bad.json()["ok"] and bad.json()["error"]

        assert owner.delete(base).status_code == 204
        assert owner.get(base).json()["source"] == "environment"
    finally:
        owner.delete(f"/projects/{project}")
