"""The data chat may read the project's papers when the user chooses them: search_papers is
offered only for a question sent with papers, and the answer's citations are checked and saved.
Against a running API, worker and Postgres, with the project's AI pointed at a fake
OpenAI-compatible server started here.
Skipped unless RQLENS_API_URL is set (see test_sharing_api.py).
"""

import json
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import pytest

from tests.integration.test_manual_extraction_api import PAPER, URL, client, wait_paper
from tests.integration.test_paper_chat_api import ask
from tests.integration.test_reprofile_api import CSV, wait_ready

pytestmark = pytest.mark.skipif(not URL, reason="needs a running API (RQLENS_API_URL)")

SEEN: list[dict[str, Any]] = []  # the agent's requests: their tool names


def reply(body: dict[str, Any]) -> dict[str, Any]:
    """The data agent: search the papers, then answer quoting the first passage found."""
    tools = [t["function"]["name"] for t in body.get("tools") or []]
    if not tools:  # column descriptions and the like
        return {"role": "assistant", "content": "{}"}
    SEEN.append({"tools": tools})
    found = [
        json.loads(m["content"])
        for m in body["messages"]
        if m["role"] == "tool" and "passages" in m["content"]
    ]
    if "search_papers" in tools and not found:
        call = ("search_papers", {"query": "students sleep"})
    else:
        passages = found[-1]["passages"] if found else []
        cites = [{"passage": p["id"], "quote": " ".join(p["text"].split()[:6])} for p in passages]
        answer = f"The papers say so [{passages[0]['id']}]." if passages else "No papers."
        call = ("final_answer", {"answer": answer, "kind": "answer", "paper_citations": cites[:1]})
    return {
        "role": "assistant",
        "content": None,
        "tool_calls": [{"id": "c1", "type": "function",
                        "function": {"name": call[0], "arguments": json.dumps(call[1])}}],
    }  # fmt: skip


class FakeAgent(BaseHTTPRequestHandler):
    def do_POST(self) -> None:
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        out = {
            "id": "x", "object": "chat.completion", "created": 0, "model": body["model"],
            "choices": [{"index": 0, "finish_reason": "stop", "message": reply(body)}],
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
def fake_agent() -> Iterator[str]:
    server = ThreadingHTTPServer(("0.0.0.0", 0), FakeAgent)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield f"http://host.docker.internal:{server.server_address[1]}/v1"
    finally:
        server.shutdown()


def test_data_chat_cites_the_papers(fake_agent: str) -> None:
    c = client("owner@example.org")
    project = c.post("/projects", json={"title": "Data chat with papers"}).json()["id"]
    try:
        up = c.post(f"/projects/{project}/datasets", files={"file": ("people.csv", CSV)})
        assert up.status_code == 201
        assert wait_ready(c, project, up.json()["id"])["status"] == "ready"
        put = c.put(
            f"/projects/{project}/llm",
            json={"provider": "custom", "base_url": fake_agent, "model": "fake"},
        )
        assert put.status_code == 200, put.text
        chat = c.post(f"/projects/{project}/chats", json={}).json()["id"]
        path = f"/projects/{project}/chats/{chat}/messages"

        paper = c.post(
            f"/projects/{project}/papers", files={"file": ("a.pdf", PAPER, "application/pdf")}
        ).json()["id"]
        assert wait_paper(c, project, paper) == "ready"

        # Without chosen papers the question reads the data only, even though a paper is ready.
        SEEN.clear()
        code, events = ask(c, path, {"content": "What does the literature say?"})
        assert code == 200, events
        assert SEEN and all("search_papers" not in s["tools"] for s in SEEN)
        done = next(e for e in events if e["type"] == "done")["message"]
        assert done["paper_citations"] == []

        # Papers that are not this project's (or not read) cannot be chosen.
        code, body = ask(c, path, {"content": "Anything?", "paper_ids": [10**9]})
        assert code == 409, body

        SEEN.clear()
        code, events = ask(
            c, path, {"content": "What does the literature say about sleep?", "paper_ids": [paper]}
        )
        assert code == 200, events
        assert "search_papers" in SEEN[0]["tools"]
        steps = [e["step"]["tool"] for e in events if e["type"] == "step"]
        assert steps == ["search_papers"]
        done = next(e for e in events if e["type"] == "done")["message"]
        assert done["kind"] == "answer", done
        [cite] = done["paper_citations"]
        assert cite["ref"] == "R1" and cite["verified"] and cite["paper_id"] == paper
        assert cite["page"] == 1 and cite["passage_id"]

        # Saved with the message; the question records how many papers it was sent with.
        messages = c.get(f"/projects/{project}/chats/{chat}").json()["messages"]
        assert messages[-1]["paper_citations"] == done["paper_citations"]
        assert [m["paper_scope"] for m in messages if m["role"] == "user"] == [None, {"count": 1}]
    finally:
        c.delete(f"/projects/{project}")
