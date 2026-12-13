# ClipForge

An AI video pipeline that turns long videos you own into vertical Shorts, Reels and TikToks. In the app it is called Clip Farm.

You upload a video and it:
1. transcribes it with **faster-whisper**,
2. picks self-contained moments with a strong hook, using an **LLM** or a built-in multi-signal scorer,
3. reframes each moment to **9:16** with **OpenCV face detection**, or uses a blurred-background fill when no face is found,
4. burns in **word-by-word animated captions**.

You can then trim, restyle, re-crop and re-render each clip in the editor, and download it with or without captions.

**Stack:** Python, FastAPI, faster-whisper, OpenCV (YuNet), FFmpeg, Next.js, TypeScript, SQLite/Postgres, Celery, Docker.

## The AI engineering

```
video ─► audio ─► faster-whisper (word timestamps) ─┐
                  loudness + scene cuts ────────────┼─► LLM / scorer ─► face-aware crop ─► captions ─► MP4
```

- **Multilingual transcription.** A small Whisper model detects the language. English stays on it; other languages go to `large-v3-turbo`. Hindi gets a Devanagari prompt and shorter windows, and looping or no-speech output is dropped. ([transcribe.py](backend/app/pipeline/transcribe.py))
- **LLM highlight detection with a fallback.** Works with any OpenAI-compatible API. Returned time ranges are snapped to sentence boundaries, and if the call fails or returns nothing usable, the local scorer takes over. ([highlights.py](backend/app/pipeline/highlights.py))
- **Multi-signal scoring without an LLM.** Combines English, Hindi and Hinglish word lists with vocal energy, speaking pace and scene-cut rate, each judged against the video's own baseline. ([signals.py](backend/app/pipeline/signals.py))
- **Active-speaker framing.** YuNet face detection (Haar fallback), with mouth motion used to choose between people in a wide shot. ([reframe.py](backend/app/pipeline/reframe.py))
- **Facecam detection for streams.** Finds the webcam overlay from the steadiest face and the low-change region around it. ([stream.py](backend/app/pipeline/stream.py))

Clip scores are editorial judgements. They have not been evaluated against real view data, and the automated tests run without an LLM and with demo transcription.

> **Rights.** The clipping flow works on files you upload, and every processing job requires a timestamped confirmation that you own the video or are authorised to use it. A separate downloader page (yt-dlp) saves YouTube videos as MP4; use it only for videos you have the right to download.

---

## Quick start (local, no Docker)

Requirements: Python 3.11+, Node 20+, FFmpeg ≥ 5 built with libass (`ffmpeg -filters | grep ass`).

```bash
# 1. API
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
pip install -r requirements-ai.txt        # faster-whisper; skip it to run in labelled demo mode
cp ../.env.example .env                    # optional: edit LLM_* to enable LLM highlight detection
uvicorn app.main:app --reload --port 8000

# 2. Web (in another terminal)
cd frontend
npm install
npm run dev                                # http://localhost:3000
```

Register an account; **the first account becomes admin**. The admin panel at `/admin` controls the free-tier limits.
To switch quotas off entirely while testing, set `DEV_UNLIMITED=true` in `backend/.env`.

Locally the API uses **SQLite** and an **in-process job runner**, so you don't need Postgres or Redis.
The first transcription downloads the Whisper model (~460 MB for `small`) from Hugging Face.

## Docker (Postgres + Redis + Celery)

```bash
cp .env.example .env     # set SECRET_KEY at minimum
docker compose up --build
# → http://localhost:3000
```

Services: `db` (Postgres 16), `redis`, `api` (FastAPI), `worker` (Celery: transcription and rendering), `beat` (scheduled retention cleanup), `web` (Next.js standalone).
For GPU Whisper, uncomment the `deploy.resources` block on `worker` and set `WHISPER_MODEL=large-v3`.

## Hosting it (free)

See **[docs/DEPLOY.md](docs/DEPLOY.md)**: Oracle Cloud Always Free VM + `docker-compose.prod.yml` (Caddy, automatic HTTPS).

## Configuration

Everything is set with environment variables (see `.env.example`); no keys are hard-coded.

| What | Variables | Notes |
|---|---|---|
| LLM highlight detection | `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | Any OpenAI-compatible API: Groq (free tier), OpenRouter, OpenAI, or local **Ollama** / vLLM / LM Studio. Unset → heuristic scorer. |
| Transcription | `TRANSCRIBER`, `WHISPER_MODEL`, `WHISPER_DEVICE` | `auto` falls back to a **clearly labelled demo transcript** if the model can't load. Users can also upload an SRT/VTT instead. |
| Storage | `STORAGE_BACKEND=s3`, `S3_*` | AWS S3, Cloudflare R2, MinIO, or Supabase Storage (S3 endpoint). Downloads use presigned URLs. |
| Database | `DATABASE_URL` | `postgresql+psycopg://…` (Supabase Postgres works). SQLite by default. |
| Jobs | `CELERY_BROKER_URL` | Unset → thread pool inside the API. |
| Google sign-in | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Redirect URI: `{FRONTEND_URL}/api/auth/google/callback`. The button only appears when configured. |
| YouTube metadata | `YOUTUBE_API_KEY` | Optional. Only adds duration; title and thumbnail come from oEmbed without a key. |
| Export quality | `RENDER_PRESET`, `RENDER_CRF` | Defaults `slow` / `18` (libx264). Every clip is exported at full 1080p (1080×1920 for 9:16) with lanczos scaling and upscale sharpening. On a weak CPU, `RENDER_PRESET=medium` roughly halves render time. |

