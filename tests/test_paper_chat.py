"""Paper chat without a database or a real model: chunking, the search query, rank fusion,
the statement check and the answer loop (scripted model)."""

from types import SimpleNamespace

import pytest

from api.papers.chat import AnswerIn, Context, PaperRef, StatementIn, answer, check_statement
from api.papers.retrieval import build_chunks, fts_query, fuse, per_paper_cap
from tests.test_rq import scripted_client


def passage(ordinal, text, *, paper_id=1, page=1, section="Methods", kind="sentence"):
    return SimpleNamespace(
        id=paper_id * 1000 + ordinal,
        paper_id=paper_id,
        ordinal=ordinal,
        label=f"P{page}-S{ordinal}",
        page=page,
        section=section,
        section_kind=(section or "body").lower(),
        kind=kind,
        text=text,
    )


# --- chunks ------------------------------------------------------------------------------------


def test_chunks_follow_sections_skip_references_and_keep_captions_apart():
    ps = [
        passage(0, "We study sleep.", section="Abstract"),
        passage(1, "Students slept eight hours.", section="Methods"),
        passage(2, "They recalled words.", section="Methods"),
        passage(3, "Table 1: Recall by group.", section="Methods", kind="caption"),
        passage(4, "Recall rose.", section="Results"),
        passage(5, "[1] Smith J. Sleep. 2020.", section="References", kind="reference"),
    ]
    chunks = build_chunks(ps)
    assert [(c.first_ordinal, c.last_ordinal) for c in chunks] == [(0, 0), (1, 2), (3, 3), (4, 4)]
    assert chunks[1].text == "Students slept eight hours. They recalled words."
    assert chunks[1].section_kind == "methods"


def test_long_runs_are_split():
    ps = [passage(i, "word " * 60) for i in range(10)]  # 300 characters each
    chunks = build_chunks(ps)
    assert all(len(c.text) <= 900 for c in chunks)
    assert [c.first_ordinal for c in chunks] == [0, 2, 4, 6, 8]  # two fit, three do not


# --- search ------------------------------------------------------------------------------------


def test_fts_query_ors_plain_words_only():
    assert fts_query("Which papers used a randomised design (n = 120)?") == (
        "which | papers | used | randomised | design | 120"
    )
    assert fts_query("!!! ' & | :*") is None  # nothing that could break to_tsquery
    assert fts_query("Müller's RCT") == "müller | rct"


def test_fuse_rewards_agreement_between_rankings():
    scores = fuse([[1, 2, 3], [3, 4]])
    assert max(scores, key=lambda k: scores[k]) == 3  # in both lists
    assert scores[1] > scores[2] == scores[4]  # otherwise by rank: both 2 and 4 are second


def test_per_paper_cap_loosens_for_few_papers():
    assert per_paper_cap(1) > per_paper_cap(3) > per_paper_cap(40)


# --- statements --------------------------------------------------------------------------------

PAPERS = [
    PaperRef(1, "Sleep and memory", ["A. Okafor", "B. Li"], 2023, "sleep.pdf"),
    PaperRef(2, "Exercise and mood", ["C. Diaz"], 2021, "mood.pdf"),
]
PASSAGES = {
    1: [
        passage(4, "In total, 120 students were randomly assigned to two sleep schedules."),
        passage(5, "Students who slept eight hours recalled 23% more words."),
    ],
    2: [passage(2, "Forty adults walked daily for six weeks.", paper_id=2)],
}


@pytest.fixture
def ctx():
    return Context.build(PAPERS, PASSAGES)


def test_context_numbers_papers_and_labels_passages(ctx):
    assert set(ctx.passages) == {"1:P1-S4", "1:P1-S5", "2:P1-S2"}
    message = ctx.message("Who was randomised?")
    assert "[1] Sleep and memory — A. Okafor, B. Li (2023)" in message
    assert "[2:P1-S2] Forty adults walked daily" in message


def test_papers_without_passages_are_not_shown():
    ctx = Context.build(PAPERS, {2: PASSAGES[2]})
    assert [p.id for p in ctx.papers] == [2] and "1:P1-S2" in ctx.passages


