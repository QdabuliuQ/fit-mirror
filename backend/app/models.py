from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import Boolean, DateTime, Float, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Garment(Base):
    __tablename__ = 'garments'

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str] = mapped_column(Text, default='')
    type: Mapped[str] = mapped_column(String(32), nullable=False)
    src: Mapped[str] = mapped_column(String(512), nullable=False)
    src_back: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    top_offset: Mapped[float] = mapped_column(Float, default=0.18)
    length_scale: Mapped[float] = mapped_column(Float, default=1.15)
    width_scale: Mapped[float] = mapped_column(Float, default=1.7)
    builtin: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Capture(Base):
    __tablename__ = 'captures'

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    garment_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    image_path: Mapped[str] = mapped_column(String(512), nullable=False)
    note: Mapped[str] = mapped_column(Text, default='')
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
