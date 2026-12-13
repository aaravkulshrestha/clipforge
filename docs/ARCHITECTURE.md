# Clip Farm — Architecture & Plan

Clip Farm turns long-form videos the user owns (or is authorised to use) into vertical 9:16 Shorts with animated captions.

## 1. Proposed architecture

```
 Browser (Next.js 16 / React 19 / TS / Tailwind v4 / Framer Motion / Lucide)
     │  same-origin  /api/*  (Next rewrite → FastAPI, httpOnly JWT cookie)
     ▼
 FastAPI (Python 3.11+)
   ├─ auth          email+password (bcrypt, JWT cookie), optional Google OAuth
   ├─ projects      upload (MP4/MOV/WebM), YouTube URL metadata (oEmbed / Data API, *no download*)
   ├─ clips         list / edit / re-render / export / download
   ├─ admin         plan limits, retention, users, copyright complaints
   └─ jobs          progress polling
     │ enqueue
     ▼
 Job runner  ── Celery + Redis when CELERY_BROKER_URL is set
             └─ in-process thread pool otherwise (local dev, zero setup)
     │
     ▼
 Pipeline (each stage is a swappable provider)
   1. probe          ffprobe → duration, resolution, fps
   2. audio          ffmpeg → 16 kHz mono WAV
   3. transcribe     faster-whisper (word timestamps, VAD). The small model detects the language;
                     English → WHISPER_MODEL (small), everything else → WHISPER_MULTILINGUAL_MODEL
                     (large-v3-turbo: far better Hindi). Hindi gets a Devanagari prompt (no Urdu-script
                     drift) and 15 s windows (Devanagari overflows Whisper's ~224-token window at 30 s).
                     Looping/no-speech output is dropped.   │ mock provider (labelled DEMO)
      + signals      in parallel on the CPU: loudness grid (vocal energy) + scene cuts (visual pace)
   4. highlights     LLM via any OpenAI-compatible API (OpenAI, Groq, OpenRouter, Ollama, vLLM)
                     │ fallback: local scorer, English + Hindi + Hinglish lexicons, hook in the first
                     4 s, energy/pace/visual relative to the video's own baseline, sentence-clean
                     boundaries from word timings, near-duplicate suppression
   5. reframe        OpenCV face detection (bundled YuNet ONNX, Haar cascade fallback)
                     face: median filter + dead-zone/hysteresis follow + instant cuts on speaker change
                     center ("Smart crop"): one locked-off position per shot on the active speaker
                     (mouth motion), moving only on scene cuts → ffmpeg sendcmd-driven crop,
                     or blurred-background fill when no face is found
   6. captions       ASS subtitles with per-word active highlight, 5 presets + user templates,
                     burned via libass (Inter; Mukta for Devanagari)
   7. render/export  H.264/AAC 1080×1920 (or source-limited), captioned + clean versions
     │
     ▼
 Storage  ── local disk (default) │ S3-compatible (AWS S3, R2, MinIO, Supabase Storage S3 API)
 Database ── PostgreSQL (prod) │ SQLite (zero-config local dev) via SQLAlchemy 2
 Retention ── periodic sweeper deletes source/intermediate files after N hours (admin setting)
```

**Compliance stance:** the clipping flow never downloads from YouTube (the separate downloader page does, via yt-dlp). A YouTube URL on a project is used only to fetch public metadata (title, thumbnail, duration) via oEmbed / the YouTube Data API, and the user is told to upload their own copy of the file (e.g. downloaded from YouTube Studio for their own channel). Every processing request requires an explicit rights-confirmation checkbox, which is stored with a timestamp.

## 2. Folder structure

```
clipforge/
├─ docker-compose.yml          postgres, redis, api, worker, web
├─ .env.example
├─ docs/ARCHITECTURE.md
├─ backend/
│  ├─ requirements.txt  requirements-ai.txt
│  ├─ Dockerfile
│  ├─ app/
│  │  ├─ main.py               FastAPI app, routers, startup
│  │  ├─ config.py             env settings (pydantic-settings)
│  │  ├─ db.py  models.py  schemas.py
│  │  ├─ security.py  deps.py  usage.py
│  │  ├─ storage.py            LocalStorage / S3Storage
│  │  ├─ jobs.py               job runner (Celery or threads) + progress
│  │  ├─ worker.py             Celery app entry
│  │  ├─ routers/  auth.py projects.py clips.py jobs.py admin.py legal.py
│  │  └─ pipeline/
│  │     ├─ media.py           ffprobe/ffmpeg helpers
│  │     ├─ transcribe.py      faster-whisper (English + multilingual models) + mock
│  │     ├─ signals.py         vocal energy + scene-cut pace for highlight scoring
│  │     ├─ highlights.py      LLM provider + multilingual multi-signal scorer
│  │     ├─ reframe.py         face detection + crop path
│  │     ├─ captions.py        ASS generation, presets
│  │     ├─ render.py          final encode
│  │     └─ orchestrator.py    process_project / render_clip
│  └─ tests/
└─ frontend/
   ├─ next.config.ts           /api rewrite to backend
   └─ src/
      ├─ app/  (marketing)/page.tsx  login  register  dashboard  projects/new
      │        projects/[id]  projects/[id]/clips/[clipId]  settings  admin  legal/*
      ├─ components/  ui/  landing/  editor/  app-shell
      └─ lib/  api.ts  auth.tsx  captions.ts  types.ts
```

## 3. Database schema

