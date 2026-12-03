import { useEffect, useMemo, useRef, useState } from 'react'
import { usePoseTryOn } from '../hooks/usePoseTryOn'
import {
  checkBackendHealth,
  createLocalGarment,
  fetchGarments,
  saveCapture,
  uploadGarment,
} from '../lib/api'
import {
  BUILTIN_GARMENTS,
  FIT_PRESETS,
  GARMENT_TYPE_OPTIONS,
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

  const [garments, setGarments] = useState<Garment[]>(BUILTIN_GARMENTS)
  const [fromApi, setFromApi] = useState(false)
  const [backendOk, setBackendOk] = useState(false)
  const [selectedId, setSelectedId] = useState(BUILTIN_GARMENTS[0].id)
  const [fit, setFit] = useState<FitTuning>(FIT_PRESETS.tshirt)
  const [showFit, setShowFit] = useState(false)
  const [showUpload, setShowUpload] = useState(false)
  const [captured, setCaptured] = useState<string | null>(null)
  const [savingCapture, setSavingCapture] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [apiMessage, setApiMessage] = useState('')

  const [customName, setCustomName] = useState('')
  const [customType, setCustomType] = useState<GarmentType>('tshirt')
  const [frontFile, setFrontFile] = useState<File | null>(null)
  const [backFile, setBackFile] = useState<File | null>(null)
  const [frontPreview, setFrontPreview] = useState<string | null>(null)
  const [backPreview, setBackPreview] = useState<string | null>(null)

  const garment = useMemo(
    () => garments.find((g) => g.id === selectedId) ?? garments[0] ?? BUILTIN_GARMENTS[0],
    [garments, selectedId],
  )

  const {
    status,
    errorMsg,
    distanceHint,
    bodyFacing,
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

  useEffect(() => {
    return () => {
      if (frontPreview) URL.revokeObjectURL(frontPreview)
      if (backPreview) URL.revokeObjectURL(backPreview)
    }
  }, [frontPreview, backPreview])

  // Keep fit knobs in sync when switching garments or when presets change (HMR).
  useEffect(() => {
    setFit({
      topOffset: garment.topOffset,
      lengthScale: garment.lengthScale,
      widthScale: garment.widthScale,
    })
  }, [garment.id, garment.topOffset, garment.lengthScale, garment.widthScale])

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

  const onPickFront = (file: File | null) => {
    if (frontPreview) URL.revokeObjectURL(frontPreview)
    setFrontFile(file)
    setFrontPreview(file ? URL.createObjectURL(file) : null)
    if (file && !customName) {
      setCustomName(file.name.replace(/\.[^.]+$/, '') || '我的衣服')
    }
  }

  const onPickBack = (file: File | null) => {
    if (backPreview) URL.revokeObjectURL(backPreview)
    setBackFile(file)
    setBackPreview(file ? URL.createObjectURL(file) : null)
  }

  const handleAddCustomGarment = async () => {
    if (!frontFile) {
      setApiMessage('请先选择正面服装图')
      return
    }
    setUploading(true)
    setApiMessage('')
    const name = customName.trim() || '自定义服装'
    const fitPreset = FIT_PRESETS[customType]
    try {
      let created: Garment
      if (backendOk) {
        created = await uploadGarment({
          front: frontFile,
          back: backFile,
          name,
          description: backFile ? '自定义 · 含正反面' : '自定义 · 仅正面',
          type: customType,
        })
        setFromApi(true)
      } else {
        created = createLocalGarment({
          front: frontFile,
          back: backFile,
          name,
          type: customType,
          fit: fitPreset,
        })
      }
      setGarments((prev) => [...prev, created])
      selectGarment(created)
      setApiMessage(
        backendOk
          ? `已添加并同步后端：${created.name}`
          : `已本地添加：${created.name}（转身可切背面）`,
      )
      setShowUpload(false)
      onPickFront(null)
      onPickBack(null)
      setCustomName('')
    } catch (err) {
      setApiMessage(err instanceof Error ? err.message : '添加失败')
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
          {running && status === 'ready' && (
            <span className="distance"> · {bodyFacing === 'front' ? '正面' : '背面'}</span>
          )}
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
                上传衣服正反面图后，面对镜头贴正面，转身贴背面。姿态在本地完成。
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
                  <span className="garment-desc">
                    {g.srcBack ? '正+背 · ' : ''}
                    {g.description}
                  </span>
                </button>
              ))}
            </div>

            <div className="upload-row">
              <button
                type="button"
                className="btn ghost wide"
                onClick={() => setShowUpload((v) => !v)}
              >
                {showUpload ? '收起自定义上传' : '自定义衣服（正/反面）'}
              </button>
            </div>

            {showUpload && (
              <div className="custom-upload">
                <label className="field">
                  <span>名称</span>
                  <input
                    type="text"
                    value={customName}
                    placeholder="例如：我的卫衣"
                    onChange={(e) => setCustomName(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span>类型</span>
                  <select
                    value={customType}
                    onChange={(e) => setCustomType(e.target.value as GarmentType)}
                  >
                    {GARMENT_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="dual-pick">
                  <label className="pick-card">
                    <span>正面图 *</span>
                    {frontPreview ? (
                      <img src={frontPreview} alt="正面预览" />
                    ) : (
                      <em>透明 PNG/SVG</em>
                    )}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      onChange={(e) => onPickFront(e.target.files?.[0] ?? null)}
                    />
                  </label>
                  <label className="pick-card">
                    <span>背面图（可选）</span>
                    {backPreview ? (
                      <img src={backPreview} alt="背面预览" />
                    ) : (
                      <em>转身时切换</em>
                    )}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      onChange={(e) => onPickBack(e.target.files?.[0] ?? null)}
                    />
                  </label>
                </div>

                <button
                  type="button"
                  className="btn primary wide"
                  disabled={!frontFile || uploading}
                  onClick={() => void handleAddCustomGarment()}
                >
                  {uploading ? '添加中…' : backendOk ? '添加并同步后端' : '添加并立即试穿'}
                </button>
                <p className="hint-mini">
                  建议：去底透明 PNG；正面/背面各一张。面对镜头用正面，转身用背面。
                </p>
              </div>
            )}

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
                  min={1}
                  max={2.2}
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
                  min={0.85}
                  max={1.5}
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
              <li>实时加强：领口挖空、袖管随手臂、身体光照混合、网格防抖</li>
              <li>正面站立、双臂略张开、上半身完整入镜</li>
              <li>自定义请上传去底透明实拍 PNG，观感会明显好于插画</li>
              <li>实时 AR 仍非生成式写真；要海报级效果需另接生图</li>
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
