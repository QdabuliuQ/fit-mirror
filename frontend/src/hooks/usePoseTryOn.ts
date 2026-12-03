import { useCallback, useEffect, useRef, useState } from 'react'
import type { BodyLandmark } from '../lib/bodySurface'
import { FacingTracker, estimateBodyFacing, type BodyFacing } from '../lib/facing'
import type { FitTuning, Garment } from '../lib/garments'
import { smoothPoint, type Point } from '../lib/geometry'
import { evaluateDistance, type DistanceHint } from '../lib/tryOnEngine'
import { WebGLTryOnRenderer } from '../lib/webglTryOn'
import type {
  LandmarkPoint,
  PoseWorkerRequest,
  PoseWorkerResponse,
  SegmentationMaskPayload,
} from '../workers/poseProtocol'

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`图片加载失败: ${src}`))
    img.src = src
  })
}

const L_SHOULDER = 11
const R_SHOULDER = 12
const R_HIP = 24

// Absolute URL so Vite's worker module runner does not resolve public WASM as source.
const WASM_ROOT = new URL(
  `${import.meta.env.BASE_URL}mediapipe/wasm`,
  window.location.origin,
).href.replace(/\/+$/, '')
// Full model: better landmarks + usable person segmentation for medium-tier fit.
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task'

/** Downscale pose input for Worker inference. */
const DETECT_MAX_WIDTH = 480
const SMOOTHING = 0.38
const KEY_LANDMARKS = [0, 11, 12, 13, 14, 15, 16, 23, 24]

export type TryOnStatus =
  | 'idle'
  | 'requesting-camera'
  | 'loading-model'
  | 'ready'
  | 'no-body'
  | 'error'

export type FacingMode = 'user' | 'environment'

interface Params {
  videoRef: React.RefObject<HTMLVideoElement | null>
  canvasRef: React.RefObject<HTMLCanvasElement | null>
  garment: Garment
  fitOverride: FitTuning
}

function errorText(err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === 'NotAllowedError')
      return '摄像头权限被拒绝，请在浏览器设置中允许后重试。'
    if (err.name === 'NotFoundError' || err.name === 'OverconstrainedError')
      return '当前设备没有可用摄像头。'
    if (err.name === 'NotReadableError')
      return '摄像头正被其他应用占用，请关闭后重试。'
    return err.message
  }
  return err instanceof Error ? err.message : '发生未知错误。'
}

function waitForWorkerReady(worker: Worker): Promise<void> {
  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent<PoseWorkerResponse>) => {
      if (event.data.type === 'ready') {
        cleanup()
        resolve()
      } else if (event.data.type === 'error') {
        cleanup()
        reject(new Error(event.data.message))
      }
    }
    const onError = () => {
      cleanup()
      reject(new Error('姿态 Worker 启动失败'))
    }
    const cleanup = () => {
      worker.removeEventListener('message', onMessage)
      worker.removeEventListener('error', onError)
    }
    worker.addEventListener('message', onMessage)
    worker.addEventListener('error', onError)
    const init: PoseWorkerRequest = {
      type: 'init',
      wasmRoot: WASM_ROOT,
      modelUrl: MODEL_URL,
    }
    worker.postMessage(init)
  })
}

