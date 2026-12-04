"""Paper chat end to end: passage search, chats kept apart from data chats, scope, and an
answer with checked citations, against a running API, worker and Postgres with pgvector.

The project's AI provider is pointed at a fake OpenAI-compatible server started here (reached
from the API container as host.docker.internal), so the test needs no real model: it answers
by quoting the first passage it is shown that has a number, and its embeddings are hashed
bags of words, which exercises the pgvector half of the search. Skipped unless RQLENS_API_URL
is set (see test_sharing_api.py).
"""

import hashlib
import json
import re
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import httpx
import pytest

from tests.integration.test_manual_extraction_api import (
    LATER,
    PAPER,
    URL,
    client,
    wait_paper,
)

pytestmark = pytest.mark.skipif(not URL, reason="needs a running API (RQLENS_API_URL)")

DIM = 64


def fake_vector(text: str) -> list[float]:
    v = [0.0] * DIM
    for w in re.findall(r"[a-z]+", text.lower()):
        v[int(hashlib.md5(w.encode()).hexdigest(), 16) % DIM] += 1.0
    return v if any(v) else [1.0] + [0.0] * (DIM - 1)


def fake_answer(prompt: str) -> dict[str, Any]:
    shown = re.findall(r"^  \[(\d+:P\d+-S\d+)\] (.+)$", prompt, flags=re.M)
    key, text = next(((k, t) for k, t in shown if re.search(r"\d", t)), shown[0])
    quote = " ".join(text.split()[:8])
    return {"answered": True, "statements": [{"text": quote, "citations": [
        {"passage": key, "quote": quote}]}], "reason": None}  # fmt: skip


class FakeOpenAI(BaseHTTPRequestHandler):
    def do_POST(self) -> None:
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path.endswith("/embeddings"):
            data = [
                {"object": "embedding", "index": i, "embedding": fake_vector(t)}
                for i, t in enumerate(body["input"])
            ]
            out: dict[str, Any] = {"object": "list", "data": data, "model": body["model"],
                                   "usage": {"prompt_tokens": 1, "total_tokens": 1}}  # fmt: skip
        else:
            content = json.dumps(fake_answer(body["messages"][-1]["content"]))
            out = {
                "id": "x", "object": "chat.completion", "created": 0, "model": body["model"],
                "choices": [{"index": 0, "finish_reason": "stop",
                             "message": {"role": "assistant", "content": content}}],
                "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15},
            }  # fmt: skip
        raw = json.dumps(out).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def log_message(self, *args: Any) -> None:
        return None


@pytest.fixture
def fake_model() -> Iterator[str]:
    server = ThreadingHTTPServer(("0.0.0.0", 0), FakeOpenAI)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield f"http://host.docker.internal:{server.server_address[1]}/v1"
    finally:
        server.shutdown()


def ask(c: httpx.Client, path: str, body: dict[str, Any]) -> tuple[int, list[dict[str, Any]]]:
    events: list[dict[str, Any]] = []
    with c.stream("POST", path, json=body, timeout=120) as r:
        if r.status_code != 200:
            r.read()
            return r.status_code, [r.json()]
        for line in r.iter_lines():
            if line.startswith("data: "):
                events.append(json.loads(line[6:]))
    return 200, events


def test_search_scope_and_a_cited_answer(fake_model: str) -> None:
    c = client("owner@example.org")
    project = c.post("/projects", json={"title": "Paper chat test"}).json()["id"]
    try:
        a = c.post(
            f"/projects/{project}/papers", files={"file": ("a.pdf", PAPER, "application/pdf")}
        ).json()["id"]
        b = c.post(
            f"/projects/{project}/papers", files={"file": ("b.pdf", LATER, "application/pdf")}
        ).json()["id"]
        assert wait_paper(c, project, a) == "ready" and wait_paper(c, project, b) == "ready"
        base = f"/projects/{project}/paper-chats"

        # Full-text search, no AI: the right paper, and only the chosen papers.
        found = c.get(f"{base}/search", params={"q": "how many students slept"}).json()
        assert found["mode"] == "keyword" and found["papers"] == 2
        assert found["passages"] and found["passages"][0]["paper_id"] == a
        assert "students" in found["passages"][0]["text"].lower()
        only_b = c.get(f"{base}/search", params={"q": "students mood", "paper_ids": [b]}).json()
        assert only_b["papers"] == 1 and {p["paper_id"] for p in only_b["passages"]} == {b}

        # Paper chats and data chats are listed and opened apart.
        chat = c.post(base, json={}).json()
        assert [x["id"] for x in c.get(base).json()] == [chat["id"]]
        assert all(x["id"] != chat["id"] for x in c.get(f"/projects/{project}/chats").json())
        assert c.get(f"/projects/{project}/chats/{chat['id']}").status_code == 404

        put = c.put(
            f"/projects/{project}/llm",
            json={
                "provider": "custom",
                "base_url": fake_model,
                "model": "fake",
                "embedding_model": "fake-embed",
            },
        )
        assert put.status_code == 200, put.text

        # An answer whose citation is checked against the paper; embeddings join the search.
        code, events = ask(c, f"{base}/{chat['id']}/messages", {"content": "How many students?"})
        assert code == 200, events
        assert events[0]["type"] == "accepted"
        assert any(e["type"] == "status" for e in events)
        done = next(e for e in events if e["type"] == "done")["message"]
        assert done["kind"] == "answer", done
        assert done["retrieval"]["mode"] == "hybrid"
        cite = done["statements"][0]["citations"][0]
        assert cite["verified"] and cite["paper_id"] == a and cite["page"] == 1
        assert done["sources"] == [a] and done["statements"][0]["verified"]

        # A scope of one paper reads only that paper.
        code, events = ask(
            c, f"{base}/{chat['id']}/messages", {"content": "How many adults?", "paper_ids": [b]}
        )
        done = next(e for e in events if e["type"] == "done")["message"]
        assert done["retrieval"]["papers"] == 1 and done["sources"] == [b]

        code, _ = ask(
            c, f"{base}/{chat['id']}/messages", {"content": "Anything?", "paper_ids": [10**9]}
        )
        assert code == 409

        detail = c.get(f"{base}/{chat['id']}").json()
        assert detail["chat"]["title"] == "How many students?"
        roles = [(m["role"], m["kind"]) for m in detail["messages"]]
        assert roles == [("user", None), ("assistant", "answer")] * 2
        assert detail["messages"][0]["scope"] == {"count": 2, "paper_ids": None}
        assert detail["messages"][2]["scope"] == {"count": 1, "paper_ids": [b]}

        # Strangers cannot search or read the chat.
        stranger = client("stranger@example.org")
        assert stranger.get(f"{base}/search", params={"q": "x"}).status_code == 404
        assert stranger.get(f"{base}/{chat['id']}").status_code == 404
    finally:
        c.delete(f"/projects/{project}")
