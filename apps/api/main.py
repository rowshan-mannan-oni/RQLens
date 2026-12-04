from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from arq import create_pool
from arq.connections import RedisSettings
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from api.config import get_settings
from api.observability import init_error_tracking
from api.routes import (
    chat,
    combine,
    datasets,
    health,
    insights,
    llm_settings,
    paper_chat,
    paper_sweeps,
    papers,
    projects,
    query,
    relationships,
    report,
    review,
    rqs,
    sharing,
    usage,
)

init_error_tracking("api")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    app.state.queue = await create_pool(RedisSettings.from_dsn(get_settings().redis_url))
    yield
    await app.state.queue.aclose()


app = FastAPI(title="RQ Lens API", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health.router)
app.include_router(projects.router)
app.include_router(datasets.router)
app.include_router(relationships.router)
app.include_router(query.router)
app.include_router(combine.router)
app.include_router(chat.router)
app.include_router(paper_chat.router)
app.include_router(paper_sweeps.router)
app.include_router(rqs.router)
app.include_router(insights.router)
app.include_router(report.router)
app.include_router(usage.router)
app.include_router(papers.router)
app.include_router(review.templates_router)
app.include_router(review.router)
app.include_router(sharing.router)
app.include_router(llm_settings.router)
