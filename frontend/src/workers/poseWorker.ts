/// <reference lib="webworker" />

import { ImageSegmenter, PoseLandmarker } from '@mediapipe/tasks-vision'
import type { PoseWorkerRequest, PoseWorkerResponse } from './poseProtocol'

type ModuleFactoryFn = (moduleArg?: Record<string, unknown>) => Promise<unknown>
type WasmFileset = { wasmLoaderPath: string; wasmBinaryPath: string }

declare const self: DedicatedWorkerGlobalScope & {
  ModuleFactory?: ModuleFactoryFn
}

const SEG_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite'

let landmarker: PoseLandmarker | null = null
let segmenter: ImageSegmenter | null = null
let busy = false
let wasmBinaryPath = ''

function post(msg: PoseWorkerResponse, transfer?: Transferable[]) {
  if (transfer?.length) self.postMessage(msg, transfer)
  else self.postMessage(msg)
}

/**
 * Vite ES module workers intercept dynamic import() of /public assets and the
 * classic MediaPipe UMD glue never assigns self.ModuleFactory. Fetch the ESM
 * glue as a blob so import bypasses Vite, then skip MediaPipe's own loader
 * import by leaving wasmLoaderPath empty.
 */
async function installModuleFactory(loaderUrl: string) {
  const res = await fetch(loaderUrl)
  if (!res.ok) {
    throw new Error(`Failed to load MediaPipe WASM glue (${res.status})`)
  }
  const blobUrl = URL.createObjectURL(
    new Blob([await res.text()], { type: 'text/javascript' }),
  )
  try {
    const mod = (await import(/* @vite-ignore */ blobUrl)) as {
      default?: ModuleFactoryFn
    }
    const factory = mod.default ?? self.ModuleFactory
    if (typeof factory !== 'function') {
      throw new Error('ModuleFactory not set.')
    }
    self.ModuleFactory = factory
  } finally {
    URL.revokeObjectURL(blobUrl)
  }
}

function visionFileset(): WasmFileset {
  return { wasmLoaderPath: '', wasmBinaryPath }
}

async function withDelegate<T>(
  create: (delegate: 'GPU' | 'CPU') => Promise<T>,
): Promise<T> {
  try {
    return await create('GPU')
  } catch {
    return await create('CPU')
  }
}

async function init(wasmRoot: string, modelUrl: string) {
  const root = wasmRoot.replace(/\/+$/, '')
  const loaderUrl = `${root}/vision_wasm_module_internal.js`
  wasmBinaryPath = `${root}/vision_wasm_module_internal.wasm`

  // Pose landmarker (body surface anchors).
  await installModuleFactory(loaderUrl)
  landmarker = await withDelegate((delegate) =>
    PoseLandmarker.createFromOptions(visionFileset(), {
      baseOptions: { modelAssetPath: modelUrl, delegate },
      runningMode: 'VIDEO',
      numPoses: 1,
    }),
  )

  // Separate selfie segmenter for person-mask occlusion (medium tier).
  // MediaPipe clears ModuleFactory after each task create — reinstall.
  await installModuleFactory(loaderUrl)
  try {
    segmenter = await withDelegate((delegate) =>
      ImageSegmenter.createFromOptions(visionFileset(), {
        baseOptions: { modelAssetPath: SEG_MODEL_URL, delegate },
        runningMode: 'VIDEO',
        outputCategoryMask: true,
        outputConfidenceMasks: true,
      }),
    )
  } catch (err) {
    console.warn('[poseWorker] ImageSegmenter unavailable, continue without mask', err)
    segmenter = null
  }

  post({ type: 'ready' })
}

function extractPersonMask(
  result: {
    categoryMask?: {
      width: number
      height: number
      getAsUint8Array: () => Uint8Array
      close?: () => void
    }
    confidenceMasks?: Array<{
      width: number
      height: number
      getAsFloat32Array: () => Float32Array
      close?: () => void
    }>
  },
): { data: Uint8Array; width: number; height: number } | null {
  // Prefer soft confidence mask for smoother garment edges.
  const conf = result.confidenceMasks?.[0]
  if (conf) {
    try {
      const floats = conf.getAsFloat32Array()
      const data = new Uint8Array(floats.length)
      let max = 0
      for (let i = 0; i < floats.length; i++) {
        const v = floats[i]
        if (v > max) max = v
        data[i] = Math.min(255, Math.max(0, Math.round(v * 255)))
      }
      if (max < 0.02) return null
      return { data, width: conf.width, height: conf.height }
    } finally {
      try {
        conf.close?.()
      } catch {
        /* ignore */
      }
      try {
        result.categoryMask?.close?.()
      } catch {
        /* ignore */
      }
      if (result.confidenceMasks) {
        for (let i = 1; i < result.confidenceMasks.length; i++) {
          try {
            result.confidenceMasks[i]?.close?.()
          } catch {
            /* ignore */
          }
        }
      }
    }
  }

  const cat = result.categoryMask
  if (!cat) return null
  try {
    const raw = cat.getAsUint8Array()
    const data = new Uint8Array(raw.length)
    let hits = 0
    for (let i = 0; i < raw.length; i++) {
      // selfie_segmenter: 0 background, >0 person
      const on = raw[i] > 0
      if (on) hits++
      data[i] = on ? 255 : 0
    }
    if (hits < 16) return null
    return { data, width: cat.width, height: cat.height }
  } finally {
    try {
      cat.close?.()
    } catch {
      /* ignore */
    }
  }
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
        segmenter?.close()
        landmarker = null
        segmenter = null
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
          const pose = landmarker.detectForVideo(data.bitmap, data.timestamp)
          const lm = pose.landmarks?.[0]

          let mask: { data: Uint8Array; width: number; height: number } | null =
            null
          if (segmenter) {
            try {
              const seg = segmenter.segmentForVideo(data.bitmap, data.timestamp)
              mask = extractPersonMask(seg)
            } catch {
              mask = null
            }
          }

          const transfer = mask ? [mask.data.buffer] : undefined
          post(
            {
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
              mask,
            },
            transfer,
          )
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
