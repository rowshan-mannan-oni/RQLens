"""Ask each paper: the question as a column, and the estimate shown before running."""

from api.papers.sweep import OUTPUT_TOKENS, estimate, question_column
from api.review.extract import LONG_PAPER_CHARS


def test_question_as_a_column() -> None:
    text = question_column("What sample size did each study use?", "number")
    assert text.key == "answer" and text.kind == "number"
    assert text.label == "What sample size did each study use?"
    assert text.instructions.startswith("What sample size") and "single number" in text.instructions

    yes_no = question_column("Was the study randomised?", "yes_no")
    assert yes_no.kind == "category" and yes_no.options == ["Yes", "No"]

    long = question_column("why " * 100, "text")
    assert len(long.label) == 120 and long.label.endswith("…")
    assert question_column("Which datasets?", "list").kind == "list"


def test_estimate_counts_papers_and_caps_long_ones() -> None:
    column = question_column("Which limitations?", "text")
    chars = {1: 4_000, 2: 10 * LONG_PAPER_CHARS, 3: 8_000}
    est = estimate(chars, [1, 2], 1, model="m", column=column)
    assert (est.papers, est.reused, est.ask) == (3, 1, 2)
    assert est.output_tokens == 2 * OUTPUT_TOKENS
    one_long = estimate(chars, [2], 0, model="m", column=column)
    one_short = estimate(chars, [1], 0, model="m", column=column)
    # A long paper costs what extraction sends at most, not its whole text.
    assert one_long.input_tokens - one_short.input_tokens == (LONG_PAPER_CHARS - 4_000) // 4
    # The "up to" figure allows for retries.
    assert est.max_tokens > est.input_tokens + est.output_tokens
    assert "cost_usd" not in est.to_json()

    none = estimate({}, [], 4, model="m", column=column)
    assert none.ask == 0 and none.input_tokens == 0 and none.max_tokens == 0
