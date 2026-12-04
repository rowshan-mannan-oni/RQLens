"""Who extracted what: each cell records who last set it, and `/review-tables/progress` sums it
up per paper. Runs against a running API and worker; skipped unless RQLENS_API_URL is set (see
test_sharing_api.py). Needs no AI model.
"""

import time
from typing import Any

import pytest

from tests.integration.test_manual_extraction_api import (
    LATER,
    PAPER,
    URL,
    client,
    wait_paper,
)

pytestmark = pytest.mark.skipif(not URL, reason="needs a running API (RQLENS_API_URL)")


def test_cells_record_who_set_them_and_progress_sums_up() -> None:
    owner = client("owner@example.org")
    editor = client("coauthor@example.org")
    project = owner.post("/projects", json={"title": "Extraction progress test"}).json()["id"]
    try:
        assert (
            owner.post(
                f"/projects/{project}/members",
                json={"email": "coauthor@example.org", "role": "editor"},
            ).status_code
            < 300
        )
        a = owner.post(
            f"/projects/{project}/papers", files={"file": ("a.pdf", PAPER, "application/pdf")}
        ).json()["id"]
        b = owner.post(
            f"/projects/{project}/papers", files={"file": ("b.pdf", LATER, "application/pdf")}
        ).json()["id"]
        assert wait_paper(owner, project, a) == "ready"
        assert wait_paper(owner, project, b) == "ready"

        table = owner.post(f"/projects/{project}/review-tables", json={}).json()
        tid, keys = table["id"], [col["key"] for col in table["columns"]]
        base = f"/projects/{project}/review-tables/{tid}"

        empty = owner.get(f"/projects/{project}/review-tables/progress").json()
        assert empty == [{"table_id": tid, "columns": len(keys), "papers": []}]

        # The owner fills two fields of paper a, the editor one; the editor clears one too.
        put = owner.put(f"{base}/papers/{a}/cells/{keys[0]}", json={"value": "x"}).json()
        assert put["updated_by_email"] == "owner@example.org"
        owner.put(f"{base}/papers/{a}/cells/{keys[1]}", json={"value": "y"})
        put = editor.put(f"{base}/papers/{a}/cells/{keys[2]}", json={"value": "z"}).json()
        assert put["updated_by_email"] == "coauthor@example.org"
        editor.put(f"{base}/papers/{a}/cells/{keys[3]}", json={"value": None})  # not found

        cells = owner.get(base).json()["cells"]
        by_key = {c["column_key"]: c["updated_by_email"] for c in cells}
        assert by_key[keys[0]] == "owner@example.org"
        assert by_key[keys[2]] == "coauthor@example.org"

        progress = owner.get(f"/projects/{project}/review-tables/progress").json()[0]
        assert progress["columns"] == len(keys)
        assert [p["paper_id"] for p in progress["papers"]] == [a]  # b is not started
        pa = progress["papers"][0]
        assert pa["done"] == 4 and pa["filling"] == 0
        assert [(c["email"], c["by_hand"], c["by_ai"]) for c in pa["contributors"]] == [
            ("coauthor@example.org", 2, 0),
            ("owner@example.org", 2, 0),
        ]
        assert pa["last_edit_by"] == "coauthor@example.org"

        # Asking the AI to fill paper b records the editor as the one who asked.
        fill = editor.post(f"{base}/rerun", json={"paper_id": b, "only_empty": True})
        assert fill.status_code == 202, fill.text
        cells = [c for c in owner.get(base).json()["cells"] if c["paper_id"] == b]
        assert cells and {c["updated_by_email"] for c in cells} == {"coauthor@example.org"}

        # The AI can be asked again, as often as wanted, about a value typed in: the value
        # stays, the field shows as filling meanwhile, and its status comes back after.
        cell_url = f"{base}/papers/{a}/cells/{keys[0]}"
        for _ in range(2):
            again = owner.post(f"{base}/rerun", json={"paper_id": a, "column_key": keys[0]})
            assert again.status_code == 202 and again.json()["cells"] == 1, again.text

        def mine() -> dict[str, Any]:
            return next(
                c
                for c in owner.get(base).json()["cells"]
                if c["paper_id"] == a and c["column_key"] == keys[0]
            )

        cell = mine()
        assert (cell["value_json"], cell["source"]) == ("x", "user")
        for _ in range(600):  # a real AI model can take minutes
            cell = mine()
            if cell["status"] not in ("queued", "running"):
                break
            time.sleep(0.5)
        assert (cell["status"], cell["value_json"], cell["source"]) == ("done", "x", "user")
        # Beside it: the AI's answer, or why it could not answer (no model in a test setup).
        assert cell["ai_json"] is not None or cell["note"].startswith("The AI could not answer")
        assert owner.put(cell_url, json={"value": "x2"}).json()["status"] == "done"

        # Only members can read it.
        stranger = client("stranger@example.org")
        assert stranger.get(f"/projects/{project}/review-tables/progress").status_code == 404
    finally:
        owner.delete(f"/projects/{project}")
