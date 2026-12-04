"""paper sweeps: a question asked of every chosen paper, one answer per paper

Revision ID: f1c3a7d9e2b4
Revises: e4b7c9a1f2d3
Create Date: 2026-12-05 10:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "f1c3a7d9e2b4"
down_revision: str | None = "e4b7c9a1f2d3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _fk(column: str, table: str, target: str, *, nullable: bool = False,
        ondelete: str = "CASCADE") -> sa.Column[int]:  # fmt: skip
    return sa.Column(
        column,
        sa.Integer(),
        sa.ForeignKey(
            f"{target}.id", name=op.f(f"fk_{table}_{column}_{target}"), ondelete=ondelete
        ),
        nullable=nullable,
    )


def upgrade() -> None:
    op.create_table(
        "paper_sweeps",
        sa.Column("id", sa.Integer(), primary_key=True),
        _fk("project_id", "paper_sweeps", "projects"),
        _fk("message_id", "paper_sweeps", "messages"),
        sa.Column("question", sa.Text(), nullable=False),
        sa.Column("column_json", postgresql.JSONB(), nullable=False),
        sa.Column("reuse_json", postgresql.JSONB(), nullable=True),
        sa.Column("estimate_json", postgresql.JSONB(), nullable=True),
        _fk("created_by", "paper_sweeps", "users", nullable=True, ondelete="SET NULL"),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    for column in ("project_id", "message_id", "created_by"):
        op.create_index(op.f(f"ix_paper_sweeps_{column}"), "paper_sweeps", [column])

    op.create_table(
        "paper_sweep_answers",
        sa.Column("id", sa.Integer(), primary_key=True),
        _fk("sweep_id", "paper_sweep_answers", "paper_sweeps"),
        _fk("paper_id", "paper_sweep_answers", "papers"),
        sa.Column("status", sa.String(16), server_default="queued", nullable=False),
        sa.Column("source", sa.String(16), nullable=True),
        sa.Column("value_json", postgresql.JSONB(), nullable=True),
        sa.Column("citations_json", postgresql.JSONB(), nullable=True),
        sa.Column("confidence", sa.String(8), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("usage_json", postgresql.JSONB(), nullable=True),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.UniqueConstraint("sweep_id", "paper_id", name=op.f("uq_paper_sweep_answers_sweep_id")),
    )
    for column in ("sweep_id", "paper_id"):
        op.create_index(op.f(f"ix_paper_sweep_answers_{column}"), "paper_sweep_answers", [column])


def downgrade() -> None:
    op.drop_table("paper_sweep_answers")
    op.drop_table("paper_sweeps")
