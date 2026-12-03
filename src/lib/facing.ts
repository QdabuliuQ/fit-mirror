import type { LandmarkPoint } from '../workers/poseProtocol'

export type BodyFacing = 'front' | 'back'

const NOSE = 0
const L_SHOULDER = 11
const R_SHOULDER = 12

/**
 * Estimate whether the person faces the camera.
 * MediaPipe image space: when facing the camera, the person's RIGHT shoulder
 * appears on the LEFT side of the frame (smaller x).
 */
export function estimateBodyFacing(landmarks: LandmarkPoint[]): BodyFacing | null {
  const ls = landmarks[L_SHOULDER]
  const rs = landmarks[R_SHOULDER]
  const nose = landmarks[NOSE]
  if (!ls || !rs) return null

  const span = Math.abs(ls.x - rs.x)
  // Nearly side-on — keep previous facing (caller handles null).
  if (span < 0.04) return null

  const facingCameraByShoulders = rs.x < ls.x
  const noseVis = nose?.visibility ?? 1
  const noseBetween =
    nose != null &&
    nose.x > Math.min(ls.x, rs.x) - 0.05 &&
    nose.x < Math.max(ls.x, rs.x) + 0.05

  if (facingCameraByShoulders && noseVis >= 0.35 && noseBetween) return 'front'
  if (!facingCameraByShoulders || noseVis < 0.25) return 'back'
  return facingCameraByShoulders ? 'front' : 'back'
}

/** Hysteresis helper: only flip after `need` consistent samples. */
export class FacingTracker {
  private current: BodyFacing = 'front'
  private pending: BodyFacing | null = null
  private streak = 0
  private readonly need: number

  constructor(need = 4) {
    this.need = need
  }

  reset() {
    this.current = 'front'
    this.pending = null
    this.streak = 0
  }

  update(sample: BodyFacing | null): BodyFacing {
    if (!sample) return this.current
    if (sample === this.current) {
      this.pending = null
      this.streak = 0
      return this.current
    }
    if (sample !== this.pending) {
      this.pending = sample
      this.streak = 1
      return this.current
    }
    this.streak += 1
    if (this.streak >= this.need) {
      this.current = sample
      this.pending = null
      this.streak = 0
    }
    return this.current
  }
}
