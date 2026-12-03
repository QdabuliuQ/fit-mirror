import { BUILTIN_GARMENTS, type Garment, type GarmentType } from './garments'

const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, '') ?? ''

export interface CaptureRecord {
  id: string
  garmentId?: string | null
  imageUrl: string
  note: string
  createdAt?: string | null
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, init)
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = (await res.json()) as { detail?: string }
      if (body.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      /* ignore */
    }
    throw new Error(detail || `请求失败 (${res.status})`)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

function normalizeGarment(raw: Record<string, unknown>): Garment {
  const srcBack = raw.srcBack ?? raw.src_back
  return {
    id: String(raw.id),
    name: String(raw.name),
    description: String(raw.description ?? ''),
    src: String(raw.src),
    srcBack: srcBack ? String(srcBack) : undefined,
    type: raw.type as GarmentType,
    topOffset: Number(raw.topOffset ?? raw.top_offset ?? 0.18),
    lengthScale: Number(raw.lengthScale ?? raw.length_scale ?? 1.15),
    widthScale: Number(raw.widthScale ?? raw.width_scale ?? 1.7),
    custom: raw.builtin === false || raw.custom === true,
  }
}

/** Fetch garments from backend; fall back to built-in catalog offline. */
export async function fetchGarments(): Promise<{ garments: Garment[]; fromApi: boolean }> {
  try {
    const data = await request<Record<string, unknown>[]>('/api/garments')
    if (!Array.isArray(data) || data.length === 0) {
      return { garments: BUILTIN_GARMENTS, fromApi: false }
    }
    return { garments: data.map(normalizeGarment), fromApi: true }
  } catch {
    return { garments: BUILTIN_GARMENTS, fromApi: false }
  }
}

export async function uploadGarment(params: {
  front: File
  back?: File | null
  name: string
  description?: string
  type: GarmentType
}): Promise<Garment> {
  const form = new FormData()
  form.append('front', params.front)
  if (params.back) form.append('back', params.back)
  form.append('name', params.name)
  form.append('description', params.description ?? '')
  form.append('type', params.type)
  const raw = await request<Record<string, unknown>>('/api/garments/upload', {
    method: 'POST',
    body: form,
  })
  return normalizeGarment(raw)
}

/** Local-only custom garment (no backend). Uses blob URLs. */
export function createLocalGarment(params: {
  front: File
  back?: File | null
  name: string
  type: GarmentType
  fit: { topOffset: number; lengthScale: number; widthScale: number }
}): Garment {
  return {
    id: `local-${Date.now().toString(36)}`,
    name: params.name,
    description: params.back ? '自定义 · 含正反面' : '自定义 · 仅正面',
    src: URL.createObjectURL(params.front),
    srcBack: params.back ? URL.createObjectURL(params.back) : undefined,
    type: params.type,
    topOffset: params.fit.topOffset,
    lengthScale: params.fit.lengthScale,
    widthScale: params.fit.widthScale,
    custom: true,
  }
}

export async function saveCapture(params: {
  imageDataUrl: string
  garmentId?: string
  note?: string
}): Promise<CaptureRecord> {
  return request<CaptureRecord>('/api/captures', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      imageDataUrl: params.imageDataUrl,
      garmentId: params.garmentId,
      note: params.note ?? '',
    }),
  })
}

export async function fetchCaptures(): Promise<CaptureRecord[]> {
  return request<CaptureRecord[]>('/api/captures')
}

export async function checkBackendHealth(): Promise<boolean> {
  try {
    const data = await request<{ status: string }>('/api/health')
    return data.status === 'ok'
  } catch {
    return false
  }
}