def cite(passage_id, quote):
    return {"passage": passage_id, "quote": quote}


def test_check_statement_verifies_quotes_and_numbers(ctx):
    good = check_statement(
        StatementIn(
            text="Okafor et al. (2023) randomised 120 students.",
            citations=[cite("1:P1-S4", "120 students were randomly assigned")],
        ),
        ctx,
    )
    assert good.verified and good.citations[0].paper_id == 1
    assert good.citations[0].passage_id == 1004 and good.citations[0].page == 1

    wrong_number = check_statement(
        StatementIn(
            text="They randomised 150 students.",
            citations=[cite("1:P1-S4", "students were randomly assigned")],
        ),
        ctx,
    )
    assert not wrong_number.verified and "150" in wrong_number.problems[0]

    unknown = check_statement(
        StatementIn(text="Adults walked.", citations=[cite("3:P1-S1", "walked")]), ctx
    )
    assert "not one of the passages shown" in unknown.problems[0]

    invented_quote = check_statement(
        StatementIn(
            text="Adults walked daily.", citations=[cite("2:P1-S2", "adults ran every morning")]
        ),
        ctx,
    )
    assert not invented_quote.verified and not invented_quote.citations[0].verified


def test_uncited_link_is_fine_but_an_uncited_claim_is_not(ctx):
    assert check_statement(StatementIn(text="In short, both studies agree."), ctx).verified
    claim = check_statement(StatementIn(text="Diaz (2021) found walking helps."), ctx)
    assert claim.problems == ["this statement has no citation"]


# --- the answer loop ---------------------------------------------------------------------------


def reply(statements, answered=True, reason=None):
    return AnswerIn(answered=answered, statements=statements, reason=reason).model_dump()


GOOD = {
    "text": "Okafor et al. (2023) randomly assigned 120 students.",
    "citations": [cite("1:P1-S4", "120 students were randomly assigned")],
}
MOOD = {
    "text": "Diaz (2021) had forty adults walk daily.",
    "citations": [cite("2:P1-S2", "Forty adults walked daily")],
}


async def test_answer_keeps_a_checked_answer_and_numbers_sources(ctx):
    client, requests = scripted_client([reply([MOOD, GOOD])])
    out = await answer(client, "Who did what?", ctx)
    assert out.kind == "answer" and not out.retried and out.calls == 1
    assert all(s.verified for s in out.statements)
    assert out.cited_papers() == [2, 1]  # in the order the answer cites them
    assert requests[0]["messages"][-1]["content"].startswith("Question: Who did what?")


async def test_answer_sends_failing_statements_back_once(ctx):
    bad = {**GOOD, "text": "Okafor et al. (2023) randomly assigned 150 students."}
    client, requests = scripted_client([reply([bad]), reply([GOOD])])
    out = await answer(client, "How many students?", ctx)
    assert out.retried and out.calls == 2
    assert [s.verified for s in out.statements] == [True]
    assert "150" in requests[1]["messages"][-1]["content"]


async def test_answer_keeps_the_first_answer_marked_when_the_fix_is_worse(ctx):
    bad = {**GOOD, "text": "Okafor et al. (2023) randomly assigned 150 students."}
    worse = {"text": "They had 999 people.", "citations": [cite("9:P1-S1", "x")]}
    client, _ = scripted_client([reply([bad, MOOD]), reply([worse, worse])])
    out = await answer(client, "How many?", ctx)
    assert [s.verified for s in out.statements] == [False, True]


async def test_not_answered_gives_the_reason(ctx):
    client, _ = scripted_client(
        [reply([], answered=False, reason="No passage reports effect sizes.")]
    )
    out = await answer(client, "What were the effect sizes?", ctx)
    assert out.kind == "not_found" and out.text == "No passage reports effect sizes."


async def test_history_is_sent_before_the_question(ctx):
    client, requests = scripted_client([reply([GOOD])])
    await answer(client, "And how many?", ctx, history=[("Who was randomised?", "Students.")])
    roles = [m["role"] for m in requests[0]["messages"]]
    assert roles == ["system", "user", "assistant", "user"]
    assert requests[0]["messages"][1]["content"] == "Earlier question: Who was randomised?"
