"use client";

import clsx from "clsx";
import { useEffect, useState } from "react";

/** Illustrative vertical clip card for the landing page (no real footage). */
export function PhonePreview({
  words, highlight, title, score, scene, captionStyle = "bold", className,
}: {
  words: string[];
  highlight: string;
  title: string;
  score: number;
  scene: "studio" | "podcast" | "desk";
  captionStyle?: "bold" | "podcast" | "minimal";
  className?: string;
}) {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((x) => (x + 1) % words.length), 520);
    return () => clearInterval(t);
  }, [words.length]);

  return (
    <div className={clsx("relative aspect-[9/16] w-full overflow-hidden rounded-[22px] border border-line-strong bg-[#0a0a0c] shadow-2xl shadow-black/50", className)}>
      <Scene kind={scene} />
      <div className="absolute inset-x-0 top-0 flex items-center justify-between p-3">
        <span className="tabular rounded-md bg-black/55 px-1.5 py-0.5 text-[10px] font-semibold text-white/90 backdrop-blur">{score}/100</span>
        <span className="rounded-md bg-black/55 px-1.5 py-0.5 text-[10px] text-white/70 backdrop-blur">0:{String(28 + score % 20).padStart(2, "0")}</span>
      </div>
      <div className={clsx("absolute inset-x-3 text-center", captionStyle === "bold" ? "top-[46%]" : "bottom-[20%]")}>
        <p
          className={clsx(
            "inline leading-tight",
            captionStyle === "bold" && "text-[19px] font-black uppercase tracking-tight text-white [text-shadow:0_2px_0_#000,0_-2px_0_#000,2px_0_0_#000,-2px_0_0_#000]",
            captionStyle === "podcast" && "rounded-md bg-[#111114]/80 px-2 py-1 text-[14px] font-bold text-zinc-100 [box-decoration-break:clone]",
            captionStyle === "minimal" && "text-[14px] font-medium text-white [text-shadow:0_1px_3px_#000]",
          )}
        >
          {words.map((w, j) => (
            <span key={j} className="transition-colors duration-150" style={j === i ? { color: highlight } : undefined}>
              {w}{" "}
            </span>
          ))}
        </p>
      </div>
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent p-3 pt-10">
        <p className="line-clamp-2 text-[11px] font-medium text-white/90">{title}</p>
      </div>
    </div>
  );
}

function Scene({ kind }: { kind: "studio" | "podcast" | "desk" }) {
  const bg = { studio: ["#1d1730", "#0e0c16"], podcast: ["#14202a", "#0b1014"], desk: ["#2a1d17", "#120d0a"] }[kind];
  return (
    <svg viewBox="0 0 90 160" className="absolute inset-0 size-full" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <defs>
        <linearGradient id={`g-${kind}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={bg[0]} />
          <stop offset="1" stopColor={bg[1]} />
        </linearGradient>
      </defs>
      <rect width="90" height="160" fill={`url(#g-${kind})`} />
      {kind === "podcast" && <rect x="56" y="70" width="5" height="34" rx="2" fill="#2b3a44" />}
      {kind === "desk" && <rect x="0" y="118" width="90" height="42" fill="#1b130f" />}
      {kind === "studio" && <circle cx="72" cy="30" r="16" fill="#7c5cff" opacity=".12" />}
      {/* person silhouette */}
      <ellipse cx="45" cy="62" rx="13" ry="15" fill="#3a3340" />
      <path d="M17 132c2-24 14-38 28-38s26 14 28 38z" fill="#2f2a36" />
      {kind === "podcast" && <rect x="50" y="84" width="10" height="14" rx="4" fill="#4a5a66" />}
    </svg>
  );
}
