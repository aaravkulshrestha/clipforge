"""Speech-to-text providers.

Segment format used everywhere:
  {"start": float, "end": float, "text": str, "speaker": int,
   "words": [{"w": str, "s": float, "e": float}]}
"""

import logging
import os
import re
import threading

os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
os.environ.setdefault("HF_HUB_DOWNLOAD_TIMEOUT", "60")
from collections.abc import Callable
from pathlib import Path

from ..config import get_settings

log = logging.getLogger("clipforge.transcribe")

_models: dict[str, object] = {}  # model name → loaded WhisperModel (English + multilingual can both be resident)
_load_error: str | None = None  # set when the main model could not be loaded (e.g. no network to fetch weights)


class TranscriptionUnavailable(RuntimeError):
    pass


def whisper_installed() -> bool:
    try:
        import faster_whisper  # noqa: F401

        return True
    except ImportError:
        return False


def whisper_available() -> bool:
    """Installed and the model has not failed to load."""
    return whisper_installed() and _load_error is None


def model_status() -> dict:
    return {"installed": whisper_installed(), "loaded": bool(_models), "models": sorted(_models), "device": _model_device, "error": _load_error}


def preload() -> None:
    """Load the model in the background at startup so status is accurate and the first job is fast."""
    if not whisper_installed() or get_settings().transcriber == "mock":
        return
    try:
        _get_model()
    except Exception:  # noqa: BLE001
        pass


_GPU_ERR = ("cublas", "cudnn", "cuda", "cudart", "nvrtc", "gpu")
_gpu_broken = False  # set once CUDA failed; every later load uses the CPU
_model_device: str | None = None
_model_lock = threading.Lock()


def _looks_like_gpu_error(e: BaseException) -> bool:
    msg = str(e).lower()
    return any(k in msg for k in _GPU_ERR)


def _add_cuda_dll_dirs() -> None:
    """On Windows, make the CUDA runtime from the `nvidia-cublas-cu12` / `nvidia-cudnn-cu12` wheels
    (requirements-gpu.txt) loadable. Without it the GPU is detected but cuBLAS can't be found, and
    transcription silently falls back to the much slower CPU."""
    if os.name != "nt":
        return
    import importlib.util

    for mod in ("nvidia.cublas", "nvidia.cudnn", "nvidia.cuda_nvrtc", "nvidia.cuda_runtime"):
        try:
            spec = importlib.util.find_spec(mod)
        except (ImportError, ValueError):
            continue
        for loc in (spec.submodule_search_locations or []) if spec else []:
            b = Path(loc) / "bin"
            if b.is_dir() and str(b) not in os.environ.get("PATH", ""):
                os.add_dll_directory(str(b))
                os.environ["PATH"] = str(b) + os.pathsep + os.environ.get("PATH", "")


_add_cuda_dll_dirs()


def _pick_device() -> str:
    s = get_settings()
    if s.whisper_device != "auto":
        return "cpu" if (s.whisper_device == "cuda" and _gpu_broken) else s.whisper_device
    if _gpu_broken:
        return "cpu"
    try:
        import ctranslate2

        return "cuda" if ctranslate2.get_cuda_device_count() > 0 else "cpu"
    except Exception:  # noqa: BLE001
        return "cpu"


def _load(name: str, device: str):
    from faster_whisper import WhisperModel

    s = get_settings()
    compute = s.whisper_compute_type if device == "cpu" else "float16"
    log.info("loading faster-whisper %s on %s (%s)", name, device, compute)
    s.whisper_download_dir.mkdir(parents=True, exist_ok=True)
    # faster-whisper uses only 4 CPU threads by default; use the whole machine
    threads = min(16, os.cpu_count() or 4) if device == "cpu" else 0
    model = WhisperModel(name, device=device, compute_type=compute, cpu_threads=threads,
                         download_root=str(s.whisper_download_dir.resolve()))
    if device == "cuda":
        # A GPU can be detected while the CUDA runtime DLLs (cuBLAS / cuDNN) are missing; that only
        # surfaces on the first real inference. Probe with 1 s of silence so we can fall back now.
        import numpy as np

        segs, _ = model.transcribe(np.zeros(16000, dtype=np.float32), beam_size=1, vad_filter=False)
        list(segs)
    return model


