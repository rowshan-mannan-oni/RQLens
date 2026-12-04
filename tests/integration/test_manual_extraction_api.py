"""Literature tables filled by hand, with the AI only on request, against a running API and
worker. Skipped unless RQLENS_API_URL is set (see test_sharing_api.py).

Checks that a new table, a new column and a newly read paper start empty (no AI run), that a
value can be entered for a cell the AI never filled, and that "Fill with AI" (`only_empty`)
queues only the empty cells, leaving values entered by hand alone. Needs no AI model: the
queued cells may end as failed, which is fine here.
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


def tiny_pdf(lines: list[str]) -> bytes:
    """A one-page PDF with a few lines of text, xref offsets and all."""
    text = "BT /F1 12 Tf 72 720 Td 16 TL " + " ".join(f"({line}) Tj T*" for line in lines) + " ET"
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
        b"/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(text), text.encode()),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (i, body)
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    out += b"".join(b"%010d 00000 n \n" % o for o in offsets)
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (
        len(objects) + 1,
        xref,
    )
    return bytes(out)


PAPER = tiny_pdf([
    "Sleep and memory in students",
    "We study how sleep affects memory in 120 university students.",
    "Students who slept eight hours recalled more words than those who slept five.",
    "The sample was small and from one university.",
])  # fmt: skip


LATER = tiny_pdf(["Exercise and mood", "Walking daily improved mood in 40 adults."])


def wait_paper(c: httpx.Client, project: int, paper: int) -> str:
    for _ in range(120):
        status = c.get(f"/projects/{project}/papers/{paper}").json()["status"]
        if status not in ("queued", "parsing", "new"):
            return status
        time.sleep(0.5)
    raise AssertionError("the paper was not read")


def test_tables_start_empty_and_ai_fills_only_empty_cells() -> None:
    c = client("owner@example.org")
    project = c.post("/projects", json={"title": "Manual extraction test"}).json()["id"]
    try:
        paper = c.post(
            f"/projects/{project}/papers",
            files={"file": ("sleep.pdf", PAPER, "application/pdf")},
        ).json()["id"]
        assert wait_paper(c, project, paper) == "ready"

        table = c.post(f"/projects/{project}/review-tables", json={}).json()
        tid, keys = table["id"], [col["key"] for col in table["columns"]]
        assert table["cells"] == []  # no AI run on a new table
        time.sleep(1)  # nothing queued in the background either
        assert c.get(f"/projects/{project}/review-tables/{tid}").json()["cells"] == []

        # A new column starts empty too.
        added = c.post(
            f"/projects/{project}/review-tables/{tid}/columns",
            json={"column": {"label": "Sample size", "instructions": "How many people."}},
        ).json()
        assert added["cells"] == []
        keys = [col["key"] for col in added["columns"]]

        # Enter a value by hand for a cell the AI never filled.
        put = c.put(
            f"/projects/{project}/review-tables/{tid}/papers/{paper}/cells/{keys[-1]}",
            json={"value": "120 students"},
        )
        assert put.status_code == 200, put.text
        cell = put.json()
        assert (cell["source"], cell["status"], cell["value_json"]) == (
            "user", "done", "120 students"
        )  # fmt: skip
        bad = c.put(
            f"/projects/{project}/review-tables/{tid}/papers/{paper}/cells/nope",
            json={"value": "x"},
        )
        assert bad.status_code == 404

        # "Fill with AI" for the paper: every cell but the one entered by hand.
        fill = c.post(
            f"/projects/{project}/review-tables/{tid}/rerun",
            json={"paper_id": paper, "only_empty": True},
        ).json()
        assert fill == {"cells": len(keys) - 1, "papers": 1}
        cells = c.get(f"/projects/{project}/review-tables/{tid}").json()["cells"]
        mine = next(x for x in cells if x["column_key"] == keys[-1])
        assert mine["value_json"] == "120 students" and mine["source"] == "user"

        # A paper read after the table exists gets an empty row, not an AI run.
        later = c.post(
            f"/projects/{project}/papers",
            files={"file": ("later.pdf", LATER, "application/pdf")},
        ).json()["id"]
        assert wait_paper(c, project, later) == "ready"
        time.sleep(1.5)
        cells = c.get(f"/projects/{project}/review-tables/{tid}").json()["cells"]
        assert [x for x in cells if x["paper_id"] == later] == []

        # Asking again while they are queued or filled finds nothing new to fill, except the
        # new paper's row.
        again = c.post(
            f"/projects/{project}/review-tables/{tid}/rerun",
            json={"only_empty": True},
        ).json()
        assert again == {"cells": len(keys), "papers": 1}
        once_more = c.post(
            f"/projects/{project}/review-tables/{tid}/rerun",
            json={"only_empty": True},
        ).json()
        assert once_more == {"cells": 0, "papers": 0}
    finally:
        c.delete(f"/projects/{project}")
