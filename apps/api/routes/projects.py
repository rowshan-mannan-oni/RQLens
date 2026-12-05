import asyncio
import shutil
from datetime import datetime

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field, field_validator
from redis.exceptions import LockError
from sqlalchemy import func, or_, select

from api import samples
from api.auth import CurrentUser
from api.brief import ResearchBrief, parse_brief
from api.db.models import (
    Chat,
    Dataset,
    Message,
    Paper,
    Project,
    ProjectMember,
    ResearchQuestion,
    User,
)
from api.limits import enforce_project_limit
from api.routes.deps import (
    PROCESSING,
    OwnedProject,
    OwnerProject,
    Queue,
    Session,
    duckdb_lock,
    project_role,
)
from api.storage import project_dir, upload_path

router = APIRouter(prefix="/projects", tags=["projects"])


class ProjectCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    topic: str | None = Field(default=None, max_length=5000)


class ProjectOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    topic: str | None
    # Read from Project.brief_json; null when no brief is set.
    brief: ResearchBrief | None = Field(default=None, validation_alias="brief_json")
    status: str
    share_samples: bool
    created_at: datetime
    role: str = "owner"  # owner | editor | viewer, for the signed-in user
    owner: str | None = None  # owner's name or email, on shared projects
    # Filled on the project list only: what the project holds and when it last changed.
    counts: dict[str, int] | None = None  # datasets, papers, questions
    last_activity: datetime | None = None

    @field_validator("brief", mode="before")
    @classmethod
    def _brief(cls, value: object) -> ResearchBrief | None:
        return value if isinstance(value, ResearchBrief) else parse_brief(value)


class ProjectUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    topic: str | None = Field(default=None, max_length=5000)
    # Replaces the whole brief; null or an empty brief removes it.
    brief: ResearchBrief | None = None
    share_samples: bool | None = None


@router.get("")
async def list_projects(user: CurrentUser, session: Session) -> list[ProjectOut]:
    """The user's own projects, then projects shared with them, most recently active first."""
    own = await session.scalars(
        select(Project).where(Project.user_id == user.id).order_by(Project.created_at.desc())
    )
    out = [ProjectOut.model_validate(p) for p in own]
    shared = await session.execute(
        select(Project, ProjectMember.role, User)
        .join(ProjectMember, ProjectMember.project_id == Project.id)
        .join(User, User.id == Project.user_id)
        .where(ProjectMember.email == user.email)
        .order_by(Project.created_at.desc())
    )
    for project, role, owner in shared:
        item = ProjectOut.model_validate(project)
        item.role, item.owner = role, owner.name or owner.email
        out.append(item)
    await _add_activity(session, user.id, out)
    # Most recently active first; your own projects before those shared with you.
    out.sort(key=lambda p: (p.role != "owner", -(p.last_activity or p.created_at).timestamp()))
    return out


async def _add_activity(session: Session, user_id: int, projects: list[ProjectOut]) -> None:
    """Counts of datasets, papers and research questions, and the latest of: the project's
    creation, a new dataset, paper or question, or a message in a chat this user can see."""
    ids = [p.id for p in projects]
    if not ids:
        return
    counts: dict[int, dict[str, int]] = {pid: {} for pid in ids}
    latest: dict[int, datetime] = {p.id: p.created_at for p in projects}

    def seen(pid: int, when: datetime | None) -> None:
        if when is not None and when > latest[pid]:
            latest[pid] = when

    for key, model in (("datasets", Dataset), ("papers", Paper), ("questions", ResearchQuestion)):
        rows = await session.execute(
            select(model.project_id, func.count(model.id), func.max(model.created_at))
            .where(model.project_id.in_(ids))
            .group_by(model.project_id)
        )
        for pid, n, when in rows:
            counts[pid][key] = int(n)
            seen(pid, when)
    visible = or_(Chat.shared.is_(True), Chat.created_by.is_(None), Chat.created_by == user_id)
    for pid, when in await session.execute(
        select(Chat.project_id, func.max(Message.created_at))
        .join(Message, Message.chat_id == Chat.id)
        .where(Chat.project_id.in_(ids), visible)
        .group_by(Chat.project_id)
    ):
        seen(pid, when)
    for p in projects:
        p.counts = {k: counts[p.id].get(k, 0) for k in ("datasets", "papers", "questions")}
        p.last_activity = latest[p.id]


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_project(body: ProjectCreate, user: CurrentUser, session: Session) -> ProjectOut:
    await enforce_project_limit(session, user.id)
    project = Project(user_id=user.id, title=body.title.strip(), topic=body.topic)
    session.add(project)
    await session.commit()
    await session.refresh(project)
    return ProjectOut.model_validate(project)


