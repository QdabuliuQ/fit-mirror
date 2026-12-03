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

export interface MeshBuffers {
  /** clip-space xy interleaved: [x,y, x,y, ...] */
  positions: Float32Array
  /** uv interleaved: [u,v, u,v, ...] */
  uvs: Float32Array
  indices: Uint16Array
  vertexCount: number
  indexCount: number
}

/**
 * Build a tapered torso mesh (cols x rows quads) from shoulder/hip anchors.
 * Positions are in pixel space — convert to clip space in the renderer.
 */
export function buildTorsoMeshPixels(
  anchors: TorsoAnchors,
  fit: FitParams,
  cols = 10,
  rows = 8,
): { positions: Float32Array; uvs: Float32Array; indices: Uint16Array } {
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

  const tl = add(sub(shoulderMid, scale(sAxis, sHalf)), scale(up, topRaise))
  const tr = add(add(shoulderMid, scale(sAxis, sHalf)), scale(up, topRaise))
  const bl = add(sub(hipMid, scale(hAxis, hHalf)), scale(down, bottomDrop))
  const br = add(add(hipMid, scale(hAxis, hHalf)), scale(down, bottomDrop))

  const vertsX = cols + 1
  const vertsY = rows + 1
  const positions = new Float32Array(vertsX * vertsY * 2)
  const uvs = new Float32Array(vertsX * vertsY * 2)

  for (let j = 0; j < vertsY; j++) {
    const v = j / rows
    const left = lerpPoint(tl, bl, v)
    const right = lerpPoint(tr, br, v)
    // Slight belly bulge in the middle bands for softer fit.
    const bulge = Math.sin(Math.PI * v) * 0.035 * torsoHeight
    for (let i = 0; i < vertsX; i++) {
      const u = i / cols
      const p = lerpPoint(left, right, u)
      // Expand outward from centerline.
      const center = lerpPoint(left, right, 0.5)
      const outward = norm(sub(p, center))
      const idx = (j * vertsX + i) * 2
      positions[idx] = p.x + outward.x * bulge * Math.abs(u - 0.5) * 2
      positions[idx + 1] = p.y + outward.y * bulge * Math.abs(u - 0.5) * 2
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

function lerpPoint(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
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
