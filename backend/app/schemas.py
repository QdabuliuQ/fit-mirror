from __future__ import annotations

from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict

GarmentType = Literal['tshirt', 'hoodie', 'jacket', 'sweater', 'shirt']


class GarmentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    description: str
    type: GarmentType
    src: str
    srcBack: Optional[str] = None
    topOffset: float
    lengthScale: float
    widthScale: float
    builtin: bool = False
    createdAt: Optional[datetime] = None


class GarmentCreate(BaseModel):
    id: Optional[str] = None
    name: str
    description: str = ''
    type: GarmentType = 'tshirt'
    src: str
    srcBack: Optional[str] = None
    topOffset: float = 0.18
    lengthScale: float = 1.15
    widthScale: float = 1.7


class GarmentUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    type: Optional[GarmentType] = None
    src: Optional[str] = None
    srcBack: Optional[str] = None
    topOffset: Optional[float] = None
    lengthScale: Optional[float] = None
    widthScale: Optional[float] = None


class CaptureOut(BaseModel):
    id: str
    garmentId: Optional[str] = None
    imageUrl: str
    note: str = ''
    createdAt: Optional[datetime] = None


class CaptureCreate(BaseModel):
    garmentId: Optional[str] = None
    imageDataUrl: str
    note: str = ''


class HealthOut(BaseModel):
    status: str
    service: str
    version: str
