import { useEffect, useMemo, useRef, useState } from 'react'
import { usePoseTryOn } from '../hooks/usePoseTryOn'
import {
  checkBackendHealth,
  fetchGarments,
  saveCapture,
  uploadGarment,
} from '../lib/api'
import {
  BUILTIN_GARMENTS,
  FIT_PRESETS,
  type FitTuning,
  type Garment,
  type GarmentType,
} from '../lib/garments'
import type { DistanceHint } from '../lib/tryOnEngine'

const STATUS_LABEL: Record<string, string> = {
  idle: '等待开始',
  'requesting-camera': '请求摄像头…',
  'loading-model': '加载姿态模型…',
  ready: '试衣中',
  'no-body': '未检测到人体，请正对镜头',
  error: '出错了',
}

const DISTANCE_LABEL: Record<DistanceHint, string> = {
  ok: '站位合适',
  'too-far': '请靠近一点',
  'too-close': '请后退一点',
}

function downloadDataUrl(dataUrl: string, filename: string) {
  const a = document.createElement('a')
  a.href = dataUrl
  a.download = filename
  a.click()
}

export function VirtualTryOn() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [garments, setGarments] = useState<Garment[]>(BUILTIN_GARMENTS)
  const [fromApi, setFromApi] = useState(false)
  const [backendOk, setBackendOk] = useState(false)
  const [selectedId, setSelectedId] = useState(BUILTIN_GARMENTS[0].id)
  const [fit, setFit] = useState<FitTuning>(FIT_PRESETS.tshirt)
  const [showFit, setShowFit] = useState(false)
  const [captured, setCaptured] = useState<string | null>(null)
  const [savingCapture, setSavingCapture] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [apiMessage, setApiMessage] = useState('')

  const garment = useMemo(
    () => garments.find((g) => g.id === selectedId) ?? garments[0] ?? BUILTIN_GARMENTS[0],
    [garments, selectedId],
  )

  const {
    status,
    errorMsg,
    distanceHint,
    start,
    flipCamera,
    stop,
    capture,
  } = usePoseTryOn({
    videoRef,
    canvasRef,
    garment,
    fitOverride: fit,
  })

  const running = status !== 'idle' && status !== 'error'

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const ok = await checkBackendHealth()
      if (cancelled) return
      setBackendOk(ok)
      const { garments: list, fromApi: api } = await fetchGarments()
      if (cancelled) return
      setGarments(list)
      setFromApi(api)
      setSelectedId(list[0]?.id ?? BUILTIN_GARMENTS[0].id)
      const first = list[0] ?? BUILTIN_GARMENTS[0]
      setFit({
        topOffset: first.topOffset,
        lengthScale: first.lengthScale,
        widthScale: first.widthScale,
      })
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const selectGarment = (g: Garment) => {
    setSelectedId(g.id)
    setFit({
      topOffset: g.topOffset,
      lengthScale: g.lengthScale,
      widthScale: g.widthScale,
    })
  }

  const resetFit = () => {
    setFit({
      topOffset: garment.topOffset,
      lengthScale: garment.lengthScale,
      widthScale: garment.widthScale,
    })
  }

  const handleCapture = () => {
    const data = capture()
    if (data) setCaptured(data)
  }

  const handleSaveToServer = async () => {
    if (!captured) return
    setSavingCapture(true)
    setApiMessage('')
    try {
      await saveCapture({ imageDataUrl: captured, garmentId: garment.id })
      setApiMessage('已保存到后端')
    } catch (err) {
      setApiMessage(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSavingCapture(false)
    }
  }

  const handleUploadFile = async (file: File) => {
    setUploading(true)
    setApiMessage('')
    try {
      const created = await uploadGarment({
        file,
        name: file.name.replace(/\.[^.]+$/, '') || '自定义服装',
        description: '用户上传',
        type: 'tshirt' as GarmentType,
      })
      setGarments((prev) => [...prev, created])
      selectGarment(created)
      setApiMessage(`已上传：${created.name}`)
      setFromApi(true)
    } catch (err) {
      setApiMessage(err instanceof Error ? err.message : '上传失败')
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand-block">
          <p className="brand">TRYON</p>
          <p className="tagline">
            实时 AR 试衣镜
            <span className={`api-dot${backendOk ? ' on' : ''}`}>
              {backendOk ? (fromApi ? ' · API 已连接' : ' · API 在线') : ' · 离线内置目录'}
            </span>
          </p>
        </div>
        <div className="status-chip" data-state={status}>
          {STATUS_LABEL[status] ?? status}
          {running && status !== 'no-body' && distanceHint !== 'ok' && (
            <span className="distance"> · {DISTANCE_LABEL[distanceHint]}</span>
          )}
        </div>
      </header>

      <main className="stage">
        <div className="mirror">
          <video ref={videoRef} className="hidden-video" playsInline muted />
          <canvas ref={canvasRef} className="mirror-canvas" />

          {!running && status !== 'error' && (
            <div className="overlay-panel">
              <h1 className="hero-title">站到镜头前，穿上新衣服</h1>
              <p className="hero-copy">
                姿态贴装在浏览器本地完成；服装目录与抓拍可由 Python 后端管理。
              </p>
              <button type="button" className="btn primary" onClick={() => void start()}>
                开启摄像头试衣
              </button>
            </div>
          )}

          {status === 'error' && (
            <div className="overlay-panel">
              <h1 className="hero-title">无法启动</h1>
              <p className="hero-copy">{errorMsg}</p>
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  stop()
                  void start()
                }}
              >
                重试
              </button>
            </div>
          )}

          {running && (
            <div className="mirror-actions">
              <button type="button" className="btn ghost" onClick={() => void flipCamera()}>
                切换镜头
              </button>
              <button type="button" className="btn ghost" onClick={handleCapture}>
                抓拍
              </button>
              <button type="button" className="btn ghost" onClick={stop}>
                停止
              </button>
            </div>
          )}
        </div>

        <aside className="side-panel">
          <section className="panel-section">
            <div className="section-head">
              <h2>选择服装</h2>
              <button
                type="button"
                className="btn text"
                onClick={() => setShowFit((v) => !v)}
              >
                {showFit ? '收起微调' : '贴合微调'}
              </button>
            </div>

            <div className="garment-grid" role="listbox" aria-label="服装列表">
              {garments.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  role="option"
                  aria-selected={g.id === selectedId}
                  className={`garment-card${g.id === selectedId ? ' active' : ''}`}
                  onClick={() => selectGarment(g)}
                >
                  <img src={g.src} alt="" className="garment-thumb" />
                  <span className="garment-name">{g.name}</span>
                  <span className="garment-desc">{g.description}</span>
                </button>
              ))}
            </div>

            <div className="upload-row">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void handleUploadFile(file)
                  e.target.value = ''
                }}
              />
              <button
                type="button"
                className="btn ghost wide"
                disabled={!backendOk || uploading}
                onClick={() => fileInputRef.current?.click()}
              >
                {uploading ? '上传中…' : '上传透明服装图'}
              </button>
            </div>
            {apiMessage && <p className="api-msg">{apiMessage}</p>}
          </section>

          {showFit && (
            <section className="panel-section fit-panel">
              <div className="section-head">
                <h2>贴合参数</h2>
                <button type="button" className="btn text" onClick={resetFit}>
                  恢复默认
                </button>
              </div>
              <label className="slider-row">
                <span>领口上移</span>
                <input
                  type="range"
                  min={0}
                  max={0.5}
                  step={0.01}
                  value={fit.topOffset}
                  onChange={(e) =>
                    setFit((f) => ({ ...f, topOffset: Number(e.target.value) }))
                  }
                />
                <em>{fit.topOffset.toFixed(2)}</em>
              </label>
              <label className="slider-row">
                <span>衣长</span>
                <input
                  type="range"
                  min={0.8}
                  max={2}
                  step={0.01}
                  value={fit.lengthScale}
                  onChange={(e) =>
                    setFit((f) => ({ ...f, lengthScale: Number(e.target.value) }))
                  }
                />
                <em>{fit.lengthScale.toFixed(2)}</em>
              </label>
              <label className="slider-row">
                <span>宽度</span>
                <input
                  type="range"
                  min={1.2}
                  max={2.4}
                  step={0.01}
                  value={fit.widthScale}
                  onChange={(e) =>
                    setFit((f) => ({ ...f, widthScale: Number(e.target.value) }))
                  }
                />
                <em>{fit.widthScale.toFixed(2)}</em>
              </label>
            </section>
          )}

          <section className="panel-section tips">
            <h2>使用提示</h2>
            <ul>
              <li>正面站立，肩部完整入镜效果最好</li>
              <li>侧身、交叉手臂时贴图可能漂浮</li>
              <li>姿态推理在本地；目录/抓拍走 Python 后端</li>
              <li>技术文档见 docs/TECH.md</li>
            </ul>
          </section>
        </aside>
      </main>

      {captured && (
        <div className="capture-modal" role="dialog" aria-modal="true">
          <div className="capture-card">
            <h2>试穿抓拍</h2>
            <img src={captured} alt="试衣抓拍" />
            <div className="capture-actions">
              <button
                type="button"
                className="btn primary"
                onClick={() => downloadDataUrl(captured, `tryon-${Date.now()}.png`)}
              >
                下载 PNG
              </button>
              <button
                type="button"
                className="btn ghost"
                disabled={!backendOk || savingCapture}
                onClick={() => void handleSaveToServer()}
              >
                {savingCapture ? '保存中…' : '保存到后端'}
              </button>
              <button type="button" className="btn ghost" onClick={() => setCaptured(null)}>
                关闭
              </button>
            </div>
            {apiMessage && <p className="api-msg">{apiMessage}</p>}
          </div>
        </div>
      )}
    </div>
  )
}
