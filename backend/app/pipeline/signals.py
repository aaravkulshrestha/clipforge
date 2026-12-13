"""Non-text engagement signals for picking highlights.

What people *say* is only half of what makes a clip land. These signals capture how it's said and shown:

* audio energy: loudness on a fixed grid, so raised voices, laughter, applause and music drops stand out
  against the video's own baseline (a quiet podcast and a loud vlog are judged relative to themselves)
* visual pace: scene-cut times, so fast-cut, dynamic stretches (trailers, edits, reactions) can be favoured

Everything is precomputed once per video with cumulative sums, so scoring thousands of candidate
windows is O(1) each.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

log = logging.getLogger("clipforge.signals")

STEP = 0.5  # seconds per loudness bin
_MAX_SCENE_SCAN_S = 45 * 60  # longer videos skip the (CPU-bound) cut scan; audio is always used


@dataclass
class Signals:
    step: float = STEP
    db: np.ndarray = field(default_factory=lambda: np.zeros(0))  # loudness per bin (dBFS)
    cuts: list[float] = field(default_factory=list)
    duration: float = 0.0
    _csum: np.ndarray | None = None
    _loud: np.ndarray | None = None
    _ref: tuple[float, float] = (0.0, 1.0)  # median / spread of window loudness, for z-scores
    _peak_db: float = 0.0
    _cut_rate: float = 0.0

    def __post_init__(self) -> None:
        if len(self.db):
            self._csum = np.concatenate([[0.0], np.cumsum(self.db)])
            voiced = self.db[self.db > -55]  # ignore digital silence when setting the baseline
            base = voiced if len(voiced) > 10 else self.db
            med = float(np.median(base))
            spread = float(np.percentile(base, 85) - np.percentile(base, 15)) or 6.0
            self._ref = (med, max(3.0, spread))
            self._peak_db = float(np.percentile(base, 90))
            self._loud = np.concatenate([[0], np.cumsum(self.db >= self._peak_db)])
        if self.duration > 0:
            self._cut_rate = len(self.cuts) / self.duration

    @property
    def has_audio(self) -> bool:
        return self._csum is not None

    def _bins(self, st: float, en: float) -> tuple[int, int]:
        n = len(self.db)
        a = int(max(0, min(n, st / self.step)))
        b = int(max(a + 1, min(n, np.ceil(en / self.step))))
        return a, min(b, n)

    def energy(self, st: float, en: float) -> float:
        """0..1: how loud/animated this stretch is compared with the rest of the video."""
        if not self.has_audio:
            return 0.5
        a, b = self._bins(st, en)
        if b <= a:
            return 0.5
        mean = (self._csum[b] - self._csum[a]) / (b - a)
        z = (mean - self._ref[0]) / self._ref[1]
        peaks = (self._loud[b] - self._loud[a]) / (b - a)  # share of bins in the loudest 10%
        return float(np.clip(0.5 + 0.35 * np.tanh(z) + 0.6 * (peaks - 0.1), 0.0, 1.0))

    def visual(self, st: float, en: float) -> float:
        """0..1: picture pace (cuts per second) compared with the video's average."""
        if not self.cuts or en <= st:
            return 0.5
        n = sum(1 for c in self.cuts if st <= c < en)
        rel = (n / (en - st)) / max(self._cut_rate, 1e-3)
        return float(np.clip(0.5 + 0.3 * np.tanh(rel - 1.0), 0.0, 1.0))


def loudness(wav: Path, step: float = STEP) -> np.ndarray:
    from .transcribe import load_wav_16k

    pcm = load_wav_16k(wav)
    n = int(16000 * step)
    if len(pcm) < n:
        return np.zeros(0)
    frames = pcm[: len(pcm) // n * n].reshape(-1, n)
    rms = np.sqrt(np.mean(frames.astype(np.float64) ** 2, axis=1))
    return 20 * np.log10(np.maximum(rms, 1e-5))


def compute(src: Path, work: Path, duration: float, has_audio: bool = True) -> Signals:
    """Best effort: any failure just means that signal is neutral."""
    from . import media

    db = np.zeros(0)
    if has_audio:
        try:
            wav = media.extract_audio(src, work / "signals.wav")
            db = loudness(wav)
            wav.unlink(missing_ok=True)
        except Exception:  # noqa: BLE001
            log.warning("audio energy unavailable", exc_info=True)
    cuts: list[float] = []
    if 0 < duration <= _MAX_SCENE_SCAN_S:
        try:
            cuts = media.scene_cuts(src, 0.0, duration, threshold=0.35)
        except Exception:  # noqa: BLE001
            log.warning("scene-cut scan unavailable", exc_info=True)
    return Signals(db=db, cuts=cuts, duration=duration)
