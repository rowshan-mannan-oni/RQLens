"""review cell updated_by: who last set a cell, by hand or by asking the AI

Revision ID: d9a4f6b2c1e8
Revises: c3d8e2f1a7b5
Create Date: 2026-12-04 12:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d9a4f6b2c1e8"
down_revision: str | None = "c3d8e2f1a7b5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("review_cells", sa.Column("updated_by", sa.Integer(), nullable=True))
    op.create_index(op.f("ix_review_cells_updated_by"), "review_cells", ["updated_by"])
    op.create_foreign_key(
        op.f("fk_review_cells_updated_by_users"),
        "review_cells",
        "users",
        ["updated_by"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    op.drop_constraint(op.f("fk_review_cells_updated_by_users"), "review_cells", type_="foreignkey")
    op.drop_index(op.f("ix_review_cells_updated_by"), table_name="review_cells")
    op.drop_column("review_cells", "updated_by")
