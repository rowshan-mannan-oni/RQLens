"""private chats: who started a chat, whether it is shared, and who asked each question

Chats that already exist were seen by everyone in their project, so they are marked shared;
new chats start private to the person who starts them.

Revision ID: a7d2e5c8b1f3
Revises: f1c3a7d9e2b4
Create Date: 2026-12-06 10:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "a7d2e5c8b1f3"
down_revision: str | None = "f1c3a7d9e2b4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _user_fk(table: str, column: str) -> None:
    op.add_column(
        table,
        sa.Column(
            column,
            sa.Integer(),
            sa.ForeignKey("users.id", name=op.f(f"fk_{table}_{column}_users"), ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.create_index(op.f(f"ix_{table}_{column}"), table, [column])


def upgrade() -> None:
    _user_fk("chats", "created_by")
    op.add_column(
        "chats", sa.Column("shared", sa.Boolean(), server_default="false", nullable=False)
    )
    op.execute("UPDATE chats SET shared = true")  # everyone could see them until now
    _user_fk("messages", "user_id")


def downgrade() -> None:
    op.drop_index(op.f("ix_messages_user_id"), table_name="messages")
    op.drop_column("messages", "user_id")
    op.drop_column("chats", "shared")
    op.drop_index(op.f("ix_chats_created_by"), table_name="chats")
    op.drop_column("chats", "created_by")
