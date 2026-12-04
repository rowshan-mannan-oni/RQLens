"""passage chunks for paper chat: full-text and embedding search over a project's papers

Revision ID: e4b7c9a1f2d3
Revises: d9a4f6b2c1e8
Create Date: 2026-12-04 16:00:00.000000

Needs the pgvector extension (the pgvector/pgvector:pg16 image). Embeddings have no fixed
dimension because each project may use its own embedding model; a search only compares
vectors of one model (`embedding_model`), so it is exact (no ANN index), filtered to the
project's papers.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "e4b7c9a1f2d3"
down_revision: str | None = "d9a4f6b2c1e8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS vector")
    op.create_table(
        "passage_chunks",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "paper_id",
            sa.Integer(),
            sa.ForeignKey(
                "papers.id", name=op.f("fk_passage_chunks_paper_id_papers"), ondelete="CASCADE"
            ),
            nullable=False,
        ),
        sa.Column("first_ordinal", sa.Integer(), nullable=False),
        sa.Column("last_ordinal", sa.Integer(), nullable=False),
        sa.Column("page", sa.Integer(), nullable=False),
        sa.Column("section", sa.Text(), nullable=True),
        sa.Column("section_kind", sa.String(32), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("embedding_model", sa.String(200), nullable=True),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_passage_chunks")),
    )
    op.create_index(op.f("ix_passage_chunks_paper_id"), "passage_chunks", ["paper_id"])
    # Not in the ORM model: written and searched with SQL (see api/papers/retrieval.py).
    op.execute(
        "ALTER TABLE passage_chunks ADD COLUMN tsv tsvector "
        "GENERATED ALWAYS AS (to_tsvector('english', text)) STORED"
    )
    op.execute("ALTER TABLE passage_chunks ADD COLUMN embedding vector")
    op.execute("CREATE INDEX ix_passage_chunks_tsv ON passage_chunks USING gin (tsv)")

    op.add_column(
        "chats",
        sa.Column("kind", sa.String(16), nullable=False, server_default="data"),
    )


def downgrade() -> None:
    op.drop_column("chats", "kind")
    op.drop_table("passage_chunks")
    # The extension is left installed: other objects may use it.
