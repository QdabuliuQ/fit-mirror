from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .config import settings
from .models import Garment

BUILTIN = [
    {
        'id': 'tshirt',
        'name': '青石 Tee',
        'description': '基础短袖，适合正面站立试穿',
        'type': 'tshirt',
        'src': f'{settings.frontend_garment_base}/tshirt.svg',
        'src_back': f'{settings.frontend_garment_base}/tshirt-back.svg',
        'top_offset': 0.18,
        'length_scale': 1.15,
        'width_scale': 1.7,
    },
    {
        'id': 'hoodie',
        'name': '暖橙卫衣',
        'description': '宽松帽衫，加长下摆',
        'type': 'hoodie',
        'src': f'{settings.frontend_garment_base}/hoodie.svg',
        'src_back': f'{settings.frontend_garment_base}/hoodie-back.svg',
        'top_offset': 0.28,
        'length_scale': 1.25,
        'width_scale': 1.9,
    },
    {
        'id': 'jacket',
        'name': '深海蓝夹克',
        'description': '外套轮廓，肩部略宽',
        'type': 'jacket',
        'src': f'{settings.frontend_garment_base}/jacket.svg',
        'src_back': f'{settings.frontend_garment_base}/jacket-back.svg',
        'top_offset': 0.24,
        'length_scale': 1.35,
        'width_scale': 1.95,
    },
    {
        'id': 'sweater',
        'name': '紫雾毛衣',
        'description': '圆领针织，中等厚度',
        'type': 'sweater',
        'src': f'{settings.frontend_garment_base}/sweater.svg',
        'src_back': f'{settings.frontend_garment_base}/sweater-back.svg',
        'top_offset': 0.22,
        'length_scale': 1.2,
        'width_scale': 1.8,
    },
    {
        'id': 'shirt',
        'name': '天光衬衫',
        'description': '轻薄长袖，领口偏高',
        'type': 'shirt',
        'src': f'{settings.frontend_garment_base}/shirt.svg',
        'src_back': f'{settings.frontend_garment_base}/shirt-back.svg',
        'top_offset': 0.16,
        'length_scale': 1.18,
        'width_scale': 1.65,
    },
]


async def seed_builtin_garments(session: AsyncSession) -> None:
    for item in BUILTIN:
        existing = await session.get(Garment, item['id'])
        if existing:
            if not existing.src_back and item.get('src_back'):
                existing.src_back = item['src_back']
            continue
        session.add(
            Garment(
                id=item['id'],
                name=item['name'],
                description=item['description'],
                type=item['type'],
                src=item['src'],
                src_back=item.get('src_back'),
                top_offset=item['top_offset'],
                length_scale=item['length_scale'],
                width_scale=item['width_scale'],
                builtin=True,
            )
        )
    await session.commit()


async def count_garments(session: AsyncSession) -> int:
    result = await session.execute(select(Garment))
    return len(result.scalars().all())
