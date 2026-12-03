from __future__ import annotations

import uuid
from pathlib import Path
from typing import List, Optional

import aiofiles
from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import settings
from ..db import get_db
from ..models import Garment
from ..schemas import GarmentCreate, GarmentOut, GarmentUpdate

router = APIRouter(prefix='/api/garments', tags=['garments'])

FIT_PRESETS = {
    'tshirt': (0.18, 1.15, 1.7),
    'hoodie': (0.28, 1.25, 1.9),
    'jacket': (0.24, 1.35, 1.95),
    'sweater': (0.22, 1.2, 1.8),
    'shirt': (0.16, 1.18, 1.65),
}

ALLOWED_EXT = {'.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif'}


def to_out(g: Garment) -> GarmentOut:
    return GarmentOut(
        id=g.id,
        name=g.name,
        description=g.description,
        type=g.type,  # type: ignore[arg-type]
        src=g.src,
        srcBack=g.src_back,
        topOffset=g.top_offset,
        lengthScale=g.length_scale,
        widthScale=g.width_scale,
        builtin=g.builtin,
        createdAt=g.created_at,
    )


async def _save_upload(upload: UploadFile, garment_id: str, suffix_tag: str) -> str:
    suffix = Path(upload.filename or 'garment.png').suffix.lower() or '.png'
    if suffix not in ALLOWED_EXT:
        raise HTTPException(status_code=400, detail=f'不支持的文件类型: {suffix}')
    content = await upload.read()
    if not content:
        raise HTTPException(status_code=400, detail='空文件')
    if len(content) > 8 * 1024 * 1024:
        raise HTTPException(status_code=400, detail='文件过大（上限 8MB）')
    filename = f'{garment_id}-{suffix_tag}{suffix}'
    dest = settings.media_dir / 'garments' / filename
    async with aiofiles.open(dest, 'wb') as f:
        await f.write(content)
    return f'/media/garments/{filename}'


@router.get('', response_model=List[GarmentOut])
async def list_garments(db: AsyncSession = Depends(get_db)) -> List[GarmentOut]:
    result = await db.execute(select(Garment).order_by(Garment.created_at.asc()))
    return [to_out(g) for g in result.scalars().all()]


@router.get('/{garment_id}', response_model=GarmentOut)
async def get_garment(garment_id: str, db: AsyncSession = Depends(get_db)) -> GarmentOut:
    g = await db.get(Garment, garment_id)
    if not g:
        raise HTTPException(status_code=404, detail='服装不存在')
    return to_out(g)


@router.post('', response_model=GarmentOut, status_code=201)
async def create_garment(payload: GarmentCreate, db: AsyncSession = Depends(get_db)) -> GarmentOut:
    garment_id = payload.id or uuid.uuid4().hex[:12]
    if await db.get(Garment, garment_id):
        raise HTTPException(status_code=409, detail='服装 ID 已存在')
    g = Garment(
        id=garment_id,
        name=payload.name,
        description=payload.description,
        type=payload.type,
        src=payload.src,
        src_back=payload.srcBack,
        top_offset=payload.topOffset,
        length_scale=payload.lengthScale,
        width_scale=payload.widthScale,
        builtin=False,
    )
    db.add(g)
    await db.commit()
    await db.refresh(g)
    return to_out(g)


@router.post('/upload', response_model=GarmentOut, status_code=201)
async def upload_garment(
    front: UploadFile = File(..., description='正面透明服装图'),
    back: Optional[UploadFile] = File(None, description='背面透明服装图（可选）'),
    name: str = Form(...),
    description: str = Form(''),
    type: str = Form('tshirt'),
    topOffset: Optional[float] = Form(None),
    lengthScale: Optional[float] = Form(None),
    widthScale: Optional[float] = Form(None),
    db: AsyncSession = Depends(get_db),
) -> GarmentOut:
    if type not in FIT_PRESETS:
        raise HTTPException(status_code=400, detail='无效的服装类型')

    garment_id = uuid.uuid4().hex[:12]
    src = await _save_upload(front, garment_id, 'front')
    src_back = None
    if back is not None and back.filename:
        src_back = await _save_upload(back, garment_id, 'back')

    preset = FIT_PRESETS[type]
    g = Garment(
        id=garment_id,
        name=name,
        description=description,
        type=type,
        src=src,
        src_back=src_back,
        top_offset=topOffset if topOffset is not None else preset[0],
        length_scale=lengthScale if lengthScale is not None else preset[1],
        width_scale=widthScale if widthScale is not None else preset[2],
        builtin=False,
    )
    db.add(g)
    await db.commit()
    await db.refresh(g)
    return to_out(g)


@router.patch('/{garment_id}', response_model=GarmentOut)
async def update_garment(
    garment_id: str,
    payload: GarmentUpdate,
    db: AsyncSession = Depends(get_db),
) -> GarmentOut:
    g = await db.get(Garment, garment_id)
    if not g:
        raise HTTPException(status_code=404, detail='服装不存在')

    if payload.name is not None:
        g.name = payload.name
    if payload.description is not None:
        g.description = payload.description
    if payload.type is not None:
        g.type = payload.type
    if payload.src is not None:
        g.src = payload.src
    if payload.srcBack is not None:
        g.src_back = payload.srcBack
    if payload.topOffset is not None:
        g.top_offset = payload.topOffset
    if payload.lengthScale is not None:
        g.length_scale = payload.lengthScale
    if payload.widthScale is not None:
        g.width_scale = payload.widthScale

    await db.commit()
    await db.refresh(g)
    return to_out(g)


@router.delete('/{garment_id}', status_code=204)
async def delete_garment(garment_id: str, db: AsyncSession = Depends(get_db)) -> Response:
    g = await db.get(Garment, garment_id)
    if not g:
        raise HTTPException(status_code=404, detail='服装不存在')
    if g.builtin:
        raise HTTPException(status_code=400, detail='内置服装不可删除')

    for url in (g.src, g.src_back):
        if url and url.startswith('/media/garments/'):
            path = settings.media_dir / 'garments' / Path(url).name
            if path.exists():
                path.unlink()

    await db.delete(g)
    await db.commit()
    return Response(status_code=204)
