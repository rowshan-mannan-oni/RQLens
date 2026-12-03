"""The research brief: what the researcher is trying to do with the project's data.

Every AI step that reads a research question (parse, map, explain, suggest) and the chat agent
see the brief with the project's topic, so a question is read in the light of the study it
belongs to. (The insight planner still sees the topic only: it plans tests between columns.)
"Accuracy" in a study that trains a model on the data is the model's error, not a column; the
brief is how the AI can know that.
"""

from typing import Any, Literal

from pydantic import BaseModel, Field

StudyType = Literal["data_analysis", "experiment", "method_evaluation", "mixed"]
DataRole = Literal["analysed", "benchmark", "both"]

STUDY_TYPE_TEXT = {
    "data_analysis": "analysing the data to describe or explain what it records",
    "experiment": "a controlled experiment: the researcher sets the conditions compared",
    "method_evaluation": "evaluating or comparing methods (for example models) that run on "
    "the data",
    "mixed": "both analysing the data and evaluating methods on it",
}
DATA_ROLE_TEXT = {
    "analysed": "the data is analysed directly",
    "benchmark": "the data is input to the researcher's method (training and test data); "
    "outcomes such as accuracy come from running the method, not from a column",
    "both": "the data is analysed directly and also used as input to the researcher's method",
}


class Definition(BaseModel):
    term: str = Field(min_length=1, max_length=120)
    meaning: str = Field(min_length=1, max_length=600)


class ResearchBrief(BaseModel):
    aim: str = Field(default="", max_length=3000)
    study_type: StudyType | None = None
    data_role: DataRole | None = None
    unit_of_analysis: str = Field(default="", max_length=300)
    definitions: list[Definition] = Field(default_factory=list, max_length=12)

    def is_empty(self) -> bool:
        return not (
            self.aim.strip()
            or self.study_type
            or self.data_role
            or self.unit_of_analysis.strip()
            or self.definitions
        )


def parse_brief(value: Any) -> ResearchBrief | None:
    """The stored brief, or None when it is missing, empty or no longer valid."""
    if not value:
        return None
    try:
        brief = ResearchBrief.model_validate(value)
    except ValueError:
        return None
    return None if brief.is_empty() else brief


def research_context(topic: str | None, brief: ResearchBrief | None) -> dict[str, Any]:
    """The project's research context as the AI sees it; empty when nothing is given."""
    out: dict[str, Any] = {}
    if topic and topic.strip():
        out["topic"] = topic.strip()
    if brief is None:
        return out
    if brief.aim.strip():
        out["aim"] = brief.aim.strip()
    if brief.study_type:
        out["study_type"] = STUDY_TYPE_TEXT[brief.study_type]
    if brief.data_role:
        out["how_the_data_is_used"] = DATA_ROLE_TEXT[brief.data_role]
    if brief.unit_of_analysis.strip():
        out["unit_of_analysis"] = brief.unit_of_analysis.strip()
    if brief.definitions:
        out["definitions"] = {d.term.strip(): d.meaning.strip() for d in brief.definitions}
    return out
