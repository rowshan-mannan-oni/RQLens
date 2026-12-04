"""Private and shared chats (paper chat, version 3), and exporting an answer with references.

A new chat is seen only by the person who started it until they share it with the project;
then others see who started it and who asked each question. Only the chat's owner or the
project's owner may share, rename or delete it. Skipped unless RQLENS_API_URL is set (see
test_sharing_api.py); the AI is the fake model of test_paper_sweep_api.py.
"""

from typing import Any

import pytest

from tests.integration.test_manual_extraction_api import PAPER, URL, client, wait_paper
from tests.integration.test_paper_sweep_api import fake_model, wait_sweep  # noqa: F401

pytestmark = pytest.mark.skipif(not URL, reason="needs a running API (RQLENS_API_URL)")

OWNER = "owner@example.org"
EDITOR = "coauthor@example.org"
VIEWER = "reader@example.org"


def ids(chats: list[dict[str, Any]]) -> set[int]:
    return {c["id"] for c in chats}


def test_private_and_shared_chats(fake_model: str) -> None:  # noqa: F811
    owner, editor, viewer = client(OWNER), client(EDITOR), client(VIEWER)
    project = owner.post("/projects", json={"title": "Chat sharing test"}).json()["id"]
    try:
        for email, role in ((EDITOR, "editor"), (VIEWER, "viewer")):
            added = owner.post(f"/projects/{project}/members", json={"email": email, "role": role})
            assert added.status_code in (200, 201), added.text
        for kind in ("chats", "paper-chats"):
            base = f"/projects/{project}/{kind}"
            mine = owner.post(base, json={}).json()
            assert (mine["shared"], mine["mine"], mine["can_manage"]) == (False, True, True)
            assert mine["started_by"] is None

            # Private: nobody else sees it, not even by its address.
            assert mine["id"] not in ids(editor.get(base).json())
            assert editor.get(f"{base}/{mine['id']}").status_code == 404
            assert viewer.get(f"{base}/{mine['id']}").status_code == 404
            assert editor.patch(f"{base}/{mine['id']}", json={"shared": True}).status_code == 404

            # Shared: everyone in the project sees it and who started it.
            shared = owner.patch(f"{base}/{mine['id']}", json={"shared": True}).json()
            assert shared["shared"] is True
            seen = next(c for c in viewer.get(base).json() if c["id"] == mine["id"])
            assert (seen["mine"], seen["can_manage"], seen["started_by"]) == (False, False, OWNER)
            # Only its owner (or the project's) may rename, unshare or delete it.
            assert editor.patch(f"{base}/{mine['id']}", json={"title": "x"}).status_code == 403
            assert editor.delete(f"{base}/{mine['id']}").status_code == 403
            assert viewer.patch(f"{base}/{mine['id']}", json={"shared": False}).status_code == 403
            renamed = owner.patch(f"{base}/{mine['id']}", json={"title": "Methods"}).json()
            assert renamed["title"] == "Methods"

            # The editor's own chat is private to them, even from the project's owner; once
            # shared, the project's owner may manage it too.
            theirs = editor.post(base, json={}).json()["id"]
            assert owner.get(f"{base}/{theirs}").status_code == 404
            editor.patch(f"{base}/{theirs}", json={"shared": True})
            from_owner = next(c for c in owner.get(base).json() if c["id"] == theirs)
            assert from_owner["can_manage"] and from_owner["started_by"] == EDITOR
            assert owner.delete(f"{base}/{theirs}").status_code == 204

            # Unsharing hides it again.
            owner.patch(f"{base}/{mine['id']}", json={"shared": False})
            assert editor.get(f"{base}/{mine['id']}").status_code == 404
            assert viewer.post(base, json={}).status_code == 403  # viewers cannot start chats
    finally:
        owner.delete(f"/projects/{project}")


def test_export_shows_who_asked_and_the_references(fake_model: str) -> None:  # noqa: F811
    owner, editor = client(OWNER), client(EDITOR)
    project = owner.post("/projects", json={"title": "Chat export test"}).json()["id"]
    try:
        owner.post(f"/projects/{project}/members", json={"email": EDITOR, "role": "editor"})
        paper = owner.post(
            f"/projects/{project}/papers", files={"file": ("a.pdf", PAPER, "application/pdf")}
        ).json()["id"]
        assert wait_paper(owner, project, paper) == "ready"
        owner.put(
            f"/projects/{project}/llm",
            json={"provider": "custom", "base_url": fake_model, "model": "fake"},
        )
        base = f"/projects/{project}/paper-chats"
        chat = owner.post(base, json={}).json()["id"]
        owner.patch(f"{base}/{chat}", json={"shared": True})

        # The editor asks each paper in the owner's shared chat.
        started = editor.post(f"{base}/{chat}/sweeps", json={"question": "What was measured?"})
        assert started.status_code == 201, started.text
        sweep = wait_sweep(editor, f"{base}/{chat}/sweeps/{started.json()['id']}")
        assert sweep["counts"] == {"done": 1}

        question, reply = owner.get(f"{base}/{chat}").json()["messages"]
        assert question["asked_by"] == EDITOR
        assert editor.get(f"{base}/{chat}").json()["messages"][0]["asked_by"] is None  # own

        md = owner.get(f"{base}/{chat}/export", params={"format": "md"})
        assert md.status_code == 200 and md.headers["content-type"].startswith("text/markdown")
        assert 'filename="what-was-measured' in md.headers["content-disposition"]
        text = md.text
        assert text.startswith("# What was measured?")
        assert f"asked by {EDITOR}" in text and "| \\[1\\] " in text and "## References" in text
        assert "    - p. 1: “" in text  # the quoted sentence, under its paper

        one = owner.get(f"{base}/{chat}/export", params={"message_id": reply["id"]})
        assert one.status_code == 200 and "What was measured?" in one.text
        missing = owner.get(f"{base}/{chat}/export", params={"message_id": question["id"]})
        assert missing.status_code == 404  # a question is not an answer

        bib = owner.get(f"{base}/{chat}/export", params={"format": "bib"})
        assert bib.status_code == 200 and bib.text.startswith("@article{")
        pdf = owner.get(f"{base}/{chat}/export", params={"format": "pdf"})
        assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")

        stranger = client("stranger@example.org")
        assert stranger.get(f"{base}/{chat}/export").status_code == 404
    finally:
        owner.delete(f"/projects/{project}")
