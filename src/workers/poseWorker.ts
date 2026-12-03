/// <reference lib="webworker" />

import {
  FilesetResolver,
  PoseLandmarker,
} from '@mediapipe/tasks-vision'
import type { PoseWorkerRequest, PoseWorkerResponse } from './poseProtocol'

declare const self: DedicatedWorkerGlobalScope

let landmarker: PoseLandmarker | null = null
let busy = false

function post(msg: PoseWorkerResponse) {
  self.postMessage(msg)
}

async function init(wasmRoot: string, modelUrl: string) {
  const vision = await FilesetResolver.forVisionTasks(wasmRoot)
  try {
    landmarker = await PoseLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: modelUrl, delegate: 'GPU' },
      runningMode: 'VIDEO',
      numPoses: 1,
    })
  } catch {
    landmarker = await PoseLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: modelUrl, delegate: 'CPU' },
      runningMode: 'VIDEO',
      numPoses: 1,
    })
  }
  post({ type: 'ready' })
}

self.onmessage = (event: MessageEvent<PoseWorkerRequest>) => {
  const data = event.data
  void (async () => {
    try {
      if (data.type === 'init') {
        await init(data.wasmRoot, data.modelUrl)
        return
      }

      if (data.type === 'close') {
        landmarker?.close()
        landmarker = null
        self.close()
        return
      }

      if (data.type === 'frame') {
        if (!landmarker || busy) {
          data.bitmap.close()
          post({ type: 'result', id: data.id, landmarks: null, skipped: true })
          return
        }
        busy = true
        try {
          const result = landmarker.detectForVideo(data.bitmap, data.timestamp)
          const lm = result.landmarks?.[0]
          post({
            type: 'result',
            id: data.id,
            landmarks: lm
              ? lm.map((p) => ({
                  x: p.x,
                  y: p.y,
                  z: p.z,
                  visibility: p.visibility,
                }))
              : null,
          })
        } finally {
          data.bitmap.close()
          busy = false
        }
      }
    } catch (err) {
      if (data.type === 'frame') {
        try {
          data.bitmap.close()
        } catch {
          /* ignore */
        }
      }
      post({
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
      })
      busy = false
    }
  })()
}
