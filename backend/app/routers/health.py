from fastapi import APIRouter

from ..schemas import HealthOut

router = APIRouter(tags=['health'])


@router.get('/api/health', response_model=HealthOut)
async def health() -> HealthOut:
    return HealthOut(status='ok', service='tryon-backend', version='0.1.0')
