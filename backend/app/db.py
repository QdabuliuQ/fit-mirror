from collections.abc import AsyncGenerator

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from .config import settings


class Base(DeclarativeBase):
    pass


engine = create_async_engine(settings.database_url, echo=False)
SessionLocal = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with SessionLocal() as session:
        yield session


async def _ensure_src_back_column(conn) -> None:
    result = await conn.execute(text('PRAGMA table_info(garments)'))
    cols = {row[1] for row in result.fetchall()}
    if cols and 'src_back' not in cols:
        await conn.execute(text('ALTER TABLE garments ADD COLUMN src_back VARCHAR(512)'))


async def init_db() -> None:
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await _ensure_src_back_column(conn)
