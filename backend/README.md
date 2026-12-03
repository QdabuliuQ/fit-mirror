# TRYON Backend

FastAPI + SQLite：服装目录、透明图上传、试衣抓拍归档。

## 启动

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

- Swagger：http://127.0.0.1:8000/docs
- 健康检查：http://127.0.0.1:8000/api/health

## 主要接口

- `GET /api/garments` 服装列表
- `POST /api/garments/upload` multipart 上传服装图
- `POST /api/captures` body 含 `imageDataUrl`（canvas data URL）
- `GET /media/...` 静态媒体

详细字段见仓库根目录 `docs/TECH.md`。
