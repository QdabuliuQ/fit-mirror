# FitMirror · 实时 AR 试衣

浏览器端实时试衣镜：摄像头 + MediaPipe Pose，把透明上装贴到身上。姿态在本地推理；Python（FastAPI）后端管理服装目录、上传与抓拍归档。

## 目录结构

```text
fit-mirror/
├── frontend/          # Vite + React + TypeScript 前端
├── backend/           # FastAPI Python 后端
└── docs/              # 技术文档
```

## 快速开始

### 1. 前端

```bash
cd frontend
npm install
npm run dev
```

或在仓库根目录：

```bash
npm install
npm run dev
```

打开 http://127.0.0.1:5173

### 2. 后端

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

- Swagger：http://127.0.0.1:8000/docs
- 健康检查：http://127.0.0.1:8000/api/health

Vite 已将 `/api`、`/media` 代理到 `8000`。后端未启动时，前端自动回退到内置服装目录。

## 文档

- 技术文档：[docs/TECH.md](docs/TECH.md)
- 后端说明：[backend/README.md](backend/README.md)

## 功能

- 中等贴合：身体表面 UV 网格 + Selfie 人像分割遮罩 + 深度着色
- Worker 姿态推理（Pose Full）+ WebGL 贴装（袖管跟肘/腕）
- 正/背面服装切换
- 自定义上传正面+背面图
- 贴合微调、距离提示、抓拍下载 / 存后端

## 技术栈

| 层 | 技术 |
|----|------|
| 前端 | Vite · React · TypeScript · MediaPipe Worker · WebGL2 |
| 后端 | FastAPI · SQLAlchemy · SQLite · Uvicorn |

## 部署

- 前端：`cd frontend && npm run build` → 静态托管（需 HTTPS）
- 后端：Uvicorn + 反向代理；配置 CORS 与 `VITE_API_BASE`
- 仅静态演示可用 GitHub Pages（无上传/归档）

## 参考开源

- [rokib16x/virtual-try-on](https://github.com/rokib16x/virtual-try-on)
- [pravoobi/try-on](https://github.com/pravoobi/try-on)
- [yisol/IDM-VTON](https://github.com/yisol/IDM-VTON) / [Zheng-Chong/CatVTON](https://github.com/Zheng-Chong/CatVTON)
