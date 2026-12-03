from __future__ import annotations

import base64
import re
import uuid
from typing import List

import aiofiles
from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import settings
from ..db import get_db
from ..models import Capture
from ..schemas import CaptureCreate, CaptureOut

router = APIRouter(prefix='/api/captures', tags=['captures'])

DATA_URL_RE = re.compile(r'^data:image/(png|jpeg|jpg|webp);base64,(.+)$', re.IGNORECASE | re.DOTALL)


def to_out(c: Capture) -> CaptureOut:
    return CaptureOut(
        id=c.id,
        garmentId=c.garment_id,
        imageUrl=f'/media/{c.image_path}',
        note=c.note,
        createdAt=c.created_at,
    )


@router.get('', response_model=List[CaptureOut])
async def list_captures(db: AsyncSession = Depends(get_db)) -> List[CaptureOut]:
    result = await db.execute(select(Capture).order_by(Capture.created_at.desc()))
    return [to_out(c) for c in result.scalars().all()]


@router.get('/{capture_id}', response_model=CaptureOut)
async def get_capture(capture_id: str, db: AsyncSession = Depends(get_db)) -> CaptureOut:
    c = await db.get(Capture, capture_id)
    if not c:
        raise HTTPException(status_code=404, detail='抓拍不存在')
    return to_out(c)


@router.post('', response_model=CaptureOut, status_code=201)
async def create_capture(payload: CaptureCreate, db: AsyncSession = Depends(get_db)) -> CaptureOut:
    match = DATA_URL_RE.match(payload.imageDataUrl.strip())
    if not match:
        raise HTTPException(status_code=400, detail='imageDataUrl 必须是 image data URL')

    ext = match.group(1).lower()
    if ext == 'jpeg':
        ext = 'jpg'
    raw = base64.b64decode(match.group(2))
    if len(raw) > 12 * 1024 * 1024:
        raise HTTPException(status_code=400, detail='图片过大（上限 12MB）')

    capture_id = uuid.uuid4().hex[:12]
    rel = f'captures/{capture_id}.{ext}'
    dest = settings.media_dir / rel
    async with aiofiles.open(dest, 'wb') as f:
        await f.write(raw)

    c = Capture(
        id=capture_id,
        garment_id=payload.garmentId,
        image_path=rel,
        note=payload.note,
    )
    db.add(c)
    await db.commit()
    await db.refresh(c)
    return to_out(c)


@router.delete('/{capture_id}', status_code=204)
async def delete_capture(capture_id: str, db: AsyncSession = Depends(get_db)) -> Response:
    c = await db.get(Capture, capture_id)
    if not c:
        raise HTTPException(status_code=404, detail='抓拍不存在')

    path = settings.media_dir / c.image_path
    if path.exists():
        path.unlink()

    await db.delete(c)
    await db.commit()
    return Response(status_code=204)