def _get_model(name: str | None = None):
    global _load_error, _gpu_broken, _model_device
    s = get_settings()
    name = name or s.whisper_model
    main = name == s.whisper_model
    with _model_lock:
        if name in _models:
            return _models[name]
        device = _pick_device()
        try:
            try:
                model = _load(name, device)
            except Exception as e:
                if device != "cuda" or not _looks_like_gpu_error(e):
                    raise
                log.warning("GPU transcription unavailable (%s); falling back to CPU", e)
                _gpu_broken, device = True, "cpu"
                _models.clear()  # anything already on the GPU must follow to the CPU
                model = _load(name, "cpu")
        except Exception as e:
            log.warning("faster-whisper model %s could not be loaded: %s", name, e)
            if main:
                _load_error = f"{type(e).__name__}: {e}"[:300]
            raise
        _models[name], _model_device = model, device
        if main:
            _load_error = None
        return model


def _reset_to_cpu() -> None:
    global _gpu_broken
    with _model_lock:
        _gpu_broken = True
        _models.clear()


def assign_speakers(segments: list[dict], gap_s: float = 1.2) -> list[dict]:
    """Lightweight speaker-turn heuristic: a long pause or a question→answer turn flips the speaker.

    This is NOT true diarization; it only gives the editor useful turn boundaries.
    """
    spk = 0
    prev = None
    for seg in segments:
        if prev is not None:
            gap = seg["start"] - prev["end"]
            if gap >= gap_s or (prev["text"].rstrip().endswith("?") and gap >= 0.35):
                spk = 1 - spk
        seg["speaker"] = spk
        prev = seg
    return segments


def load_wav_16k(path: Path):
    """Read the 16 kHz mono PCM WAV that media.extract_audio writes, as float32 in [-1, 1].

    Passing an array to faster-whisper skips its PyAV decoder, which breaks with newer PyAV
    releases ("open() got an unexpected keyword argument 'metadata_errors'").
    """
    import wave

    import numpy as np

    with wave.open(str(path), "rb") as w:
        if w.getsampwidth() != 2:
            raise TranscriptionUnavailable(f"Unexpected WAV sample width {w.getsampwidth()}")
        rate, channels, frames = w.getframerate(), w.getnchannels(), w.readframes(w.getnframes())
    audio = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
    if channels > 1:
        audio = audio.reshape(-1, channels).mean(axis=1)
    if rate != 16000:  # extract_audio always writes 16 kHz; resample defensively anyway
        n = int(len(audio) * 16000 / rate)
        audio = np.interp(np.linspace(0, len(audio) - 1, n), np.arange(len(audio)), audio).astype(np.float32)
    return audio


# A prompt in the target script keeps Whisper writing in it. Without one, Hindi speech often comes out
# partly in Urdu (Arabic script), with stray Tamil/Bengali letters, or as romanised Hinglish.
SCRIPT_PROMPTS = {
    "hi": "नमस्ते दोस्तों, आज हम इसके बारे में बात करेंगे।",
}


# Scripts that Whisper's tokenizer spends many tokens on (Devanagari, other Indic scripts, Arabic, Thai…).
# A 30 s window of fast speech in them overflows the ~224 tokens Whisper decodes per window and the rest
# of the window is silently lost (measured: ~30% of a Hindi conversation). 15 s windows fit.
DENSE_SCRIPT_LANGS = {"hi", "mr", "ne", "sa", "bn", "as", "gu", "pa", "or", "ta", "te", "kn", "ml", "si",
                      "ur", "ar", "fa", "ps", "sd", "th", "lo", "km", "my", "bo", "am", "ka", "hy", "yi", "he"}


