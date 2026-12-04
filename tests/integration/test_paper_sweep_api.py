"""Ask each paper (paper chat, version 2) end to end: estimate, reuse of a table column, one
checked answer per paper from the worker, the sweep in the chat, and "add as a column".

The project's AI is a fake OpenAI-compatible server started here (reached from the API and
worker containers as host.docker.internal): for extraction it answers by quoting the first
passage it is shown that has a number. Skipped unless RQLENS_API_URL is set (see
test_sharing_api.py).
"""

import json
import re
import threading
import time
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import httpx
import pytest

from tests.integration.test_manual_extraction_api import LATER, PAPER, URL, client, wait_paper

pytestmark = pytest.mark.skipif(not URL, reason="needs a running API (RQLENS_API_URL)")

QUESTION = "What limitations do the authors report?"


def fake_extraction(prompt: str) -> dict[str, Any]:
    shown = re.findall(r"^\[(P\d+-S\d+)\] \(\w+\) (.+)$", prompt, flags=re.M)
    label, text = next(((k, t) for k, t in shown if re.search(r"\d", t)), shown[0])
    quote = " ".join(text.split()[:8])
    return {"cells": [{"column": "answer", "found": True, "value": quote, "confidence": "high",
                       "citations": [{"passage": label, "quote": quote}]}]}  # fmt: skip


class FakeModel(BaseHTTPRequestHandler):
    def do_POST(self) -> None:
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        prompt = next(m["content"] for m in body["messages"] if m["role"] == "user")
        content = json.dumps(fake_extraction(prompt)) if "<columns>" in prompt else "{}"
        out = {
            "id": "x", "object": "chat.completion", "created": 0, "model": body["model"],
            "choices": [{"index": 0, "finish_reason": "stop",
                         "message": {"role": "assistant", "content": content}}],
            "usage": {"prompt_tokens": 100, "completion_tokens": 20, "total_tokens": 120},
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
    server = ThreadingHTTPServer(("0.0.0.0", 0), FakeModel)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield f"http://host.docker.internal:{server.server_address[1]}/v1"
    finally:
        server.shutdown()


def wait_sweep(c: httpx.Client, path: str) -> dict[str, Any]:
    for _ in range(240):
        sweep = c.get(path).json()
        if sweep["finished"]:
            return sweep
        time.sleep(0.5)
    raise AssertionError(f"the sweep did not finish: {sweep['counts']}")


def test_ask_each_paper(fake_model: str) -> None:
    c = client("owner@example.org")
    project = c.post("/projects", json={"title": "Ask each paper test"}).json()["id"]
    try:
        a = c.post(
            f"/projects/{project}/papers", files={"file": ("a.pdf", PAPER, "application/pdf")}
        ).json()["id"]
        b = c.post(
            f"/projects/{project}/papers", files={"file": ("b.pdf", LATER, "application/pdf")}
        ).json()["id"]
        assert wait_paper(c, project, a) == "ready" and wait_paper(c, project, b) == "ready"
        put = c.put(
            f"/projects/{project}/llm",
            json={"provider": "custom", "base_url": fake_model, "model": "fake"},
        )
        assert put.status_code == 200, put.text

        # A table whose "Limitations" column already has paper a's value, typed in.
        table = c.post(f"/projects/{project}/review-tables", json={}).json()
        limits = next(col for col in table["columns"] if col["label"] == "Limitations")
        typed = c.put(
            f"/projects/{project}/review-tables/{table['id']}/papers/{a}/cells/{limits['key']}",
            json={"value": ["Small sample"]},
        )
        assert typed.status_code == 200, typed.text

        chat = c.post(f"/projects/{project}/paper-chats", json={}).json()["id"]
        base = f"/projects/{project}/paper-chats/{chat}/sweeps"

        # The estimate: both papers asked, no price configured, the column suggested.
        est = c.post(f"{base}/estimate", json={"question": QUESTION}).json()
        assert est["configured"] and est["message"] is None
        assert est["estimate"]["papers"] == 2 and est["estimate"]["ask"] == 2
        assert est["estimate"]["input_tokens"] > 0 and est["estimate"]["cost_usd"] is None
        [suggested] = est["suggestions"]
        assert suggested["column_key"] == limits["key"] and suggested["filled"] == 1

        reuse = {"table_id": table["id"], "column_key": limits["key"]}
        est = c.post(f"{base}/estimate", json={"question": QUESTION, "reuse": reuse}).json()
        assert est["estimate"]["reused"] == 1 and est["estimate"]["ask"] == 1

        # Run it: paper a from the table, paper b read by the AI with a checked citation.
        started = c.post(base, json={"question": QUESTION, "reuse": reuse})
        assert started.status_code == 201, started.text
        sweep = wait_sweep(c, f"{base}/{started.json()['id']}")
        answers = {x["paper_id"]: x for x in sweep["answers"]}
        assert answers[a]["source"] == "table" and answers[a]["value"] == ["Small sample"]
        assert answers[b]["source"] == "llm" and answers[b]["status"] == "done", answers[b]
        assert answers[b]["citations"][0]["verified"]
        assert sweep["counts"] == {"done": 2} and sweep["usage"]["llm_calls"] == 1

        # In the chat: the question asked of each paper, then the sweep.
        detail = c.get(f"/projects/{project}/paper-chats/{chat}").json()
        user, reply = detail["messages"]
        assert user["mode"] == "each" and user["scope"]["count"] == 2
        assert reply["kind"] == "sweep" and reply["sweep"]["id"] == sweep["id"]
        assert detail["chat"]["title"] == QUESTION

        # Add the answers to the table as a column.
        added = c.post(f"{base}/{sweep['id']}/column", json={"table_id": table["id"]})
        assert added.status_code == 201, added.text
        assert added.json()["filled"] == 2
        key = added.json()["column_key"]
        out = c.get(f"/projects/{project}/review-tables/{table['id']}").json()
        assert out["columns"][-1]["key"] == key and out["columns"][-1]["label"] == QUESTION
        cells = {x["paper_id"]: x for x in out["cells"] if x["column_key"] == key}
        assert cells[b]["status"] == "done" and cells[b]["citations_json"][0]["verified"]
        assert cells[b]["source"] == "llm" and cells[b]["updated_by_email"] == "owner@example.org"
        # A reused value keeps where it came from: typed in by hand.
        assert cells[a]["value_json"] == ["Small sample"] and cells[a]["source"] == "user"

        # Cancelling a finished sweep changes nothing; other people cannot see it.
        assert c.post(f"{base}/{sweep['id']}/cancel").json()["counts"] == {"done": 2}
        stranger = client("stranger@example.org")
        assert stranger.get(f"{base}/{sweep['id']}").status_code == 404
        assert stranger.post(f"{base}/estimate", json={"question": "x"}).status_code == 404
    finally:
        c.delete(f"/projects/{project}")
