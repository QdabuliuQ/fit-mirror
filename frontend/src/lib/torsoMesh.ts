import {
  add,
  dist,
  mid,
  norm,
  scale,
  sub,
  type Point,
} from './geometry'
import type { FitParams, TorsoAnchors } from './tryOnEngine'

/**
 * Build a garment mesh that follows torso + arms (sleeves).
 * UV layout assumes a flat product shot: left/right outer columns are sleeves,
 * center is torso, v=0 at collar, v=1 at hem.
 */
export function buildTorsoMeshPixels(
  anchors: TorsoAnchors,
  fit: FitParams,
  cols = 16,
  rows = 12,
): { positions: Float32Array; uvs: Float32Array; indices: Uint16Array } {
  const {
    leftShoulder: ls,
    rightShoulder: rs,
    leftHip: lh,
    rightHip: rh,
    leftElbow: le,
    rightElbow: re,
    leftWrist: lw,
    rightWrist: rw,
  } = anchors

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

  const tl = add(sub(shoulderMid, scale(sAxis, sHalf)), scale(up, topRaise))
  const tr = add(add(shoulderMid, scale(sAxis, sHalf)), scale(up, topRaise))
  const bl = add(sub(hipMid, scale(hAxis, hHalf)), scale(down, bottomDrop))
  const br = add(add(hipMid, scale(hAxis, hHalf)), scale(down, bottomDrop))

  const hasLeftArm = Boolean(le)
  const hasRightArm = Boolean(re)

  // How far down the garment UV the sleeve region should track the arm.
  // Short tops ~0.45; longer sleeves still fade into torso lower down.
  const sleeveVReach = 0.55

  const vertsX = cols + 1
  const vertsY = rows + 1
  const positions = new Float32Array(vertsX * vertsY * 2)
  const uvs = new Float32Array(vertsX * vertsY * 2)

  for (let j = 0; j < vertsY; j++) {
    const v = j / rows
    const torsoLeft = lerpPoint(tl, bl, v)
    const torsoRight = lerpPoint(tr, br, v)
    const bulge = Math.sin(Math.PI * v) * 0.03 * torsoHeight

    // Arm progress along sleeve UV strip (0 at collar → 1 near elbow/wrist).
    const armT = clamp(v / sleeveVReach, 0, 1)
    const leftArm = hasLeftArm
      ? pointOnArm(ls, le!, lw ?? extendBeyond(ls, le!), armT)
      : torsoLeft
    const rightArm = hasRightArm
      ? pointOnArm(rs, re!, rw ?? extendBeyond(rs, re!), armT)
      : torsoRight

    // Sleeve fades out below sleeveVReach so hem stays on torso.
    const sleeveFade = 1 - smoothstep(sleeveVReach * 0.75, sleeveVReach + 0.15, v)

    for (let i = 0; i < vertsX; i++) {
      const u = i / cols
      let p = lerpPoint(torsoLeft, torsoRight, u)

      // Soft belly bulge on torso columns.
      const center = lerpPoint(torsoLeft, torsoRight, 0.5)
      const outward = norm(sub(p, center))
      p = add(p, scale(outward, bulge * Math.abs(u - 0.5) * 2))

      // Left sleeve columns (u → 0) pull toward left arm chain.
      if (hasLeftArm && u < 0.38) {
        const edge = 1 - u / 0.38 // 1 at left edge, 0 at u=0.38
        const w = smoothstep(0.15, 1, edge) * sleeveFade
        // Outer tip tracks arm; blends into torso left edge.
        const sleeveTarget = lerpPoint(torsoLeft, leftArm, edge)
        p = lerpPoint(p, sleeveTarget, w)
      }

      // Right sleeve columns (u → 1) pull toward right arm chain.
      if (hasRightArm && u > 0.62) {
        const edge = (u - 0.62) / 0.38 // 0 at 0.62, 1 at right edge
        const w = smoothstep(0.15, 1, edge) * sleeveFade
        const sleeveTarget = lerpPoint(torsoRight, rightArm, edge)
        p = lerpPoint(p, sleeveTarget, w)
      }

      const idx = (j * vertsX + i) * 2
      positions[idx] = p.x
      positions[idx + 1] = p.y
      uvs[idx] = u
      uvs[idx + 1] = v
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

  return { positions, uvs, indices }
}

/** Shoulder → elbow → wrist polyline. t∈[0,1]. */
function pointOnArm(shoulder: Point, elbow: Point, wrist: Point, t: number): Point {
  const x = clamp(t, 0, 1)
  if (x < 0.55) return lerpPoint(shoulder, elbow, x / 0.55)
  return lerpPoint(elbow, wrist, (x - 0.55) / 0.45)
}

function extendBeyond(from: Point, through: Point): Point {
  const d = sub(through, from)
  return add(through, scale(d, 0.35))
}

function lerpPoint(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1), 0, 1)
  return t * t * (3 - 2 * t)
}

/** Convert pixel-space mesh positions to clip space, optional mirror. */
export function pixelsToClip(
  positions: Float32Array,
  width: number,
  height: number,
  mirror: boolean,
  out?: Float32Array,
): Float32Array {
  const dest = out && out.length === positions.length ? out : new Float32Array(positions.length)
  for (let i = 0; i < positions.length; i += 2) {
    let x = (positions[i] / width) * 2 - 1
    const y = 1 - (positions[i + 1] / height) * 2
    if (mirror) x = -x
    dest[i] = x
    dest[i + 1] = y
  }
  return dest
}
