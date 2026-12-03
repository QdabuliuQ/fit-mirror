import {
  add,
  dist,
  mid,
  norm,
  scale,
  sub,
  type Point,
} from './geometry'

export interface FitParams {
  topOffset: number
  lengthScale: number
  widthScale: number
}

export interface TorsoAnchors {
  leftShoulder: Point
  rightShoulder: Point
  leftHip: Point
  rightHip: Point
  /** Optional limb points — enable sleeve follow when present. */
  leftElbow?: Point
  rightElbow?: Point
  leftWrist?: Point
  rightWrist?: Point
}

export interface TorsoQuad {
  tl: Point
  tr: Point
  br: Point
  bl: Point
}

/** Build a tapered torso quad from shoulders/hips + fit tuning. */
export function computeTorsoQuad(anchors: TorsoAnchors, fit: FitParams): TorsoQuad {
  const { leftShoulder: ls, rightShoulder: rs, leftHip: lh, rightHip: rh } = anchors
  const shoulderMid = mid(ls, rs)
  const hipMid = mid(lh, rh)
  const shoulderWidth = dist(ls, rs)
  const hipWidth = dist(lh, rh)
  const torsoHeight = dist(shoulderMid, hipMid) || shoulderWidth || 1

  const sAxis = norm(sub(rs, ls))
  const hAxis = norm(sub(rh, lh))
  const down = norm(sub(hipMid, shoulderMid))
  const up = { x: -down.x, y: -down.y }

  const sHalf = (shoulderWidth * fit.widthScale) / 2
  const hHalf = (Math.max(hipWidth, shoulderWidth * 0.85) * fit.widthScale) / 2
  const topRaise = torsoHeight * fit.topOffset
  const bottomDrop = torsoHeight * (fit.lengthScale - 1)

  return {
    tl: add(sub(shoulderMid, scale(sAxis, sHalf)), scale(up, topRaise)),
    tr: add(add(shoulderMid, scale(sAxis, sHalf)), scale(up, topRaise)),
    bl: add(sub(hipMid, scale(hAxis, hHalf)), scale(down, bottomDrop)),
    br: add(add(hipMid, scale(hAxis, hHalf)), scale(down, bottomDrop)),
  }
}

/** Shoulder width as fraction of frame width — used for distance hints. */
export function shoulderSpanRatio(anchors: TorsoAnchors, frameWidth: number): number {
  if (frameWidth <= 0) return 0
  return dist(anchors.leftShoulder, anchors.rightShoulder) / frameWidth
}

export type DistanceHint = 'too-far' | 'too-close' | 'ok'

export function evaluateDistance(ratio: number): DistanceHint {
  if (ratio < 0.12) return 'too-far'
  if (ratio > 0.45) return 'too-close'
  return 'ok'
}

/** Draw an image warped onto a quad (TL, TR, BR, BL) via two affine triangles. */
export function drawImageQuad(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource,
  tl: Point,
  tr: Point,
  br: Point,
  bl: Point,
) {
  const iw =
    img instanceof HTMLImageElement
      ? img.naturalWidth || img.width
      : img instanceof HTMLCanvasElement
        ? img.width
        : (img as ImageBitmap).width
  const ih =
    img instanceof HTMLImageElement
      ? img.naturalHeight || img.height
      : img instanceof HTMLCanvasElement
        ? img.height
        : (img as ImageBitmap).height
  if (!iw || !ih) return

  drawTriangle(ctx, img, [[0, 0], [iw, 0], [0, ih]], [tl, tr, bl])
  drawTriangle(ctx, img, [[iw, 0], [iw, ih], [0, ih]], [tr, br, bl])
}

function drawTriangle(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource,
  s: [number, number][],
  dRaw: Point[],
) {
  const d = expandTriangle(dRaw, 0.7)
  const [[x0, y0], [x1, y1], [x2, y2]] = s
  const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
  if (Math.abs(det) < 1e-6) return

  const a = ((d[1].x - d[0].x) * (y2 - y0) - (d[2].x - d[0].x) * (y1 - y0)) / det
  const c = ((x1 - x0) * (d[2].x - d[0].x) - (x2 - x0) * (d[1].x - d[0].x)) / det
  const e = d[0].x - a * x0 - c * y0
  const b = ((d[1].y - d[0].y) * (y2 - y0) - (d[2].y - d[0].y) * (y1 - y0)) / det
  const dd = ((x1 - x0) * (d[2].y - d[0].y) - (x2 - x0) * (d[1].y - d[0].y)) / det
  const f = d[0].y - b * x0 - dd * y0

  ctx.save()
  ctx.beginPath()
  ctx.moveTo(d[0].x, d[0].y)
  ctx.lineTo(d[1].x, d[1].y)
  ctx.lineTo(d[2].x, d[2].y)
  ctx.closePath()
  ctx.clip()
  ctx.transform(a, b, c, dd, e, f)
  ctx.drawImage(img, 0, 0)
  ctx.restore()
}

function expandTriangle(pts: Point[], px: number): Point[] {
  const cx = (pts[0].x + pts[1].x + pts[2].x) / 3
  const cy = (pts[0].y + pts[1].y + pts[2].y) / 3
  return pts.map((p) => {
    const dx = p.x - cx
    const dy = p.y - cy
    const len = Math.hypot(dx, dy) || 1
    return { x: p.x + (dx / len) * px, y: p.y + (dy / len) * px }
  })
}
