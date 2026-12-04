"""Exporting a paper chat: citation markers, the reference list with quotes, and sweeps."""

from datetime import date

from api.papers.chat_export import cited_ids, reference, render_markdown, short_name, turns

PAPERS = {
    7: {
        "id": 7,
        "filename": "a.pdf",
        "title": "Sleep and memory",
        "authors_json": ["Ana Silva", "Ben Okafor"],
        "year": 2021,
        "venue": "Journal of Sleep",
        "doi": "10.1/abc",
    },
    9: {"id": 9, "filename": "b.pdf", "title": None, "authors_json": None, "year": None},
}


def cite(paper: int, page: int, quote: str, verified: bool = True) -> dict[str, object]:
    return {"paper_id": paper, "page": page, "quote": quote, "verified": verified}


ANSWER_7 = {
    "paper_id": 7,
    "status": "done",
    "value": 40.0,
    "source": "llm",
    "citations": [cite(7, 1, "40 adults")],
}
ANSWER_9 = {"paper_id": 9, "status": "not_found", "value": None, "source": "table", "citations": []}

MESSAGES = [
    {"id": 1, "role": "user", "content": "What did they find?", "scope": {"count": 2}},
    {
        "id": 2,
        "role": "assistant",
        "kind": "answer",
        "content": "",
        "statements": [
            {"text": "Sleep helped recall.", "citations": [cite(9, 2, "recall rose")]},
            {
                "text": "The effect was small.",
                "citations": [cite(7, 4, "a small effect", False), cite(9, 2, "recall rose")],
                "verified": False,
            },
        ],
    },
    {
        "id": 3,
        "role": "user",
        "content": "Sample size?",
        "mode": "each",
        "scope": {"count": 2},
        "asked_by": "kim@example.org",
    },
    {
        "id": 4,
        "role": "assistant",
        "kind": "sweep",
        "content": "",
        "sweep": {"answers": [ANSWER_7, ANSWER_9]},
    },
]


def test_turns_pairs_questions_with_replies() -> None:
    assert [(q["id"], r["id"]) for q, r in turns(MESSAGES)] == [(1, 2), (3, 4)]
    assert [(q["id"], r["id"]) for q, r in turns(MESSAGES, 4)] == [(3, 4)]
    assert turns(MESSAGES, 99) == []
    assert cited_ids(turns(MESSAGES)) == [9, 7]


def test_markdown_numbers_papers_in_citation_order() -> None:
    text, order = render_markdown("Chat", turns(MESSAGES), PAPERS, date(2026, 12, 6))
    assert order == [9, 7]  # paper 9 is cited first
    assert "Exported from RQ Lens on 6 December 2026" in text
    answer = (
        "Sleep helped recall. [1, p. 2] The effect was small. [2, p. 4; 1, p. 2] *(unverified)*"
    )
    assert answer in text
    assert "*Asked of each of 2 papers · asked by kim@example.org*" in text
    # The sweep: one row per paper, numbered like the answer's citations.
    assert "| \\[2\\] Silva et al. (2021) | 40 | p. 1 |" in text
    assert "| \\[1\\] b.pdf | *Not reported* | from the review table |" in text
    # The references list each quoted sentence once, under its paper.
    refs = text.split("## References")[1]
    assert refs.count("“recall rose”") == 1
    entry = "2. Ana Silva, Ben Okafor (2021). *Sleep and memory*. Journal of Sleep."
    assert f"{entry} https://doi.org/10.1/abc" in refs
    assert "    - p. 4: “a small effect” *(unverified)*" in refs


def test_one_answer_and_names() -> None:
    text, order = render_markdown("Sample size?", turns(MESSAGES, 4), PAPERS, date(2026, 1, 2))
    assert "What did they find?" not in text and order == [7, 9]
    assert short_name(None) == "A deleted paper" and short_name(PAPERS[9]) == "b.pdf"
    assert reference(PAPERS[9]) == "*b.pdf*."


def test_markdown_in_answers_is_kept_literal() -> None:
    messages = [
        {"id": 1, "role": "user", "content": "# heading?"},
        {"id": 2, "role": "assistant", "kind": "not_found", "content": "",
         "reason": "No *paper* says [this]."},
    ]  # fmt: skip
    text, order = render_markdown("t", turns(messages), {}, date(2026, 1, 2))
    assert "## \\# heading?" in text
    assert "No \\*paper\\* says \\[this\\]." in text and order == []
