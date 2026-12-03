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
 * Build a garment mesh that follows torso + arms.
 *
 * UV matches authored SVGs: u=0 wearer's left sleeve, u=1 right sleeve,
 * v=0 collar, v=1 hem. Anchors must already be in displayed pixel space
 * (mirror landmarks first when the preview is mirrored).
 */
export function buildTorsoMeshPixels(
  anchors: TorsoAnchors,
  fit: FitParams,
  cols = 20,
  rows = 14,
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
  const shoulderWidth = Math.max(dist(ls, rs), 1)
  const hipWidth = Math.max(dist(lh, rh), shoulderWidth * 0.85)
  let torsoHeight = dist(shoulderMid, hipMid)
  if (torsoHeight < shoulderWidth * 0.6) {
    torsoHeight = shoulderWidth * 1.2
  }

  // Person's left → right in the current display space.
  const across = norm(sub(rs, ls))
  const downRaw = sub(hipMid, shoulderMid)
  let down =
    Math.hypot(downRaw.x, downRaw.y) > 1e-3 ? norm(downRaw) : { x: -across.y, y: across.x }
  if (down.y < 0) down = scale(down, -1)
  const up = scale(down, -1)

  const widthEase = fit.widthScale
  const sHalf = (shoulderWidth * widthEase) / 2
  const hHalf = (hipWidth * widthEase) / 2
  const topRaise = torsoHeight * fit.topOffset
  const garmentLen = torsoHeight * fit.lengthScale
  const hemMid = add(shoulderMid, scale(down, garmentLen))

  const tl = add(add(shoulderMid, scale(across, -sHalf)), scale(up, topRaise))
  const tr = add(add(shoulderMid, scale(across, sHalf)), scale(up, topRaise))
  const bl = add(hemMid, scale(across, -hHalf))
  const br = add(hemMid, scale(across, hHalf))

  // Always have arm targets (caller should synthesize elbows if missing).
  const leftElbow = le ?? add(ls, scale(across, -shoulderWidth * 0.55))
  const rightElbow = re ?? add(rs, scale(across, shoulderWidth * 0.55))
  const leftWrist = lw ?? extendBeyond(ls, leftElbow)
  const rightWrist = rw ?? extendBeyond(rs, rightElbow)

  const sleeveBand = 0.32
  const sleeveVReach = 0.6

  const vertsX = cols + 1
  const vertsY = rows + 1
  const positions = new Float32Array(vertsX * vertsY * 2)
  const uvs = new Float32Array(vertsX * vertsY * 2)

  for (let j = 0; j < vertsY; j++) {
    const v = j / rows
    const torsoLeft = lerpPoint(tl, bl, v)
    const torsoRight = lerpPoint(tr, br, v)
    const armT = clamp(v / sleeveVReach, 0, 1)
    const sleeveFade = 1 - smoothstep(sleeveVReach * 0.65, Math.min(1, sleeveVReach + 0.22), v)

    const leftArmPt = pointOnArm(ls, leftElbow, leftWrist, armT)
    const rightArmPt = pointOnArm(rs, rightElbow, rightWrist, armT)

    for (let i = 0; i < vertsX; i++) {
      const u = i / cols
      let p = lerpPoint(torsoLeft, torsoRight, u)

      if (u < sleeveBand) {
        const edge = 1 - u / sleeveBand
        const w = smoothstep(0.05, 1, edge) * sleeveFade
        p = lerpPoint(p, leftArmPt, w)
      } else if (u > 1 - sleeveBand) {
        const edge = (u - (1 - sleeveBand)) / sleeveBand
        const w = smoothstep(0.05, 1, edge) * sleeveFade
        p = lerpPoint(p, rightArmPt, w)
      } else {
        const center = lerpPoint(torsoLeft, torsoRight, 0.5)
        const outward = norm(sub(p, center))
        p = add(p, scale(outward, Math.sin(Math.PI * v) * 0.02 * torsoHeight))
      }

      const idx = (j * vertsX + i) * 2
      positions[idx] = p.x
      positions[idx + 1] = p.y
      // SVG product art is drawn facing the viewer: image-left = wearer's RIGHT.
      // Mesh u=0 is wearer's left in display space, so flip U.
      uvs[idx] = 1 - u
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

function pointOnArm(shoulder: Point, elbow: Point, wrist: Point, t: number): Point {
  const x = clamp(t, 0, 1)
  if (x < 0.55) return lerpPoint(shoulder, elbow, x / 0.55)
  return lerpPoint(elbow, wrist, (x - 0.55) / 0.45)
}

function extendBeyond(from: Point, through: Point): Point {
  return add(through, scale(sub(through, from), 0.35))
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

/** Mirror anchors into selfie preview space (x' = width - x). Labels stay anatomical. */
export function mirrorAnchors(anchors: TorsoAnchors, width: number): TorsoAnchors {
  const flip = (p: Point): Point => ({ x: width - p.x, y: p.y })
  const flipOpt = (p?: Point): Point | undefined => (p ? flip(p) : undefined)
  return {
    leftShoulder: flip(anchors.leftShoulder),
    rightShoulder: flip(anchors.rightShoulder),
    leftHip: flip(anchors.leftHip),
    rightHip: flip(anchors.rightHip),
    leftElbow: flipOpt(anchors.leftElbow),
    rightElbow: flipOpt(anchors.rightElbow),
    leftWrist: flipOpt(anchors.leftWrist),
    rightWrist: flipOpt(anchors.rightWrist),
  }
}
