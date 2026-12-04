"""Re-profiling a dataset against a running API and worker (Postgres, Redis, DuckDB).

Skipped unless RQLENS_API_URL is set (see test_sharing_api.py). Needs no AI model: the
upload's AI descriptions may be skipped, and re-profiling asks for none.
"""

import os
import time

import httpx
import jwt
import pytest

URL = os.environ.get("RQLENS_API_URL")
pytestmark = pytest.mark.skipif(not URL, reason="needs a running API (RQLENS_API_URL)")

CSV = b"id,age,joined\n1,34,2024-01-01\n2,41,2024-01-08\n3,29,2024-01-15\n4,52,2024-02-12\n"


def client(email: str) -> httpx.Client:
    now = int(time.time())
    claims = {"email": email, "name": email, "iss": "rq-lens-web", "aud": "rq-lens-api",
              "iat": now, "exp": now + 600}  # fmt: skip
    tok = jwt.encode(claims, os.environ.get("API_JWT_SECRET", ""), algorithm="HS256")
    return httpx.Client(base_url=URL or "", headers={"Authorization": "Bearer " + tok}, timeout=30)


def wait_ready(c: httpx.Client, project: int, dataset: int) -> dict:
    for _ in range(120):
        d = c.get(f"/projects/{project}/datasets/{dataset}/profile").json()["dataset"]
        if d["status"] in ("ready", "failed"):
            return d
        time.sleep(0.5)
    raise AssertionError("the dataset did not finish")


def test_reprofile_keeps_data_and_descriptions() -> None:
    c = client("owner@example.org")
    project = c.post("/projects", json={"title": "Re-profile test"}).json()["id"]
    try:
        up = c.post(f"/projects/{project}/datasets", files={"file": ("people.csv", CSV)})
        assert up.status_code == 201
        dataset = up.json()["id"]
        assert wait_ready(c, project, dataset)["status"] == "ready"

        before = c.get(f"/projects/{project}/datasets/{dataset}/profile").json()
        age = next(col for col in before["columns"] if col["name"] == "age")
        edit = c.patch(
            f"/projects/{project}/datasets/{dataset}/columns/{age['id']}",
            json={"description": "Age in years at sign-up"},
        )
        assert edit.status_code == 200

        r = c.post(f"/projects/{project}/datasets/{dataset}/reprofile")
        assert r.status_code == 202 and r.json()["status"] == "queued"
        assert c.post(f"/projects/{project}/datasets/{dataset}/reprofile").status_code == 409
        done = wait_ready(c, project, dataset)
        assert done["status"] == "ready" and done["error"] is None

        after = c.get(f"/projects/{project}/datasets/{dataset}/profile").json()
        assert after["dataset"]["row_count"] == 4
        assert [x["name"] for x in after["columns"]] == [x["name"] for x in before["columns"]]
        age = next(col for col in after["columns"] if col["name"] == "age")
        assert age["description"] == "Age in years at sign-up"
        assert age["description_source"] == "user"
        assert age["profile_json"]["numeric"]["max"] == 52
        # The weekly gap (2024-01-22 .. 2024-02-05) is reported with the current wording.
        assert any("Rows per week" in w["message"] for w in after["warnings"])
    finally:
        c.delete(f"/projects/{project}")
