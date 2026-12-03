from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_ROOT = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND_ROOT.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix='TRYON_', env_file='.env', extra='ignore')

    database_url: str = f'sqlite+aiosqlite:///{BACKEND_ROOT / "data" / "tryon.db"}'
    media_dir: Path = BACKEND_ROOT / 'data' / 'media'
    cors_origins: str = (
        'http://127.0.0.1:5173,http://localhost:5173,'
        'http://127.0.0.1:4173,http://localhost:4173'
    )
    seed_builtin: bool = True
    # Frontend public garments are served by Vite; we still seed metadata.
    frontend_garment_base: str = '/garments'

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(',') if o.strip()]


settings = Settings()
settings.media_dir.mkdir(parents=True, exist_ok=True)
(settings.media_dir / 'garments').mkdir(parents=True, exist_ok=True)
(settings.media_dir / 'captures').mkdir(parents=True, exist_ok=True)
