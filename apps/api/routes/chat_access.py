"""Who sees and manages a chat, for data chats and paper chats alike.

A new chat is private: only the person who started it sees it. Its owner can share it with
the project; everyone in the project then sees it, and editors may ask in it too, each
question showing who asked. Chats from before chats had owners have no `created_by` and are
shared. Only the chat's owner, or the project's owner, may share, rename or delete it.
"""

from collections.abc import Iterable, Sequence
from datetime import datetime

from fastapi import HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import ColumnElement, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from api.db.models import Chat, Message, Project, User


class ChatOut(BaseModel):
    id: int
    title: str
    created_at: datetime
    shared: bool
    mine: bool  # started by the user asking
    can_manage: bool  # may share, rename or delete it
    started_by: str | None  # email of whoever started it, when it was not the user


class ChatPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=300)
    shared: bool | None = None


def visible_to(user: User) -> ColumnElement[bool]:
    return or_(Chat.shared.is_(True), Chat.created_by == user.id)


async def visible_chat(
    session: AsyncSession, chat_id: int, project_id: int, kind: str, user: User
) -> Chat:
    """The chat, if this user may see it; 404 otherwise, as for a chat that does not exist."""
    chat = await session.get(Chat, chat_id)
    if (
        chat is None
        or chat.project_id != project_id
        or chat.kind != kind
        or not (chat.shared or chat.created_by == user.id)
    ):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Chat not found")
    return chat


def can_manage(chat: Chat, project: Project, user: User) -> bool:
    return chat.created_by == user.id or project.user_id == user.id


def require_manage(chat: Chat, project: Project, user: User) -> None:
    if not can_manage(chat, project, user):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "Only the person who started this chat, or the project's owner, can change it.",
        )


async def list_visible(
    session: AsyncSession, project: Project, kind: str, user: User
) -> list[ChatOut]:
    chats = (
        await session.scalars(
            select(Chat)
            .where(Chat.project_id == project.id, Chat.kind == kind, visible_to(user))
            .order_by(Chat.id.desc())
        )
    ).all()
    return await chats_out(session, chats, project, user)


async def chats_out(
    session: AsyncSession, chats: Sequence[Chat], project: Project, user: User
) -> list[ChatOut]:
    emails = await _emails(session, (c.created_by for c in chats))
    return [
        ChatOut(
            id=c.id,
            title=c.title,
            created_at=c.created_at,
            shared=c.shared,
            mine=c.created_by == user.id,
            can_manage=can_manage(c, project, user),
            started_by=(
                emails.get(c.created_by)
                if c.created_by is not None and c.created_by != user.id
                else None
            ),
        )
        for c in chats
    ]


async def chat_out(session: AsyncSession, chat: Chat, project: Project, user: User) -> ChatOut:
    return (await chats_out(session, [chat], project, user))[0]


def new_chat(project: Project, user: User, kind: str, title: str) -> Chat:
    return Chat(project_id=project.id, kind=kind, title=title, created_by=user.id, shared=False)


async def patch_chat(
    session: AsyncSession, chat: Chat, body: ChatPatch, project: Project, user: User
) -> ChatOut:
    require_manage(chat, project, user)
    if body.title is not None:
        chat.title = body.title.strip() or chat.title
    if body.shared is not None:
        chat.shared = body.shared
    await session.commit()
    await session.refresh(chat)
    return await chat_out(session, chat, project, user)


async def askers(session: AsyncSession, messages: Sequence[Message], user: User) -> dict[int, str]:
    """Who asked each question, by message id, for questions someone else asked."""
    others = [m for m in messages if m.role == "user" and m.user_id not in (None, user.id)]
    emails = await _emails(session, (m.user_id for m in others))
    return {m.id: emails[m.user_id] for m in others if m.user_id in emails}


async def _emails(session: AsyncSession, ids: Iterable[int | None]) -> dict[int, str]:
    wanted = {i for i in ids if i is not None}
    if not wanted:
        return {}
    rows = await session.execute(select(User.id, User.email).where(User.id.in_(wanted)))
    return {uid: email for uid, email in rows.all()}
