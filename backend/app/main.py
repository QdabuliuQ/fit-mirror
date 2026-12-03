from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .config import settings
from .db import SessionLocal, init_db
from .routers import captures, garments, health
from .seed import seed_builtin_garments


@asynccontextmanager
async def lifespan(_: FastAPI):
    await init_db()
    if settings.seed_builtin:
        async with SessionLocal() as session:
            await seed_builtin_garments(session)
    yield


app = FastAPI(
    title='TRYON Backend',
    description='AI 实时试衣：服装目录、上传与抓拍归档 API',
    version='0.1.0',
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=['*'],
    allow_headers=['*'],
)

app.include_router(health.router)
app.include_router(garments.router)
app.include_router(captures.router)
app.mount('/media', StaticFiles(directory=str(settings.media_dir)), name='media')


@app.get('/')
async def root():
    return {
        'service': 'tryon-backend',
        'docs': '/docs',
        'health': '/api/health',
    }