| table | key columns |
|---|---|
| **users** | id (uuid), email (unique), password_hash (nullable for Google), name, google_sub, is_admin, created_at |
| **plan_settings** | id=1, monthly_minutes, monthly_clips, max_upload_mb, export_max_height, retention_hours, premium_templates_free (bool) — edited in admin |
| **usage_periods** | id, user_id → users, period (YYYY-MM), minutes_used, clips_used · unique(user_id, period) |
| **projects** | id, user_id, title, source_type (upload/youtube_meta), youtube_url, youtube_video_id, thumbnail_url, source_key, source_filename, duration_s, width, height, fps, language, clip_min_s, clip_max_s, status (draft/queued/processing/ready/failed), error, rights_confirmed_at, rights_ip, transcript_provider, highlight_provider, is_demo, source_deleted_at, created_at, updated_at |
| **transcripts** | id, project_id (unique), language, text, segments (JSON: [{start,end,text,speaker,words:[{w,s,e}]}]) |
| **clips** | id, project_id, idx, start_s, end_s, title, hook, reason, caption, score (0-100, *editorial*), score_breakdown (JSON), crop_mode (face/center/blur), crop_x (manual offset, nullable), crop_path (JSON face-track keyframes from the last render, used by the live preview), aspect (9:16/1:1/4:5), volume, caption_style (JSON), words_override (JSON), status, output_key, output_clean_key, preview_key, thumbnail_key, rendered_at |
| **jobs** | id, user_id, project_id, clip_id, kind (process/render), status (queued/running/done/failed), stage, progress (0-100), message, error, created_at, finished_at |
| **templates** | id, user_id, name, settings (JSON: caption_style, captions_enabled, optional grade / aspect / framing; see app/templates.py), created_at, updated_at. `users.preferences.template_id` = the default for new clips |
| **copyright_reports** | id, reporter_name, reporter_email, work_description, infringing_url_or_project, statement_good_faith, status, created_at |

## 4. API endpoints (all under /api)

```
POST /auth/register  /auth/login  /auth/logout   GET /auth/me
GET  /auth/google/login  /auth/google/callback            (if GOOGLE_CLIENT_ID set)
GET  /stats                                         dashboard numbers + remaining quota
GET  /youtube/metadata?url=                         oEmbed/Data API (no download)
GET  /projects   POST /projects (multipart upload)  GET/PATCH/DELETE /projects/{id}
POST /projects/{id}/process                         start pipeline
GET  /projects/{id}/transcript
GET  /projects/{id}/source                          authorised stream (range requests)
GET  /clips/{id}  PATCH /clips/{id}  POST /clips/{id}/render  POST /clips/{id}/regenerate
GET  /clips/{id}/file?variant=captioned|clean|preview|thumb
GET  /jobs/{id}   GET /jobs?project_id=
GET/PUT /admin/settings   GET /admin/users   GET /admin/reports   POST /admin/cleanup
POST /legal/copyright-report
GET  /health   GET /capabilities  (which providers are real vs demo)
```

## 5. Dependencies

Backend: fastapi, uvicorn, sqlalchemy 2, psycopg (Postgres), pydantic-settings, python-multipart, passlib/bcrypt, pyjwt, httpx, authlib (Google), boto3 (S3), celery + redis (optional), opencv-python-headless, numpy. AI extras: faster-whisper (CTranslate2). System: FFmpeg ≥ 5 with libass.

Frontend: next, react, typescript, tailwindcss v4, framer-motion, lucide-react, clsx.

## 6. Infrastructure estimate

| tier | setup | rough monthly cost |
|---|---|---|
| Local dev | laptop, SQLite, thread runner, faster-whisper `small` on CPU (~0.3–0.5× real-time) | free |
| Free/hobby | 1 VPS 4 vCPU / 8 GB (Hetzner/Oracle free ARM), Postgres + Redis in Docker, R2 storage, Groq/OpenRouter free-tier LLM | ₹0–1,500 |
| Growth | API on small VM, separate GPU worker (T4/L4 spot) for whisper `large-v3` (~20× real-time), managed Postgres, S3/R2 | ₹15k–40k |

Rules of thumb: a 1-hour source ≈ 1–3 GB upload, ~6 min CPU transcription per 10 min audio with `small`, ~10–30 s render per 60 s clip on 4 vCPU. Storage is the main cost, hence the auto-deletion setting.

## 7. Known limitations

- Projects can't be created from a YouTube video directly. URLs give metadata only; the video file must be uploaded.
- Speaker identification is a pause/turn heuristic, not true diarization (pyannote can be plugged in; it needs a HF token).
- Engagement scores are editorial heuristics/LLM opinions — not view predictions.
- Active-speaker detection is a mouth-motion heuristic used in Smart crop; follow mode tracks the most prominent face.

## 8. Implementation status

All eight phases are implemented and tested end-to-end (pytest API flow in thread and Celery modes, plus a headless-browser run through register → upload → process → edit → render → download):

| Phase | Status |
|---|---|
| 1 Landing page & dashboard | done |
| 2 Auth & database | done (email/password, Google OAuth when configured, SQLite/Postgres, additive auto-migration) |
| 3 Upload & transcription | done (faster-whisper with load-status reporting, SRT/VTT import, labelled demo mode) |
| 4 Highlight detection | done (OpenAI-compatible LLM + heuristic fallback, snapped to sentence boundaries) |
| 5 Clipping & reframing | done (face tracking, blur fill, manual crop, 9:16 / 4:5 / 1:1) |
| 6 Subtitles & editor | done (5 presets, full styling, text editing, live preview matching the render) |
| 7 Export | done (captioned + clean MP4, SRT, presigned S3 downloads) |
| 8 Compliance, tests, deployment | done (rights log, legal pages, complaint workflow, retention, Docker Compose) |
