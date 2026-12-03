export interface LandmarkPoint {
  x: number
  y: number
  z?: number
  visibility?: number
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
      skipped?: boolean
    }
  | { type: 'error'; message: string }