export function usePoseTryOn({
  videoRef,
  canvasRef,
  garment,
  fitOverride,
}: Params) {
  const [status, setStatus] = useState<TryOnStatus>('idle')
  const [errorMsg, setErrorMsg] = useState('')
  const [facingMode, setFacingMode] = useState<FacingMode>('user')
  const [distanceHint, setDistanceHint] = useState<DistanceHint>('ok')
  const [bodyFacing, setBodyFacing] = useState<BodyFacing>('front')

  const garmentRef = useRef(garment)
  const fitRef = useRef(fitOverride)
  const frontImgRef = useRef<HTMLImageElement | null>(null)
  const backImgRef = useRef<HTMLImageElement | null>(null)
  const smoothed = useRef<Record<number, Point>>({})
  const facingRef = useRef<FacingMode>('user')
  const startedRef = useRef(false)
  const streamRef = useRef<MediaStream | null>(null)
  const workerRef = useRef<Worker | null>(null)
  const rendererRef = useRef<WebGLTryOnRenderer | null>(null)
  const rafRef = useRef(0)
  const lastVideoTimeRef = useRef(-1)
  const distanceRef = useRef<DistanceHint>('ok')
  const latestLandmarksRef = useRef<LandmarkPoint[] | null>(null)
  const latestMaskRef = useRef<SegmentationMaskPayload | null>(null)
  const displayLandmarksRef = useRef<BodyLandmark[] | null>(null)
  const workerBusyRef = useRef(false)
  const frameIdRef = useRef(0)
  const hasBodyRef = useRef(false)
  const facingTrackerRef = useRef(new FacingTracker(4))
  const bodyFacingRef = useRef<BodyFacing>('front')

  useEffect(() => {
    garmentRef.current = garment
  }, [garment])

  useEffect(() => {
    fitRef.current = fitOverride
  }, [fitOverride])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const front = await loadImage(garment.src)
        if (cancelled) return
        frontImgRef.current = front
        let back: HTMLImageElement | null = null
        if (garment.srcBack) {
          try {
            back = await loadImage(garment.srcBack)
          } catch {
            back = front
          }
        } else {
          back = front
        }
        if (cancelled) return
        backImgRef.current = back
        rendererRef.current?.setGarmentImages(front, back)
      } catch {
        /* keep previous textures on failure */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [garment.src, garment.srcBack])

  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
  }, [])

  const openCamera = useCallback(
    async (mode: FacingMode) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('当前环境无法访问摄像头，请使用 HTTPS 或 localhost。')
      }
      stopStream()
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: mode },
          width: { ideal: 720 },
          height: { ideal: 960 },
        },
        audio: false,
      })
      streamRef.current = stream
      facingRef.current = mode
      setFacingMode(mode)

      const video = videoRef.current
      if (!video) throw new Error('视频元素未就绪。')
      video.srcObject = stream
      video.setAttribute('playsinline', 'true')
      await video.play()
    },
    [stopStream, videoRef],
  )

  /** Smooth landmarks into displayed pixel space (optionally mirrored). */
  const toDisplayLandmarks = useCallback(
    (lm: LandmarkPoint[], width: number, height: number, mirror: boolean): BodyLandmark[] => {
      const out: BodyLandmark[] = new Array(lm.length)
      for (let i = 0; i < lm.length; i++) {
        const src = lm[i]
        if (!src) {
          out[i] = { x: 0, y: 0, visibility: 0 }
          continue
        }
        let x = src.x * width
        const y = src.y * height
        if (mirror) x = width - x
        if (KEY_LANDMARKS.includes(i)) {
          const p = smoothPoint(smoothed.current[i] ?? null, { x, y }, SMOOTHING)
          smoothed.current[i] = p
          out[i] = { x: p.x, y: p.y, z: src.z, visibility: src.visibility }
        } else {
          out[i] = { x, y, z: src.z, visibility: src.visibility }
        }
      }
      return out
    },
    [],
  )

  const runLoop = useCallback(() => {
    const loop = () => {
      const video = videoRef.current
      const canvas = canvasRef.current
      const renderer = rendererRef.current
      const worker = workerRef.current

      if (!video || !canvas || !renderer || video.readyState < 2) {
        rafRef.current = requestAnimationFrame(loop)
        return
      }

      const width = video.videoWidth
      const height = video.videoHeight
      if (width <= 0 || height <= 0) {
        rafRef.current = requestAnimationFrame(loop)
        return
      }

      // Dispatch a downscaled frame to the pose worker when idle.
      if (
        worker &&
        !workerBusyRef.current &&
        video.currentTime !== lastVideoTimeRef.current
      ) {
        lastVideoTimeRef.current = video.currentTime
        workerBusyRef.current = true
        const id = ++frameIdRef.current
        const scale = Math.min(1, DETECT_MAX_WIDTH / width)
        const dw = Math.max(1, Math.round(width * scale))
        const dh = Math.max(1, Math.round(height * scale))

        void createImageBitmap(video, {
          resizeWidth: dw,
          resizeHeight: dh,
          resizeQuality: 'low',
        })
          .then((bitmap) => {
            if (!workerRef.current) {
              bitmap.close()
              workerBusyRef.current = false
              return
            }
            const msg: PoseWorkerRequest = {
              type: 'frame',
              id,
              timestamp: performance.now(),
              bitmap,
            }
            workerRef.current.postMessage(msg, [bitmap])
          })
          .catch(() => {
            workerBusyRef.current = false
          })
      }

      const lm = latestLandmarksRef.current
      const mirrorPreview = facingRef.current === 'user'
      let displayLm: BodyLandmark[] | null = null
      if (lm && lm.length > R_HIP) {
        displayLm = toDisplayLandmarks(lm, width, height, mirrorPreview)
        displayLandmarksRef.current = displayLm

        const ls = displayLm[L_SHOULDER]
        const rs = displayLm[R_SHOULDER]
        const shoulderSpan = Math.hypot(rs.x - ls.x, rs.y - ls.y)
        const ratio = width > 0 ? shoulderSpan / width : 0
        const hint = evaluateDistance(ratio)
        if (hint !== distanceRef.current) {
          distanceRef.current = hint
          setDistanceHint(hint)
        }

        const nextFacing = facingTrackerRef.current.update(estimateBodyFacing(lm))
        if (nextFacing !== bodyFacingRef.current) {
          bodyFacingRef.current = nextFacing
          setBodyFacing(nextFacing)
        }
        renderer.setGarmentSide(nextFacing)

        if (!hasBodyRef.current) {
          hasBodyRef.current = true
          setStatus('ready')
        }
      } else if (hasBodyRef.current) {
        hasBodyRef.current = false
        displayLandmarksRef.current = null
        setStatus('no-body')
      }

      const mask = latestMaskRef.current
      if (mask) renderer.setPersonMask(mask)

      renderer.render({
        video,
        width,
        height,
        mirrorVideo: mirrorPreview,
        landmarks: displayLm ?? displayLandmarksRef.current,
        fit: fitRef.current,
      })

      rafRef.current = requestAnimationFrame(loop)
    }
    rafRef.current = requestAnimationFrame(loop)
  }, [videoRef, canvasRef, toDisplayLandmarks])

  const start = useCallback(async () => {
    if (startedRef.current) return
    startedRef.current = true
    try {
      setStatus('requesting-camera')
      await openCamera('user')

      const canvas = canvasRef.current
      if (!canvas) throw new Error('画布未就绪')

      setStatus('loading-model')
      rendererRef.current?.dispose()
      rendererRef.current = new WebGLTryOnRenderer(canvas)
      if (frontImgRef.current) {
        rendererRef.current.setGarmentImages(
          frontImgRef.current,
          backImgRef.current ?? frontImgRef.current,
        )
      }
      facingTrackerRef.current.reset()
      bodyFacingRef.current = 'front'
      setBodyFacing('front')

      const worker = new Worker(new URL('../workers/poseWorker.ts', import.meta.url), {
        type: 'module',
      })
      workerRef.current = worker
      worker.onmessage = (event: MessageEvent<PoseWorkerResponse>) => {
        const data = event.data
        if (data.type === 'result') {
          workerBusyRef.current = false
          if (!data.skipped && data.id === frameIdRef.current) {
            latestLandmarksRef.current = data.landmarks
            latestMaskRef.current = data.mask ?? null
          }
        } else if (data.type === 'error') {
          workerBusyRef.current = false
          setStatus('error')
          setErrorMsg(data.message)
        }
      }
      await waitForWorkerReady(worker)

      setStatus('ready')
      runLoop()
    } catch (err) {
      startedRef.current = false
      stopStream()
      workerRef.current?.postMessage({ type: 'close' } satisfies PoseWorkerRequest)
      workerRef.current?.terminate()
      workerRef.current = null
      rendererRef.current?.dispose()
      rendererRef.current = null
      setStatus('error')
      setErrorMsg(errorText(err))
    }
  }, [openCamera, runLoop, stopStream, canvasRef])

  const flipCamera = useCallback(async () => {
    if (!startedRef.current) return
    const next: FacingMode = facingRef.current === 'user' ? 'environment' : 'user'
    try {
      await openCamera(next)
      smoothed.current = {}
      latestLandmarksRef.current = null
      latestMaskRef.current = null
      displayLandmarksRef.current = null
    } catch (err) {
      setErrorMsg(errorText(err))
      try {
        await openCamera(facingRef.current)
      } catch {
        setStatus('error')
      }
    }
  }, [openCamera])

  const stop = useCallback(() => {
    cancelAnimationFrame(rafRef.current)
    stopStream()
    const video = videoRef.current
    if (video) video.srcObject = null
    workerRef.current?.postMessage({ type: 'close' } satisfies PoseWorkerRequest)
    workerRef.current?.terminate()
    workerRef.current = null
    rendererRef.current?.dispose()
    rendererRef.current = null
    startedRef.current = false
    lastVideoTimeRef.current = -1
    workerBusyRef.current = false
    smoothed.current = {}
    latestLandmarksRef.current = null
    latestMaskRef.current = null
    displayLandmarksRef.current = null
    hasBodyRef.current = false
    facingTrackerRef.current.reset()
    bodyFacingRef.current = 'front'
    setBodyFacing('front')
    setStatus('idle')
    setDistanceHint('ok')
  }, [stopStream, videoRef])

  const capture = useCallback((): string | null => {
    const canvas = canvasRef.current
    if (!canvas || canvas.width === 0) return null
    return canvas.toDataURL('image/png')
  }, [canvasRef])

  useEffect(
    () => () => {
      cancelAnimationFrame(rafRef.current)
      workerRef.current?.postMessage({ type: 'close' } satisfies PoseWorkerRequest)
      workerRef.current?.terminate()
      workerRef.current = null
      rendererRef.current?.dispose()
      rendererRef.current = null
      streamRef.current?.getTracks().forEach((t) => t.stop())
    },
    [],
  )

  return {
    status,
    errorMsg,
    facingMode,
    distanceHint,
    bodyFacing,
    start,
    flipCamera,
    stop,
    capture,
  }
}
