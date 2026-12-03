# TRYON 技术文档

## 1. 产品概述

TRYON 是一个**浏览器实时 AR 试衣 Demo**：用户授权摄像头后，系统用姿态关键点把透明上装贴到身体上。姿态推理在浏览器本地完成；Python 后端负责服装目录、自定义上传与抓拍归档。

| 能力 | 运行位置 | 说明 |
|------|----------|------|
| 摄像头采集 | 浏览器 | `getUserMedia`，需 HTTPS / localhost |
| 人体姿态 | 浏览器 Web Worker | MediaPipe PoseLandmarker（降采样帧） |
| 服装贴合渲染 | 浏览器 WebGL2 | 10×8 torso mesh + 透明纹理 |
| 服装目录 / 上传 | Python 后端 | FastAPI + SQLite |
| 抓拍保存 | Python 后端 | 可选上传 PNG 归档 |

**非目标（当前版本）**：写真级扩散生成试衣、尺码推荐、3D 布料物理。

---

## 2. 系统架构

```text
┌──────────────────────────────────────────────────────────────┐
│  Browser (Vite + React + TS)                                 │
│  ┌──────────┐   ImageBitmap≤480px    ┌────────────────────┐ │
│  │ Camera   │───────────────────────▶│ Pose Worker        │ │
│  │ Video    │                        │ MediaPipe WASM/GPU │ │
│  └────┬─────┘◀──── landmarks ────────┴────────────────────┘ │
│       │                                                      │
│       ▼                                                      │
│  WebGL2：video texture + torso mesh garment warp             │
│       │                                                      │
│       └──────── REST (garments / captures) ───────────────── │
└───────────────────────────────┬──────────────────────────────┘
                                ▼
┌──────────────────────────────────────────────────────────────┐
│  Backend (FastAPI · Python) · SQLite · /media                │
└──────────────────────────────────────────────────────────────┘
```

姿态在 **Worker** 推理，贴装在 **WebGL2** 绘制；实时链路不经过后端。

---

## 3. 前端技术

### 3.1 技术栈

- Vite 8 + React 19 + TypeScript
- `@mediapipe/tasks-vision` PoseLandmarker（Web Worker · `VIDEO`）
- WebGL2 torso mesh 贴装

### 3.2 核心模块

| 路径 | 职责 |
|------|------|
| `src/hooks/usePoseTryOn.ts` | 相机、Worker 调度、WebGL 渲染循环 |
| `src/workers/poseWorker.ts` | Worker 内 MediaPipe 姿态推理 |
| `src/lib/webglTryOn.ts` | WebGL2 视频底图 + 服装 mesh |
| `src/lib/torsoMesh.ts` | 肩/髋 → 多段 torso mesh |
| `src/lib/tryOnEngine.ts` | 距离评估、四边形工具 |
| `src/lib/geometry.ts` | 向量运算与 EMA 平滑 |
| `src/lib/garments.ts` | 服装类型、内置目录、默认 fit |
| `src/lib/api.ts` | 后端 REST 客户端 |
| `src/components/VirtualTryOn.tsx` | 试衣 UI、fit 微调、抓拍 |

### 3.3 贴装算法

MediaPipe 关点索引：

- 左肩 `11` / 右肩 `12`
- 左髋 `23` / 右髋 `24`

流程：

1. 主线程将视频帧降采样为 ImageBitmap（宽≤480）送入 Worker
2. Worker `detectForVideo` 返回归一化关点；主线程 EMA 平滑（`alpha ≈ 0.45`）
3. `buildTorsoMeshPixels` 生成约 10×8 网格（含轻微中段外扩）
4. WebGL2 先画镜像视频纹理，再 alpha 混合服装 mesh
5. Fit：`topOffset` / `lengthScale` / `widthScale` 控制领口、衣长、宽度

距离提示：肩宽占画面宽度比 `< 0.12` 过远，`> 0.45` 过近。

### 3.4 MediaPipe 资源

- WASM：`postinstall` 复制到 `public/mediapipe/wasm`
- 模型：Google Storage 的 `pose_landmarker_lite.task`（首次需联网下载）

---

## 4. 后端技术

### 4.1 技术栈

- Python 3.9+
- FastAPI + Uvicorn
- SQLite（`aiosqlite` / SQLAlchemy 2.x）
- 本地文件存储：`backend/data/media/`

