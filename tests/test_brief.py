from api.brief import Definition, ResearchBrief, parse_brief, research_context
from api.rq.mapper import context_block


def test_empty_or_invalid_briefs_count_as_none() -> None:
    assert parse_brief(None) is None
    assert parse_brief({}) is None
    assert parse_brief({"aim": "  "}) is None
    assert parse_brief({"study_type": "astrology"}) is None  # no longer valid: ignored
    assert parse_brief({"aim": "Study X."}) == ResearchBrief(aim="Study X.")


def test_research_context_spells_out_the_choices() -> None:
    brief = ResearchBrief(
        aim=" Federated learning for story-point estimation. ",
        study_type="method_evaluation",
        data_role="benchmark",
        unit_of_analysis="an issue, within a project",
        definitions=[Definition(term="accuracy", meaning="mean absolute error")],
    )
    out = research_context("Effort estimation", brief)
    assert out["topic"] == "Effort estimation"
    assert out["aim"] == "Federated learning for story-point estimation."
    assert "evaluating or comparing methods" in out["study_type"]
    assert "not from a column" in out["how_the_data_is_used"]
    assert out["definitions"] == {"accuracy": "mean absolute error"}


def test_no_context_adds_nothing_to_the_prompt() -> None:
    assert research_context(None, None) == {} and research_context("  ", None) == {}
    assert context_block({}) == ""
    assert (
        context_block({"topic": "x"}) == '<research_context>\n{"topic": "x"}\n</research_context>\n'
    )
