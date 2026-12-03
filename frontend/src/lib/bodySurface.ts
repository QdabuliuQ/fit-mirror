import { add, dist, mid, norm, scale, sub, type Point } from './geometry'
import type { FitParams } from './tryOnEngine'

export interface BodyLandmark {
  x: number
  y: number
  z?: number
  visibility?: number
}

export interface BodySurfaceMesh {
  positions: Float32Array
  uvs: Float32Array
  shades: Float32Array
  /** Per-vertex opacity (neck hole / occlusion). */
  alphas: Float32Array
  indices: Uint16Array
}

/**
 * Dense body-surface mesh for real-time AR try-on.
 * Landmarks must already be in displayed pixel space.
 */
export function buildBodySurfaceMesh(
  lm: BodyLandmark[],
  fit: FitParams,
  cols = 36,
  rows = 28,
): BodySurfaceMesh {
  const ls = req(lm, 11)
  const rs = req(lm, 12)
  const le = opt(lm, 13) ?? fallbackElbow(ls, rs, true)
  const re = opt(lm, 14) ?? fallbackElbow(rs, ls, false)
  const lw = opt(lm, 15) ?? extendBeyond(ls, le)
  const rw = opt(lm, 16) ?? extendBeyond(rs, re)
  const lh = opt(lm, 23) ?? estimateHip(ls, rs, true)
  const rh = opt(lm, 24) ?? estimateHip(ls, rs, false)
  const nose = opt(lm, 0)

  const shoulderMid = mid(ls, rs)
  const hipMid = mid(lh, rh)
  const shoulderWidth = Math.max(dist(ls, rs), 1)
  let torsoHeight = dist(shoulderMid, hipMid)
  if (torsoHeight < shoulderWidth * 0.55) torsoHeight = shoulderWidth * 1.2

  const across = norm(sub(rs, ls))
  let down = norm(sub(hipMid, shoulderMid))
  if (down.y < 0) down = scale(down, -1)
  if (Math.hypot(down.x, down.y) < 1e-3) down = { x: -across.y, y: 1 }
  down = norm(down)
  const up = scale(down, -1)

  // Collar between shoulders and chin/nose — keep garment under the neck.
  const neck = nose
    ? lerp(shoulderMid, { x: nose.x, y: nose.y }, 0.28)
    : add(shoulderMid, scale(up, shoulderWidth * 0.12))
  const collar = add(neck, scale(up, torsoHeight * fit.topOffset * 0.25))

  const widthEase = fit.widthScale
  const hemMid = add(shoulderMid, scale(down, torsoHeight * fit.lengthScale))
  const chestMid = lerp(shoulderMid, hipMid, 0.3)
  const waistMid = lerp(shoulderMid, hipMid, 0.65)
  const hipSpan = Math.max(dist(lh, rh), shoulderWidth * 0.82)

  const halfAt = (t: number) => {
    const shoulderH = (shoulderWidth * widthEase) / 2
    const chestH = shoulderH * 1.06
    const waistH = (hipSpan * widthEase) / 2
    const hemH = waistH * 1.0
    // Narrower neck, fill out at chest, taper slightly at hem.
    if (t < 0.12) return lerpNum(shoulderH * 0.48, shoulderH * 0.92, t / 0.12)
    if (t < 0.38) return lerpNum(shoulderH * 0.92, chestH, (t - 0.12) / 0.26)
    if (t < 0.7) return lerpNum(chestH, waistH, (t - 0.38) / 0.32)
    return lerpNum(waistH, hemH, (t - 0.7) / 0.3)
  }

  const centerAt = (t: number): Point => {
    if (t < 0.1) return lerp(collar, shoulderMid, t / 0.1)
    if (t < 0.36) return lerp(shoulderMid, chestMid, (t - 0.1) / 0.26)
    if (t < 0.66) return lerp(chestMid, waistMid, (t - 0.36) / 0.3)
    return lerp(waistMid, hemMid, (t - 0.66) / 0.34)
  }

  const zOf = (p: BodyLandmark | (Point & { z?: number })) => p.z ?? 0
  const torsoZ = (zOf(ls) + zOf(rs) + zOf(lh) + zOf(rh)) / 4
  // Arms in front of torso → sleeves more opaque; behind → fade.
  const leftArmFront = clamp((torsoZ - zOf(le)) * 6 + 0.55, 0.35, 1)
  const rightArmFront = clamp((torsoZ - zOf(re)) * 6 + 0.55, 0.35, 1)

  const sleeveBand = 0.3
  const sleeveVReach = 0.55
  const sleeveRadius = shoulderWidth * 0.16 * widthEase
  const vertsX = cols + 1
  const vertsY = rows + 1
  const positions = new Float32Array(vertsX * vertsY * 2)
  const uvs = new Float32Array(vertsX * vertsY * 2)
  const shades = new Float32Array(vertsX * vertsY)
  const alphas = new Float32Array(vertsX * vertsY)

  for (let j = 0; j < vertsY; j++) {
    const v = j / rows
    const center = centerAt(v)
    const half = halfAt(v)
    const left = add(center, scale(across, -half))
    const right = add(center, scale(across, half))

    const armT = clamp(v / sleeveVReach, 0, 1)
    const sleeveFade =
      1 - smoothstep(sleeveVReach * 0.55, Math.min(1, sleeveVReach + 0.2), v)
    const leftArm = pointOnArm(ls, le, lw, armT)
    const rightArm = pointOnArm(rs, re, rw, armT)
    // Sleeve tube offsets perpendicular to arm direction.
    const leftArmDir = norm(sub(leftArm, ls))
    const rightArmDir = norm(sub(rightArm, rs))
    const leftPerp = { x: -leftArmDir.y, y: leftArmDir.x }
    const rightPerp = { x: -rightArmDir.y, y: rightArmDir.x }

    for (let i = 0; i < vertsX; i++) {
      const u = i / cols
      let p: Point
      let partShade = 1
      let alpha = 1

      if (u < sleeveBand) {
        const edge = 1 - u / sleeveBand
        const w = smoothstep(0.05, 1, edge) * sleeveFade
        const tube = add(leftArm, scale(leftPerp, (edge - 0.5) * 2 * sleeveRadius * (1 - armT * 0.35)))
        p = lerp(lerp(left, right, u), tube, w)
        partShade = 0.84 + 0.24 * leftArmFront
        alpha = mix(0.55, 1, leftArmFront) * mix(0.4, 1, sleeveFade + 0.2)
      } else if (u > 1 - sleeveBand) {
        const edge = (u - (1 - sleeveBand)) / sleeveBand
        const w = smoothstep(0.05, 1, edge) * sleeveFade
        const tube = add(rightArm, scale(rightPerp, (0.5 - edge) * 2 * sleeveRadius * (1 - armT * 0.35)))
        p = lerp(lerp(left, right, u), tube, w)
        partShade = 0.84 + 0.24 * rightArmFront
        alpha = mix(0.55, 1, rightArmFront) * mix(0.4, 1, sleeveFade + 0.2)
      } else {
        const tu = (u - sleeveBand) / (1 - 2 * sleeveBand)
        const t = clamp(tu, 0, 1)
        p = lerp(left, right, t)
        const lateral = Math.abs(t - 0.5) * 2
        const round =
          Math.sin(Math.PI * clamp(v, 0.05, 0.88)) * (1 - lateral * 0.45)
        p = add(p, scale(norm(sub(p, center)), round * shoulderWidth * 0.028))
        partShade =
          0.78 +
          0.34 * (1 - lateral * 0.55) * (0.65 + 0.35 * Math.sin(Math.PI * v))

        // Neck hole: open collar so chin/neck aren't covered by a solid board.
        if (v < 0.14) {
          const nx = (t - 0.5) / 0.22
          const ny = (v - 0.02) / 0.12
          const neckD = nx * nx + ny * ny
          alpha *= smoothstep(0.55, 1.15, neckD)
        }
      }

      const idx = j * vertsX + i
      positions[idx * 2] = p.x
      positions[idx * 2 + 1] = p.y
      uvs[idx * 2] = 1 - u
      uvs[idx * 2 + 1] = v
      shades[idx] = partShade
      alphas[idx] = clamp(alpha, 0, 1)
    }
  }

  const indices = new Uint16Array(cols * rows * 6)
  let k = 0
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * vertsX + i
      const b = a + 1
      const c = a + vertsX
      const d = c + 1
      indices[k++] = a
      indices[k++] = c
      indices[k++] = b
      indices[k++] = b
      indices[k++] = c
      indices[k++] = d
    }
  }

  return { positions, uvs, shades, alphas, indices }
}

