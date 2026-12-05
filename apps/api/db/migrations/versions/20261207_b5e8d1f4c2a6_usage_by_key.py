"""usage in tokens: drop the USD cost, record each AI call's provider and key

Costs were estimates from a price table that was empty by default, so they read $0. Usage is
now shown as tokens per project, model, provider and key (the project's own key or the
server's, with its last four characters). Calls made before this change have no provider or key.

Revision ID: b5e8d1f4c2a6
Revises: a7d2e5c8b1f3
Create Date: 2026-12-07 10:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "b5e8d1f4c2a6"
down_revision: str | None = "a7d2e5c8b1f3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("llm_calls", sa.Column("provider", sa.String(32), nullable=True))
    op.add_column("llm_calls", sa.Column("key_source", sa.String(16), nullable=True))
    op.add_column("llm_calls", sa.Column("key_hint", sa.String(16), nullable=True))
    op.drop_column("llm_calls", "cost_usd")
    op.drop_column("eval_results", "cost_usd")


def downgrade() -> None:
    op.add_column("eval_results", sa.Column("cost_usd", sa.Numeric(12, 6), nullable=True))
    op.add_column(
        "llm_calls",
        sa.Column("cost_usd", sa.Numeric(12, 6), server_default="0", nullable=False),
    )
    op.drop_column("llm_calls", "key_hint")
    op.drop_column("llm_calls", "key_source")
    op.drop_column("llm_calls", "provider")