### 4.2 API 一览

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/health` | 健康检查 |
| GET | `/api/garments` | 服装列表 |
| GET | `/api/garments/{id}` | 单件详情 |
| POST | `/api/garments` | JSON 创建（引用已有 URL） |
| POST | `/api/garments/upload` | multipart 上传透明图并入库 |
| PATCH | `/api/garments/{id}` | 更新名称 / fit 等 |
| DELETE | `/api/garments/{id}` | 删除（内置可保护） |
| GET | `/api/captures` | 抓拍列表 |
| POST | `/api/captures` | 上传 data URL / 文件保存抓拍 |
| DELETE | `/api/captures/{id}` | 删除抓拍 |
| GET | `/media/...` | 静态媒体 |

### 4.3 数据模型

**garments**

| 字段 | 类型 | 说明 |
|------|------|------|
| id | str | 主键 |
| name | str | 显示名 |
| description | str | 简介 |
| type | str | tshirt / hoodie / jacket / sweater / shirt |
| src | str | 图片 URL（相对 `/media/...` 或前端静态路径） |
| top_offset / length_scale / width_scale | float | 贴合参数 |
| builtin | bool | 是否种子内置 |
| created_at | datetime | 创建时间 |

**captures**

| 字段 | 类型 | 说明 |
|------|------|------|
| id | str | 主键 |
| garment_id | str? | 关联服装 |
| image_path | str | 相对媒体路径 |
| created_at | datetime | 创建时间 |

---

## 5. 目录结构

```text
ai试衣/
├── docs/
│   └── TECH.md                 # 本文档
├── backend/
│   ├── app/
│   │   ├── main.py             # FastAPI 入口
│   │   ├── config.py
│   │   ├── db.py
│   │   ├── models.py
│   │   ├── schemas.py
│   │   ├── seed.py
│   │   └── routers/
│   ├── data/                   # SQLite + 上传文件（gitignore）
│   ├── requirements.txt
│   └── README.md
├── public/garments/            # 前端内置 SVG
├── src/                        # React 前端
├── scripts/copy-mediapipe-wasm.mjs
└── README.md
```

---

## 6. 本地开发

### 前端

```bash
npm install
npm run dev
```

默认 `http://127.0.0.1:5173`，Vite 将 `/api`、`/media` 代理到后端 `8000`。

### 后端

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

API 文档：`http://127.0.0.1:8000/docs`

### 环境变量

| 变量 | 默认 | 说明 |
|------|------|------|
| `VITE_API_BASE` | 空（走同源代理） | 前端 API 根路径，如 `http://127.0.0.1:8000` |
| `TRYON_CORS_ORIGINS` | `http://127.0.0.1:5173,...` | 后端 CORS |
| `TRYON_DATABASE_URL` | `sqlite+aiosqlite:///./data/tryon.db` | 数据库 |
| `TRYON_MEDIA_DIR` | `./data/media` | 媒体目录 |

---

## 7. 部署建议

1. **前端**：`npm run build` → 静态托管（Cloudflare Pages / GitHub Pages / Nginx）
2. **后端**：Uvicorn / Gunicorn+Uvicorn，反向代理 HTTPS
3. 摄像头必须 HTTPS（或 localhost）
4. 生产环境将 `VITE_API_BASE` 指到后端公网域名，并收紧 CORS

GitHub Pages 仅适合纯前端静态演示；带上传/抓拍归档时需同时部署后端。

---

## 8. 已知局限与演进

**局限**

- 2D 贴图，无真实褶皱与遮挡（手臂在身前会穿帮）
- 侧身、快速移动稳定性差
- MVP 以上装为主

**可选演进**

1. 浏览器人像分割，改善手臂遮挡
2. 后端接入 CatVTON / IDM-VTON：抓拍 → 写真级试衣图
3. 多段 mesh warp（肩/胸/腰）提升贴合

---

## 9. 参考开源

- [rokib16x/virtual-try-on](https://github.com/rokib16x/virtual-try-on) — 实时 MediaPipe 贴装
- [pravoobi/try-on](https://github.com/pravoobi/try-on) — 浏览器 TPS + 分割
- [yisol/IDM-VTON](https://github.com/yisol/IDM-VTON) / [Zheng-Chong/CatVTON](https://github.com/Zheng-Chong/CatVTON) — 生成式试衣