def detect_language(model, pcm) -> tuple[str, float]:
    lang, prob, all_probs = model.detect_language(pcm, vad_filter=True, language_detection_segments=3)
    probs = dict(all_probs)
    # Spoken Hindi and Urdu are the same language and Whisper often labels Hindi speech "ur".
    # Prefer Hindi (Devanagari captions) unless Urdu clearly dominates; Urdu can still be chosen explicitly.
    if lang == "ur" and probs.get("hi", 0.0) >= 0.35 * prob:
        lang, prob = "hi", probs["hi"] + prob
    return lang, float(prob)


def _looped(text: str) -> bool:
    """Whisper's classic failure: one phrase repeated over and over. Real speech compresses ~2x at most
    (Devanagari a little more, being 3 bytes a letter); a loop compresses 5-8x."""
    import zlib

    b = text.encode("utf-8")
    return len(b) > 80 and len(b) / len(zlib.compress(b)) > 3.5


def _decode(model, pcm, lang: str, duration: float, on_progress: Callable[[float], None]) -> list[dict]:
    s = get_settings()
    batch = s.whisper_batch_size if _model_device == "cuda" else 1
    prompt = SCRIPT_PROMPTS.get(lang)
    # condition_on_previous_text=False: each window is decoded fresh, so one bad guess can't snowball
    # into a repeated/looping line for the rest of the video
    kw = {"language": lang, "word_timestamps": True, "vad_filter": True, "beam_size": 5,
          "initial_prompt": prompt, "condition_on_previous_text": False,
          "chunk_length": 15 if lang in DENSE_SCRIPT_LANGS else 30}
    if batch > 1:
        from faster_whisper import BatchedInferencePipeline

        segs_iter, _info = BatchedInferencePipeline(model).transcribe(pcm, batch_size=batch, **kw)
    else:
        segs_iter, _info = model.transcribe(pcm, **kw)
    segments = []
    for seg in segs_iter:
        text = seg.text.strip()
        if duration:
            on_progress(min(1.0, seg.end / duration))
        # hallucinations over music/silence: the model itself says it's probably not speech
        echo = bool(prompt) and len(text) > 12 and text in prompt  # the prompt repeated back over silence
        if not text or echo or (seg.no_speech_prob > 0.6 and seg.avg_logprob < -1.0):
            continue
        if _looped(text):  # "I will kill them. I will kill them. I will kill them…": a decoding loop, not speech
            log.info("dropping looped segment %.1f-%.1f: %s…", seg.start, seg.end, text[:60])
            continue
        words = [{"w": w.word.strip(), "s": round(w.start, 3), "e": round(w.end, 3)} for w in (seg.words or []) if w.word.strip()]
        segments.append({"start": round(seg.start, 3), "end": round(seg.end, 3), "text": text, "words": words})
    segments.sort(key=lambda x: x["start"])
    return segments


def transcribe_whisper(audio: Path, language: str | None, duration: float, on_progress: Callable[[float], None],
                       on_status: Callable[[str], None] | None = None) -> tuple[list[dict], str, str]:
    """Returns (segments, language, model name).

    English goes to `whisper_model`; anything else to `whisper_multilingual_model` (much better at
    Hindi and other languages). With language "auto" the small model detects the language first.
    """
    s = get_settings()
    status = on_status or (lambda _m: None)
    pcm = load_wav_16k(audio)
    lang = None if language in (None, "", "auto") else language
    multi = s.whisper_multilingual_model if s.whisper_multilingual_model not in ("", s.whisper_model) else ""
    for attempt in (1, 2):
        try:
            base = _get_model()
        except Exception as e:  # noqa: BLE001
            raise TranscriptionUnavailable(f"Could not load Whisper model: {e}") from e
        on_progress(0.0)
        try:
            want, model, name = lang, base, s.whisper_model
            if want is None:
                status("Detecting the spoken language")
                want, prob = detect_language(base, pcm)
                log.info("detected language %s (%.2f) with %s", want, prob, s.whisper_model)
            if want != "en" and multi:
                if multi not in _models:
                    status(f"Loading the multilingual speech model ({multi}). The first run downloads it (~1.6 GB)")
                # (detection stays with the small model: large-v3-turbo's language ID is unreliable and
                # can say "en" for Hindi, which makes Whisper translate instead of transcribe)
                try:
                    model, name = _get_model(multi), multi
                except Exception as e:  # noqa: BLE001
                    log.warning("multilingual model %s unavailable (%s); using %s", multi, e, s.whisper_model)
            status(f"Transcribing ({want})")
            return assign_speakers(_decode(model, pcm, want, duration, on_progress)), want, name
        except Exception as e:
            if attempt == 1 and _model_device == "cuda" and _looks_like_gpu_error(e):
                log.warning("GPU failed during transcription (%s); retrying on CPU", e)
                _reset_to_cpu()
                continue
            raise
    raise RuntimeError("unreachable")


