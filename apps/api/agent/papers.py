"""The project's papers as a source for the data chat.

The agent's `search_papers` tool returns passages of the project's ready papers, each with an
id (`R1`, `R2`, ... across the whole answer). The answer cites them as [R1] and lists each
citation with an exact quote; every quote is checked against the passage it names, the same
check paper chat uses.
"""

import logging
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from api.db.models import Paper
from api.llm.client import LLMClient
from api.papers import retrieval
from api.review.citations import FUZZY_THRESHOLD, quote_score

log = logging.getLogger(__name__)

SEARCH_LIMIT = 8  # chunks (about a paragraph each) per search
EMBED_AT_ASK = 4000  # chunks embedded while a question waits; the rest are found by words
MAX_CITATIONS = 20


@dataclass(frozen=True)
class Sentence:
    passage_id: int
    label: str
    page: int
    text: str


@dataclass(frozen=True)
class Found:
    """One search hit: a run of consecutive sentences of one paper."""

    paper_id: int
    paper: str  # "Title — Authors (Year)", as the model sees it
    year: int | None
    section: str | None
    sentences: tuple[Sentence, ...]

    @property
    def text(self) -> str:
        return " ".join(s.text for s in self.sentences)

    @property
    def page(self) -> int:
        return self.sentences[0].page


# query -> hits, best first
Search = Callable[[str], Awaitable[list[Found]]]


def paper_label(p: Paper) -> str:
    authors = p.authors_json or []
    who = ", ".join(authors[:3]) + (" et al." if len(authors) > 3 else "")
    label = p.title or p.filename
    if who:
        label += f" — {who}"
    if p.year:
        label += f" ({p.year})"
    return label


def database_search(
    session: AsyncSession, client: LLMClient, project_id: int, papers: Sequence[Paper]
) -> Search:
    """Search these papers with the same hybrid search as paper chat."""
    ids = [p.id for p in papers]
    by_id = {p.id: p for p in papers}
    prepared = False

    async def search(query: str) -> list[Found]:
        nonlocal prepared
        if not prepared:
            prepared = True
            await retrieval.ensure_chunks(session, ids)
        vector = None
        if client.embedding_model:
            try:
                await retrieval.embed_chunks(session, client, project_id, ids, limit=EMBED_AT_ASK)
                vector = (await client.embed([query], step="chat_papers", project_id=project_id))[0]
            except Exception as exc:  # the provider may not offer embeddings; words work
                await session.rollback()
                log.warning("data chat: paper embeddings unavailable: %s", exc)
        result = await retrieval.search(
            session,
            ids,
            query,
            query_vector=vector,
            embedding_model=client.embedding_model if vector is not None else None,
            limit=SEARCH_LIMIT,
        )
        by_paper = await retrieval.passages_for(session, result.hits)
        out: list[Found] = []
        for h in result.hits:
            rows = [
                p
                for p in by_paper.get(h.paper_id, [])
                if h.first_ordinal <= p.ordinal <= h.last_ordinal
            ]
            if not rows:
                continue
            paper = by_id[h.paper_id]
            out.append(
                Found(
                    paper_id=h.paper_id,
                    paper=paper_label(paper),
                    year=paper.year,
                    section=rows[0].section,
                    sentences=tuple(Sentence(p.id, p.label, p.page, p.text) for p in rows),
                )
            )
        return out

    return search


async def ready_papers(
    session: AsyncSession, project_id: int, paper_ids: Sequence[int]
) -> list[Paper]:
    """The project's papers among these ids that have been read, in a stable order."""
    if not paper_ids:
        return []
    return list(
        await session.scalars(
            select(Paper)
            .where(
                Paper.project_id == project_id,
                Paper.status == "ready",
                Paper.id.in_(list(paper_ids)),
            )
            .order_by(Paper.id)
        )
    )


@dataclass(frozen=True)
class PaperCitation:
    ref: str  # R3
    paper_id: int | None
    paper: str | None
    passage_id: int | None
    label: str | None
    page: int | None
    quote: str
    verified: bool

    def to_json(self) -> dict[str, Any]:
        return self.__dict__.copy()


def check_citations(raw: Any, shown: dict[str, Found]) -> list[PaperCitation]:
    """Check each {"passage": "R3", "quote": "..."} against the passage it names. The quote
    is pinned to the sentence it comes from, for the page and the highlight."""
    out: list[PaperCitation] = []
    if not isinstance(raw, list):
        return out
    for item in raw[:MAX_CITATIONS]:
        if not isinstance(item, dict):
            continue
        ref = str(item.get("passage") or item.get("ref") or "").strip().strip("[]")
        quote = str(item.get("quote") or "").strip()
        if not ref or not quote:
            continue
        found = shown.get(ref)
        if found is None:
            out.append(PaperCitation(ref, None, None, None, None, None, quote, False))
            continue
        verified = quote_score(quote, found.text) >= FUZZY_THRESHOLD
        best = max(found.sentences, key=lambda s: quote_score(quote, s.text))
        out.append(
            PaperCitation(
                ref,
                found.paper_id,
                found.paper,
                best.passage_id,
                best.label,
                best.page,
                quote,
                verified,
            )
        )
    return out
