from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = "Clip Farm"
    environment: str = "development"
    secret_key: str = "change-me-in-production-please-32+chars"
    access_token_minutes: int = 60 * 24 * 7
    cookie_secure: bool = False
    frontend_url: str = "http://localhost:3000"
    backend_public_url: str = "http://localhost:8000"

    # Database: Postgres in production, SQLite for zero-setup local dev
    database_url: str = "sqlite:///./data/clipforge.db"

    # Storage
    storage_backend: str = "local"  # local | s3
    storage_dir: Path = Path("./data/storage")
    work_dir: Path = Path("./data/work")
    s3_bucket: str = ""
    s3_endpoint_url: str = ""
    s3_region: str = "auto"
    s3_access_key_id: str = ""
    s3_secret_access_key: str = ""

    # Jobs
    celery_broker_url: str = ""  # e.g. redis://localhost:6379/0 ; empty = in-process threads
    thread_workers: int = 2

    # Transcription
    transcriber: str = "auto"  # auto | faster-whisper | mock
    whisper_model: str = "small"  # English speech, and language detection
    # Everything that isn't English (Hindi, Hinglish, Urdu, Tamil, Spanish…). The small model is poor at these:
    # large-v3-turbo is far more accurate and still fast. "" = always use whisper_model.
    whisper_multilingual_model: str = "large-v3-turbo"
    whisper_device: str = "auto"
    whisper_compute_type: str = "int8"
    # >1 = batched decoding on the GPU (faster on long videos, but its voice detection can skip lines spoken
    # over music, e.g. trailers). 1 = sequential, the most complete transcript. CPU always runs sequentially.
    whisper_batch_size: int = 1
    # Models are downloaded here (inside the project, not a hidden user cache)
    whisper_download_dir: Path = Path("./data/models")

    # Highlight LLM (any OpenAI-compatible endpoint: OpenAI, Groq, OpenRouter, Ollama, vLLM)
    llm_base_url: str = ""  # e.g. https://api.groq.com/openai/v1  or http://localhost:11434/v1
    llm_api_key: str = ""
    llm_model: str = "llama-3.1-8b-instant"
    llm_timeout_s: int = 120

    # YouTube metadata (optional, for duration). oEmbed works without a key.
    youtube_api_key: str = ""

    # Google OAuth (optional)
    google_client_id: str = ""
    google_client_secret: str = ""

    # Local testing: bypass quotas entirely
    dev_unlimited: bool = False

    # Admin bootstrap: comma-separated emails that become admins on register
    admin_emails: str = ""

    max_upload_mb_hard: int = 4096

    # YouTube → MP4 downloader page (needs `pip install "yt-dlp[default]"` and Deno or Node.js 22.6+)
    youtube_downloader: bool = True

    # Optional folder containing ffmpeg/ffprobe when they aren't on PATH
    ffmpeg_dir: str = ""

    # Clip encode quality (libx264). Slower preset / lower CRF = better quality and slower renders.
    # On a weak CPU, set RENDER_PRESET=medium to roughly halve render time with a small quality cost.
    render_preset: str = "slow"
    render_crf: int = 18

    @property
    def admin_email_set(self) -> set[str]:
        return {e.strip().lower() for e in self.admin_emails.split(",") if e.strip()}


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    s.storage_dir.mkdir(parents=True, exist_ok=True)
    s.work_dir.mkdir(parents=True, exist_ok=True)
    if s.database_url.startswith("sqlite:///./"):
        Path(s.database_url.replace("sqlite:///", "")).parent.mkdir(parents=True, exist_ok=True)
    return s
