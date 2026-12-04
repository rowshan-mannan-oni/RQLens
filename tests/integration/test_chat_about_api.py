"""Chat questions asked from an item: the item must belong to the chat's project.

Skipped unless RQLENS_API_URL is set (see test_sharing_api.py). Runs without datasets or an
AI model: the item is checked before either is needed, so an accepted item stops at "Upload a
dataset" (409) and a foreign or unknown one at 404.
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
    return httpx.Client(base_url=URL or "", headers={"Authorization": "Bearer " + tok}, timeout=30)


def test_about_must_be_in_the_chat_project() -> None:
    owner = client("owner@example.org")
    mine = owner.post("/projects", json={"title": "About test"}).json()["id"]
    other = owner.post("/projects", json={"title": "About test, other"}).json()["id"]
    try:
        my_rq = owner.post(f"/projects/{mine}/rqs", json={"text": "Does sleep affect grades?"})
        other_rq = owner.post(f"/projects/{other}/rqs", json={"text": "Does diet affect mood?"})
        chat = owner.post(f"/projects/{mine}/chats", json={}).json()["id"]

        def ask(about: dict) -> int:
            url = f"/projects/{mine}/chats/{chat}/messages"
            return owner.post(url, json={"content": "Why?", "about": about}).status_code

        assert ask({"kind": "rq", "id": my_rq.json()["id"]}) == 409  # accepted; no dataset yet
        assert ask({"kind": "rq", "id": other_rq.json()["id"]}) == 404
        assert ask({"kind": "insight", "id": 2_000_000_000}) == 404
        assert ask({"kind": "column", "id": 2_000_000_000, "column": "x"}) == 404
        assert ask({"kind": "table", "id": 1}) == 422
    finally:
        owner.delete(f"/projects/{mine}")
        owner.delete(f"/projects/{other}")
