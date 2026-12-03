export type GarmentType = 'tshirt' | 'hoodie' | 'jacket' | 'sweater' | 'shirt'

export interface Garment {
  id: string
  name: string
  description: string
  /** Front garment cutout (transparent PNG/SVG). */
  src: string
  /** Optional back cutout; when missing, front is reused. */
  srcBack?: string
  type: GarmentType
  topOffset: number
  lengthScale: number
  widthScale: number
  custom?: boolean
}

export type FitTuning = Pick<Garment, 'topOffset' | 'lengthScale' | 'widthScale'>

export const FIT_PRESETS: Record<GarmentType, FitTuning> = {
  tshirt: { topOffset: 0.18, lengthScale: 1.15, widthScale: 1.7 },
  hoodie: { topOffset: 0.28, lengthScale: 1.25, widthScale: 1.9 },
  jacket: { topOffset: 0.24, lengthScale: 1.35, widthScale: 1.95 },
  sweater: { topOffset: 0.22, lengthScale: 1.2, widthScale: 1.8 },
  shirt: { topOffset: 0.16, lengthScale: 1.18, widthScale: 1.65 },
}

export const GARMENT_TYPE_OPTIONS: { value: GarmentType; label: string }[] = [
  { value: 'tshirt', label: 'T 恤 / 短袖' },
  { value: 'hoodie', label: '卫衣' },
  { value: 'jacket', label: '夹克 / 外套' },
  { value: 'sweater', label: '毛衣' },
  { value: 'shirt', label: '衬衫' },
]

export const BUILTIN_GARMENTS: Garment[] = [
  {
    id: 'tshirt',
    name: '青石 Tee',
    description: '基础短袖，适合正面站立试穿',
    src: '/garments/tshirt.svg',
    srcBack: '/garments/tshirt-back.svg',
    type: 'tshirt',
    ...FIT_PRESETS.tshirt,
  },
  {
    id: 'hoodie',
    name: '暖橙卫衣',
    description: '宽松帽衫，加长下摆',
    src: '/garments/hoodie.svg',
    srcBack: '/garments/hoodie-back.svg',
    type: 'hoodie',
    ...FIT_PRESETS.hoodie,
  },
  {
    id: 'jacket',
    name: '深海蓝夹克',
    description: '外套轮廓，肩部略宽',
    src: '/garments/jacket.svg',
    srcBack: '/garments/jacket-back.svg',
    type: 'jacket',
    ...FIT_PRESETS.jacket,
  },
  {
    id: 'sweater',
    name: '紫雾毛衣',
    description: '圆领针织，中等厚度',
    src: '/garments/sweater.svg',
    srcBack: '/garments/sweater-back.svg',
    type: 'sweater',
    ...FIT_PRESETS.sweater,
  },
  {
    id: 'shirt',
    name: '天光衬衫',
    description: '轻薄长袖，领口偏高',
    src: '/garments/shirt.svg',
    srcBack: '/garments/shirt-back.svg',
    type: 'shirt',
    ...FIT_PRESETS.shirt,
  },
]