def _interpolate_words(text: str, start: float, end: float) -> list[dict]:
    toks = text.split()
    if not toks:
        return []
    weights = [max(1, len(t)) for t in toks]
    total = sum(weights)
    span = max(0.01, end - start)
    out, t = [], start
    for tok, wgt in zip(toks, weights):
        d = span * wgt / total
        out.append({"w": tok, "s": round(t, 3), "e": round(t + d, 3)})
        t += d
    return out


_ts = re.compile(r"(\d+):(\d{2}):(\d{2})[,.](\d{1,3})|(\d{2}):(\d{2})[,.](\d{1,3})")


def _parse_ts(s: str) -> float:
    m = _ts.search(s)
    if not m:
        raise ValueError(s)
    if m.group(1):
        h, mi, se, ms = m.group(1), m.group(2), m.group(3), m.group(4)
    else:
        h, mi, se, ms = "0", m.group(5), m.group(6), m.group(7)
    return int(h) * 3600 + int(mi) * 60 + int(se) + int(ms.ljust(3, "0")) / 1000


def parse_caption_file(path: Path) -> list[dict]:
    """Parse SRT or WebVTT (e.g. captions exported from YouTube Studio for your own video)."""
    raw = path.read_text(encoding="utf-8-sig", errors="replace").replace("\r", "")
    blocks = re.split(r"\n\s*\n", raw)
    segments = []
    for b in blocks:
        lines = [ln for ln in b.strip().split("\n") if ln.strip()]
        idx = next((i for i, ln in enumerate(lines) if "-->" in ln), None)
        if idx is None:
            continue
        a, _, z = lines[idx].partition("-->")
        try:
            st, en = _parse_ts(a), _parse_ts(z)
        except ValueError:
            continue
        text = " ".join(lines[idx + 1:])
        text = re.sub(r"<[^>]+>", "", text).strip()
        if not text or en <= st:
            continue
        # YouTube auto-captions repeat the previous line; drop exact repeats
        if segments and segments[-1]["text"] == text:
            segments[-1]["end"] = en
            continue
        segments.append({"start": st, "end": en, "text": text, "words": _interpolate_words(text, st, en)})
    if not segments:
        raise ValueError("No captions could be read from that file. Upload a valid .srt or .vtt file.")
    return assign_speakers(segments)


_DEMO_SENTENCES = [
    "This transcript is placeholder text because no speech recognition model is available.",
    "Install faster-whisper or upload an SRT file to get a real transcript of your video.",
    "Here is the surprising part that most people never notice about this workflow.",
    "The secret is simple, and it changed how I approach every single project.",
    "Why does this matter? Because attention is the scarcest resource you have.",
    "Let me tell you a quick story about the first time this went completely wrong.",
    "Number one: start with the hook, not the introduction.",
    "Honestly, this was the funniest mistake I have ever made on camera.",
]


def transcribe_mock(duration: float) -> list[dict]:
    segs, t, i = [], 0.5, 0
    while t < max(5.0, duration - 1):
        text = _DEMO_SENTENCES[i % len(_DEMO_SENTENCES)]
        d = 4.0 + (i % 3)
        segs.append({"start": round(t, 2), "end": round(t + d, 2), "text": text, "words": _interpolate_words(text, t, t + d)})
        t += d + 0.6
        i += 1
    return assign_speakers(segs)