function req(lm: BodyLandmark[], i: number): BodyLandmark {
  const p = lm[i]
  if (!p) throw new Error(`missing landmark ${i}`)
  return p
}

function opt(lm: BodyLandmark[], i: number): BodyLandmark | null {
  const p = lm[i]
  if (!p) return null
  if (p.visibility != null && p.visibility < 0.2) return null
  return p
}

function fallbackElbow(
  shoulder: Point,
  otherShoulder: Point,
  isLeft: boolean,
): Point {
  const span = dist(shoulder, otherShoulder)
  const across = norm(sub(otherShoulder, shoulder))
  const outward = isLeft ? scale(across, -1) : across
  return add(
    shoulder,
    add(scale(outward, span * 0.5), {
      x: -across.y * span * 0.3,
      y: Math.abs(across.x) * span * 0.3 + span * 0.22,
    }),
  )
}

function estimateHip(ls: Point, rs: Point, left: boolean): Point {
  const m = mid(ls, rs)
  const w = dist(ls, rs)
  const across = norm(sub(rs, ls))
  const down = norm({ x: -across.y, y: Math.abs(across.x) || 1 })
  const base = add(m, scale(down, w * 1.3))
  return add(base, scale(across, left ? -w * 0.4 : w * 0.4))
}

function extendBeyond(from: Point, through: Point): Point {
  return add(through, scale(sub(through, from), 0.32))
}

function pointOnArm(shoulder: Point, elbow: Point, wrist: Point, t: number): Point {
  const x = clamp(t, 0, 1)
  if (x < 0.55) return lerp(shoulder, elbow, x / 0.55)
  return lerp(elbow, wrist, (x - 0.55) / 0.45)
}

function lerp(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1)
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1), 0, 1)
  return t * t * (3 - 2 * t)
}

export function pixelsToClip2(
  positions: Float32Array,
  width: number,
  height: number,
  out?: Float32Array,
): Float32Array {
  const dest =
    out && out.length === positions.length
      ? out
      : new Float32Array(positions.length)
  for (let i = 0; i < positions.length; i += 2) {
    dest[i] = (positions[i] / width) * 2 - 1
    dest[i + 1] = 1 - (positions[i + 1] / height) * 2
  }
  return dest
}

/** EMA-smooth mesh positions between frames to reduce jitter. */
export function smoothMeshPositions(
  prev: Float32Array | null,
  next: Float32Array,
  alpha = 0.4,
): Float32Array {
  if (!prev || prev.length !== next.length) return next.slice()
  const out = new Float32Array(next.length)
  for (let i = 0; i < next.length; i++) {
    out[i] = prev[i] + (next[i] - prev[i]) * alpha
  }
  return out
}