@router.post("/sample", status_code=status.HTTP_201_CREATED)
async def create_sample_project(user: CurrentUser, session: Session, queue: Queue) -> ProjectOut:
    """A ready-made project with a public dataset and three research questions."""
    await enforce_project_limit(session, user.id)
    project = Project(user_id=user.id, title=samples.TITLE, topic=samples.TOPIC)
    session.add(project)
    await session.flush()
    dataset = Dataset(
        project_id=project.id,
        table_name="penguins",
        original_filename="penguins.csv",
        size_bytes=samples.SAMPLE_CSV.stat().st_size,
        status="queued",
    )
    session.add(dataset)
    for i, q in enumerate(samples.QUESTIONS):
        # Queued without a job: the worker assesses waiting questions once the data is ready.
        session.add(
            ResearchQuestion(
                project_id=project.id,
                text=q["text"],
                position=i,
                parsed_json=q["parsed"],
                mapping_json=q["mapping"],
                status="queued",
                version=0,
            )
        )
    await session.flush()
    target = upload_path(project.id, dataset.id)
    target.parent.mkdir(parents=True, exist_ok=True)
    await asyncio.to_thread(shutil.copyfile, samples.SAMPLE_CSV, target)
    await session.commit()
    await session.refresh(project)
    await queue.enqueue_job("ingest_dataset", dataset.id)
    return ProjectOut.model_validate(project)


@router.get("/{project_id}")
async def get_project(project: OwnedProject, user: CurrentUser, session: Session) -> ProjectOut:
    out = ProjectOut.model_validate(project)
    out.role = await project_role(session, project, user) or "viewer"
    if out.role != "owner":
        owner = await session.get(User, project.user_id)
        out.owner = (owner.name or owner.email) if owner else None
    return out


@router.patch("/{project_id}")
async def update_project(
    body: ProjectUpdate, project: OwnedProject, session: Session
) -> ProjectOut:
    for field, value in body.model_dump(exclude_unset=True).items():
        if field == "brief":
            brief = body.brief
            project.brief_json = None if brief is None or brief.is_empty() else brief.model_dump()
            continue
        if value is None and field != "topic":
            continue
        setattr(project, field, value.strip() if isinstance(value, str) else value)
    await session.commit()
    await session.refresh(project)
    return ProjectOut.model_validate(project)


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_project(project: OwnerProject, session: Session, queue: Queue) -> None:
    """Delete a project with all its data: DuckDB file, uploads, profiles, queries and traces."""
    processing = await session.scalar(
        select(Dataset.id).where(Dataset.project_id == project.id, Dataset.status.in_(PROCESSING))
    )
    if processing is not None:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "A dataset is still processing; delete the project after it"
        )
    try:
        async with duckdb_lock(queue, project.id):
            await asyncio.to_thread(shutil.rmtree, project_dir(project.id), ignore_errors=True)
    except LockError as exc:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "The project is busy; try again shortly"
        ) from exc
    # Datasets, queries, LLM call logs and everything else are removed by ON DELETE CASCADE.
    await session.delete(project)
    await session.commit()
