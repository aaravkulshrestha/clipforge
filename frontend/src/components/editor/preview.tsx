"use client";

import { Pause, Play, Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { activeAt, captionCss, groupWords, hasDevanagari } from "@/lib/captions";
import { fmtTimePrecise } from "@/lib/api";
import { DEFAULT_EFFECTS, effectsCss, fadeOpacity } from "@/lib/effects";
import type { CaptionStyle, Effects, StreamLayout, Word } from "@/lib/types";

export const ASPECT = { "9:16": 9 / 16, "1:1": 1, "4:5": 4 / 5 } as const;

/**
 * Live preview: plays the *source* video inside [start, end], applies the crop with CSS and draws the
 * captions with the same grouping/timing rules as the burned-in ASS render.
 */
export function LivePreview({
  src, start, end, srcW, srcH, aspect, cropMode, cropX, cropPath, words, style, captionsOn, volume, onTime, seekRef,
  effects = DEFAULT_EFFECTS, onWordClick, activeWordIndex, streamLayout,
}: {
  src: string; start: number; end: number; srcW: number; srcH: number; aspect: keyof typeof ASPECT;
  cropMode: "face" | "center" | "blur" | "stream"; cropX: number | null; cropPath?: [number, number][] | null; words: Word[]; style: CaptionStyle; captionsOn: boolean;
  volume: number; onTime?: (t: number) => void; seekRef?: React.MutableRefObject<((t: number) => void) | null>;
  effects?: Effects;
  /** called with the index (into `words`) of a caption word the user clicked in the preview */
  onWordClick?: (index: number) => void;
  activeWordIndex?: number | null;
  /** stream mode: facecam panel on top, gameplay below */
  streamLayout?: StreamLayout | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const fg = useRef<HTMLVideoElement>(null);
  const bg = useRef<HTMLVideoElement>(null);
  const cam = useRef<HTMLVideoElement>(null); // stream mode: the facecam panel (a muted copy kept in sync)
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [t, setT] = useState(0); // relative to clip start
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // seek to start when trim changes
  useEffect(() => {
    const v = fg.current;
    if (v && ready && (v.currentTime < start - 0.05 || v.currentTime > end)) v.currentTime = start;
  }, [start, end, ready]);

  useEffect(() => {
    if (fg.current) fg.current.volume = Math.min(1, volume);
  }, [volume]);
  useEffect(() => {
    if (fg.current) fg.current.playbackRate = effects.speed;
    if (bg.current) bg.current.playbackRate = effects.speed;
    if (cam.current) cam.current.playbackRate = effects.speed;
  }, [effects.speed]);
  const [fade, setFade] = useState(1);
  const effRef = useRef(effects);
  effRef.current = effects;

  // rAF loop for smooth word highlight + loop at out-point
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const v = fg.current;
      if (v) {
        if (v.currentTime >= end - 0.02 && !v.paused) v.currentTime = start;
        const rel = v.currentTime - start;
        setT(rel);
        onTime?.(v.currentTime);
        for (const b of [bg.current, cam.current]) {
          if (!b) continue;
          if (Math.abs(b.currentTime - v.currentTime) > 0.25) b.currentTime = v.currentTime;
          if (b.paused !== v.paused) (v.paused ? b.pause() : b.play().catch(() => {}));
        }
        const g = geoRef.current;
        if (g && g.pan && pathRef.current) {
          const c = pathAt(pathRef.current, v.currentTime) * g.vw;
          v.style.left = `${Math.max(g.w - g.vw, Math.min(0, g.w / 2 - c))}px`;
        }
        const e = effRef.current;
        if (e.fade_in > 0 || e.fade_out > 0) {
          const outDur = (end - start) / e.speed;
          setFade(fadeOpacity(e, rel / e.speed, outDur));
        } else setFade(1);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [start, end, onTime]);

  const seek = useCallback((abs: number) => {
    const v = fg.current;
    if (!v) return;
    v.currentTime = Math.max(start, Math.min(end - 0.05, abs));
  }, [start, end]);
  useEffect(() => {
    if (seekRef) seekRef.current = seek;
  }, [seek, seekRef]);

  const toggle = () => {
    const v = fg.current;
    if (!v) return;
    if (v.paused) {
      if (v.currentTime < start || v.currentTime >= end - 0.05) v.currentTime = start;
      v.play().catch(() => {});
      bg.current?.play().catch(() => {});
      cam.current?.play().catch(() => {});
    } else {
      v.pause();
      bg.current?.pause();
      cam.current?.pause();
    }
  };

  // follow the AI framing from the last render (face track, or smart crop's per-shot positions) in auto mode
  const pathRef = useRef<[number, number][] | null>(null);
  const stream = cropMode === "stream" && streamLayout?.cam ? streamLayout : null;
  pathRef.current = cropMode === "stream" ? null
    : cropMode !== "blur" && effects.keyframes.length
      ? effects.keyframes.map(([t, x]) => [start + t, x] as [number, number])
      : cropMode !== "blur" && cropX === null && cropPath?.length
        ? cropPath
        : null;
  const geoRef = useRef<{ pan: boolean; w: number; vw: number } | null>(null);

  // stream mode: the top panel's height, and the facecam video's size/offset so the cam box fills the panel
  const topH = stream ? Math.round(size.h * stream.split) : 0;
  const camGeo = useMemo(() => {
    if (!stream?.cam || !size.w || !topH || !srcW || !srcH) return null;
    const [x, y, cw, ch] = stream.cam;
    const s = Math.max(size.w / (cw * srcW), topH / (ch * srcH));
    return { width: srcW * s, height: srcH * s, left: -x * srcW * s - (cw * srcW * s - size.w) / 2, top: -y * srcH * s - (ch * srcH * s - topH) / 2 };
  }, [stream, size.w, topH, srcW, srcH]);

  // crop geometry (of the gameplay panel in stream mode)
  const geo = useMemo(() => {
    const w = size.w;
    const h = size.h - topH;
    if (!w || h <= 0 || !srcW || !srcH) return null;
    const S = srcW / srcH;
    const a = w / h;
    if (cropMode === "blur" || (cropMode === "stream" && (!stream || stream.game_fit === "fit"))) return { blur: true } as const;
    if (S > a) {
      const vw = h * S;
      const c = (stream ? stream.game_x : effects.keyframes.length ? effects.keyframes[0][1] : (cropX ?? 0.5)) * vw;
      const left = Math.max(w - vw, Math.min(0, w / 2 - c));
      return { blur: false, pan: { w, vw }, style: { height: h, width: vw, left, top: 0 } } as const;
    }
    const vh = w / S;
    return { blur: false, pan: null, style: { width: w, height: vh, left: 0, top: (h - vh) / 2 } } as const;
  }, [size, topH, stream, srcW, srcH, cropMode, cropX, effects.keyframes]);
  geoRef.current = geo && !geo.blur && geo.pan ? { pan: true, ...geo.pan } : null;

  const groups = useMemo(() => groupWords(words, Math.max(1, style.words_per_line)), [words, style.words_per_line]);
  const act = activeAt(groups, t);
  const deva = useMemo(() => hasDevanagari(words), [words]);
  const css = captionCss(style, size.h || 1, deva);

  return (
    <div>
      <div ref={box} className="relative mx-auto w-full overflow-hidden rounded-xl bg-black" style={{ aspectRatio: String(ASPECT[aspect]), maxHeight: "68dvh", maxWidth: `calc(68dvh * ${ASPECT[aspect]})` }}>
        {stream && (
          <div className="absolute inset-x-0 top-0 overflow-hidden" style={{ height: topH }}>
            {camGeo && (
              <video ref={cam} src={src} muted playsInline preload="auto" onClick={toggle} aria-hidden
                onLoadedMetadata={(e) => { e.currentTarget.currentTime = fg.current?.currentTime ?? start; }}
                className="absolute max-w-none" style={{ ...camGeo, filter: effectsCss(effects) || undefined, opacity: fade }} />
            )}
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 overflow-hidden" style={{ top: topH }}>
        {geo?.blur && (
          <video ref={bg} src={src} muted playsInline preload="auto" className="absolute inset-0 size-full scale-110 object-cover opacity-80 blur-xl brightness-90" aria-hidden />
        )}
        <video
          ref={fg}
          src={src}
          playsInline
          preload="auto"
          muted={muted}
          onLoadedMetadata={(e) => { e.currentTarget.currentTime = start; setReady(true); }}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onError={() => setError(true)}
          onClick={toggle}
          className={geo?.blur ? "absolute inset-0 size-full object-contain" : "absolute max-w-none"}
          style={{ ...(geo && !geo.blur ? geo.style : {}), filter: effectsCss(effects) || undefined, opacity: fade }}
        />
        </div>
        {cropMode === "stream" && !stream && (
          <span className="pointer-events-none absolute left-2 top-2 z-[6] rounded-md bg-black/70 px-2 py-1 text-[11px] text-white">No facecam yet: showing the full frame</span>
        )}
        {fade < 1 && <div className="pointer-events-none absolute inset-0 bg-black" style={{ opacity: 1 - fade }} />}
        {captionsOn && act && (
          <div style={{ ...css.wrapper, zIndex: 5 }} className="pointer-events-none">
            <span style={css.line}>
              {groups[act.g].map((w, i) => {
                const flat = flatIndex(groups, act.g, i);
                return (
                  <span
                    key={i}
                    onClick={(ev) => {
                      if (!onWordClick) return;
                      ev.stopPropagation();
                      fg.current?.pause();
                      onWordClick(flat);
                    }}
                    title={onWordClick ? "Click to edit this word" : undefined}
                    style={{
                      display: "inline-block", marginRight: i < groups[act.g].length - 1 ? "0.28em" : 0, ...(i === act.w ? css.active() : i < act.w ? css.past() : {}),
                      cursor: onWordClick ? "text" : undefined, pointerEvents: onWordClick ? "auto" : undefined,
                      outline: activeWordIndex === flat ? "2px dashed rgba(255,255,255,.8)" : undefined, outlineOffset: 2, borderRadius: 4,
                    }}
                  >
                    {w.w}
                  </span>
                );
              })}
            </span>
          </div>
        )}
        {!playing && ready && (
          <>
            <button onClick={toggle} className="absolute inset-0" aria-label="Play or pause" tabIndex={-1} />
            <button onClick={toggle} className="absolute left-1/2 top-1/2 z-10 grid size-14 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-black shadow-lg transition-transform hover:scale-105" aria-label="Play preview">
              <Play className="ml-0.5 size-6 fill-current" />
            </button>
          </>
        )}
        {error && <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-muted">The source video can&apos;t be played in this browser. The rendered clip will still work.</div>}
      </div>
      <div className="mx-auto mt-3 flex max-w-md items-center gap-3">
        <button onClick={toggle} className="grid size-9 shrink-0 place-items-center rounded-lg bg-surface-2 hover:bg-surface-3" aria-label={playing ? "Pause" : "Play"}>
          {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
        </button>
        <input type="range" min={0} max={Math.max(0.1, end - start)} step={0.05} value={Math.max(0, Math.min(t, end - start))} onChange={(e) => seek(start + +e.target.value)} className="flex-1" aria-label="Seek" />
        <span className="tabular w-[92px] shrink-0 text-right font-mono text-[11px] text-muted">{fmtTimePrecise(Math.max(0, t))} / {fmtTimePrecise(end - start)}</span>
        <button onClick={() => setMuted(!muted)} className="text-muted hover:text-fg" aria-label={muted ? "Unmute" : "Mute"}>{muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}</button>
      </div>
    </div>
  );
}

function pathAt(path: [number, number][], t: number): number {
  if (t <= path[0][0]) return path[0][1];
  for (let i = 0; i < path.length - 1; i++) {
    const [t0, c0] = path[i];
    const [t1, c1] = path[i + 1];
    if (t >= t0 && t <= t1) return c0 + ((c1 - c0) * (t - t0)) / Math.max(1e-3, t1 - t0);
  }
  return path[path.length - 1][1];
}

function flatIndex(groups: Word[][], g: number, i: number): number {
  let n = 0;
  for (let k = 0; k < g; k++) n += groups[k].length;
  return n + i;
}