The status card in the sidebar and the admin panel show which providers are actually active (real Whisper vs demo, LLM vs heuristic).

## Features

- **Landing page**: hero, URL box, product preview, how it works, features, pricing, FAQ, legal footer.
- **Auth**: email/password (bcrypt, httpOnly JWT cookie), optional Google OAuth, account settings, password change, account deletion.
- **Dashboard**: videos processed, clips generated, remaining free minutes and clips, recent projects, processing history.
- **New project**: drag-and-drop MP4/MOV/WebM upload with progress, YouTube metadata look-up, optional SRT/VTT, language (20+), clip-length presets (15–30 / 30–45 / 45–60 / 60–90 s), number of clips, rights checkbox, quota pre-check.
- **Processing**: live stage tracker (audio → transcribe → find moments → render), background jobs that survive closing the tab.
- **Clips**: editorial score (0–100, labelled as *not* a view prediction) with a per-criterion breakdown, title, hook, reason, social caption, transcript with clip ranges marked.
- **Editor**: live preview (source video + CSS crop that follows the last face track + caption overlay rendered with the same rules as the burned-in captions), drag/keyboard trim on a word-density timeline, caption text editing with automatic re-timing, 5 presets (Minimal, Bold, Podcast, Creator, Highlight) plus font size, colours, outline, background box, position, words per line, uppercase, pop and box effects, aspect ratio (9:16 / 4:5 / 1:1), crop mode (follow speaker / fixed / blur fill) with manual position, volume, regenerate, save & render.
- **Stream clips** (`/stream`, or "Gaming stream" on New project): for gameplay VODs such as GTA streams. Each clip is stacked **facecam on top (30%) and gameplay below (70%)**. The facecam is found automatically: the steadiest face across the clip, then the webcam overlay around it, recognised by its edges (the streamer's room barely changes while the game constantly does). In the editor you can drag the facecam box, change the split (20–50%), move the gameplay crop or show the whole game frame over a blurred copy. Clip picking switches to a stream profile that favours loud, hype reactions (English, Hindi and Hinglish: "let's go", "bhai bhago", "police aa gayi"…).
- **Caption styles**: Minimal, Bold, Podcast, Creator, Highlight, plus trendy ones: **Vice (GTA 6 inspired)**, Karaoke (spoken words stay lit), Comic, Gamer, Neon (glow), Marker and Lowkey (lowercase). Fonts: Inter, Anton, Bangers, Permanent Marker and Mukta for Hindi, all bundled under open licences.
- **Editing tools** (all applied in the final FFmpeg render): looks/filters (Warm, Cool, Vivid, Mono, Cinematic, Vintage, Faded) with brightness/contrast/saturation; speed 0.5–2× with pitch-preserved audio and re-timed captions; fade in/out; **split at playhead** into two clips; **framing keyframes** (the crop pans between them); caption tools: click a word in the preview to fix it, find & replace, remove filler words, sentence case.
- **YouTube → MP4 downloader**: separate page (yt-dlp + Deno/Node). Admins can install the prerequisites with one click from the page.
- **Export**: H.264/AAC MP4 at 1080×1920 where the source allows, a captioned and a clean version, and an `.srt` file.
- **Admin**: editable free-tier limits (minutes, clips, upload size, source length, export height, retention, premium templates), users, copyright reports with status, recent jobs, manual retention sweep.
- **Compliance**: rights confirmation (timestamp + IP) on every job, terms, privacy policy, copyright policy with a complaint form, project/account deletion, automatic deletion of source files, no watermark removal.

## Tests

```bash
cd backend
pip install -r requirements-dev.txt
pytest -q                                   # synthetic video, demo transcription
CF_TEST_VIDEO=/path/talk.mp4 CF_TEST_SRT=/path/talk.srt pytest -q   # your own media
```

The end-to-end test covers: register (first user = admin), validation errors, a YouTube-only project being refused, upload, the rights requirement, processing, clip download (captioned, clean, SRT), editing (trim, crop, aspect, caption style), re-render, stats, admin, deletion, per-user isolation and quotas.

## Project layout

```
backend/app/
  main.py config.py db.py models.py schemas.py security.py deps.py usage.py storage.py jobs.py worker.py retention.py
  routers/   auth.py projects.py clips.py misc.py (stats, jobs, capabilities, admin, legal)
  pipeline/  media.py transcribe.py highlights.py reframe.py stream.py captions.py render.py orchestrator.py
  assets/    fonts (Inter, Mukta, Anton, Bangers, Permanent Marker), YuNet face model, Haar cascades
frontend/src/
  app/       landing, login/register, (app)/dashboard|projects|projects/new|projects/[id]|clips/[id]|settings|admin, legal/*, contact
  components/ ui, app-shell, site, editor/preview, modal, toast, project-card, phone-preview
  lib/       api, auth, captions (mirror of the backend caption renderer), types, constants
docs/ARCHITECTURE.md   architecture, schema, API, infrastructure estimates
```

## Known limitations

- **No direct YouTube ingestion.** A new project starts from an uploaded file, not a URL.
- **Speaker changes** are detected from pauses and question→answer turns, not true diarization. pyannote can be added as another provider; it needs a Hugging Face token.
- **Active-speaker detection** is a mouth-motion heuristic, used in Smart crop mode. Follow-the-speaker mode tracks the most prominent face.
- **Scores** are editorial heuristics or LLM judgements, not predictions of views or virality.
- **Schema changes**: new nullable columns are added automatically at startup. Adopt Alembic before making larger changes in production.
- **Paid plans** aren't implemented. The pricing section links to a contact page.
- The legal pages are sensible starting templates. Have them reviewed for your jurisdiction before launching publicly.
