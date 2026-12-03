import {
  FilesetResolver,
  PoseLandmarker,
  type PoseLandmarkerResult,
} from '@mediapipe/tasks-vision'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { FitTuning, Garment } from '../lib/garments'
import { smoothPoint, type Point } from '../lib/geometry'
import {
  computeTorsoQuad,
  drawImageQuad,
  evaluateDistance,
  shoulderSpanRatio,
  type DistanceHint,
} from '../lib/tryOnEngine'

const L_SHOULDER = 11
const R_SHOULDER = 12
const L_HIP = 23
const R_HIP = 24

const WASM_ROOT = `${import.meta.env.BASE_URL}mediapipe/wasm`
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'

const SMOOTHING = 0.45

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

  const garmentRef = useRef(garment)
  const fitRef = useRef(fitOverride)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const smoothed = useRef<Record<number, Point>>({})
  const facingRef = useRef<FacingMode>('user')
  const startedRef = useRef(false)
  const streamRef = useRef<MediaStream | null>(null)
  const landmarkerRef = useRef<PoseLandmarker | null>(null)
  const rafRef = useRef(0)
  const lastVideoTimeRef = useRef(-1)
  const distanceRef = useRef<DistanceHint>('ok')

  useEffect(() => {
    garmentRef.current = garment
  }, [garment])

  useEffect(() => {
    fitRef.current = fitOverride
  }, [fitOverride])

  useEffect(() => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      imgRef.current = img
    }
    img.src = garment.src
  }, [garment.src])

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

  const draw = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      canvas: HTMLCanvasElement,
      video: HTMLVideoElement,
      result: PoseLandmarkerResult,
    ) => {
      const w = canvas.width
      const h = canvas.height
      const mirror = facingRef.current === 'user'

      ctx.save()
      if (mirror) {
        ctx.translate(w, 0)
        ctx.scale(-1, 1)
      }
      ctx.clearRect(0, 0, w, h)
      ctx.drawImage(video, 0, 0, w, h)

      const lm = result.landmarks?.[0]
      const img = imgRef.current
      if (!lm || !img) {
        ctx.restore()
        if (!lm) setStatus('no-body')
        return
      }
      setStatus('ready')

      const pick = (i: number): Point => {
        const p = smoothPoint(
          smoothed.current[i] ?? null,
          { x: lm[i].x * w, y: lm[i].y * h },
          SMOOTHING,
        )
        smoothed.current[i] = p
        return p
      }

      const anchors = {
        leftShoulder: pick(L_SHOULDER),
        rightShoulder: pick(R_SHOULDER),
        leftHip: pick(L_HIP),
        rightHip: pick(R_HIP),
      }

      const ratio = shoulderSpanRatio(anchors, w)
      const hint = evaluateDistance(ratio)
      if (hint !== distanceRef.current) {
        distanceRef.current = hint
        setDistanceHint(hint)
      }

      const quad = computeTorsoQuad(anchors, fitRef.current)
      ctx.globalAlpha = 0.95
      drawImageQuad(ctx, img, quad.tl, quad.tr, quad.br, quad.bl)
      ctx.restore()
    },
    [],
  )

  const runLoop = useCallback(() => {
    const loop = () => {
      const video = videoRef.current
      const canvas = canvasRef.current
      const landmarker = landmarkerRef.current
      if (!video || !canvas || !landmarker) {
        rafRef.current = requestAnimationFrame(loop)
        return
      }
      const ctx = canvas.getContext('2d')
      if (!ctx || video.readyState < 2) {
        rafRef.current = requestAnimationFrame(loop)
        return
      }
      if (canvas.width !== video.videoWidth && video.videoWidth > 0) {
        canvas.width = video.videoWidth
        canvas.height = video.videoHeight
      }
      if (video.currentTime !== lastVideoTimeRef.current) {
        lastVideoTimeRef.current = video.currentTime
        const result = landmarker.detectForVideo(video, performance.now())
        draw(ctx, canvas, video, result)
      }
      rafRef.current = requestAnimationFrame(loop)
    }
    rafRef.current = requestAnimationFrame(loop)
  }, [videoRef, canvasRef, draw])

  const start = useCallback(async () => {
    if (startedRef.current) return
    startedRef.current = true
    try {
      setStatus('requesting-camera')
      await openCamera('user')

      setStatus('loading-model')
      const vision = await FilesetResolver.forVisionTasks(WASM_ROOT)
      try {
        landmarkerRef.current = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
          runningMode: 'VIDEO',
          numPoses: 1,
        })
      } catch {
        landmarkerRef.current = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate: 'CPU' },
          runningMode: 'VIDEO',
          numPoses: 1,
        })
      }

      setStatus('ready')
      runLoop()
    } catch (err) {
      startedRef.current = false
      stopStream()
      setStatus('error')
      setErrorMsg(errorText(err))
    }
  }, [openCamera, runLoop, stopStream])

  const flipCamera = useCallback(async () => {
    if (!startedRef.current) return
    const next: FacingMode = facingRef.current === 'user' ? 'environment' : 'user'
    try {
      await openCamera(next)
      smoothed.current = {}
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
    startedRef.current = false
    lastVideoTimeRef.current = -1
    smoothed.current = {}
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
      landmarkerRef.current?.close()
      streamRef.current?.getTracks().forEach((t) => t.stop())
    },
    [],
  )

  return {
    status,
    errorMsg,
    facingMode,
    distanceHint,
    start,
    flipCamera,
    stop,
    capture,
  }
}
