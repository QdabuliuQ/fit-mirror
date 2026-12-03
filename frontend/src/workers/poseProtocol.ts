export interface LandmarkPoint {
  x: number
  y: number
  z?: number
  visibility?: number
}

export interface SegmentationMaskPayload {
  /** Per-pixel person confidence, 0–255. */
  data: Uint8Array
  width: number
  height: number
}

export type PoseWorkerRequest =
  | { type: 'init'; wasmRoot: string; modelUrl: string }
  | { type: 'frame'; id: number; timestamp: number; bitmap: ImageBitmap }
  | { type: 'close' }

export type PoseWorkerResponse =
  | { type: 'ready' }
  | {
      type: 'result'
      id: number
      landmarks: LandmarkPoint[] | null
      mask?: SegmentationMaskPayload | null
      skipped?: boolean
    }
  | { type: 'error'; message: string }
