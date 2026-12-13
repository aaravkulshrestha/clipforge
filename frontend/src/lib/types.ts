export type User = {
  id: string;
  email: string;
  name: string;
  is_admin: boolean;
  auto_delete_sources: boolean;
  has_password: boolean;
  created_at: string;
  onboarded: boolean;
  preferences: Preferences;
};

export type Theme = "system" | "dark" | "light";
export type Preferences = {
  theme: Theme;
  caption_preset: string;
  captions_enabled: boolean;
  caption_position: "top" | "middle" | "bottom" | null;
  caption_uppercase: boolean | null;
  words_per_line: number | null;
  highlight_color: string | null;
  framing: "face" | "center" | "blur" | "stream";
  aspect: "9:16" | "4:5" | "1:1";
  look: "none" | "warm" | "cool" | "vivid" | "mono" | "cinematic" | "vintage" | "faded";
  clip_length: "15-30" | "30-45" | "45-60" | "60-90";
  clip_count: number;
  /** a saved custom template new clips start from (overrides the caption/look/framing choices above) */
  template_id: string | null;
};

export type TemplateGrade = { look: Preferences["look"]; brightness: number; contrast: number; saturation: number };
/** A user's saved clip look (backend app/templates.py). Optional parts (null) are left alone when applied. */
export type Template = {
  id: string;
  name: string;
  caption_style: CaptionStyle;
  captions_enabled: boolean;
  grade: TemplateGrade | null;
  aspect: Preferences["aspect"] | null;
  framing: Preferences["framing"] | null;
  premium: boolean;
  created_at: string | null;
};

export type Quota = {
  period: string;
  unlimited: boolean;
  minutes_limit: number;
  minutes_used: number;
  minutes_remaining: number | null;
  clips_limit: number;
  clips_used: number;
  clips_remaining: number | null;
};

export type Stats = {
  projects: number;
  videos_processed: number;
  clips_generated: number;
  minutes_processed: number;
  quota: Quota;
};

export type Job = {
  id: string;
  kind: "process" | "render" | "download";
  project_id: string | null;
  clip_id: string | null;
  status: "queued" | "running" | "done" | "failed";
  stage: string;
  progress: number;
  message: string;
  error: string | null;
  created_at: string;
  finished_at: string | null;
};

export type CaptionStyle = {
  preset: string;
  name?: string;
  font: string;
  font_size: number;
  bold: boolean;
  uppercase: boolean;
  text_color: string;
  highlight_color: string;
  outline_color: string;
  outline: number;
  shadow: number;
  background: boolean;
  bg_color: string;
  bg_opacity: number;
  position: "top" | "middle" | "bottom";
  y_offset: number;
  words_per_line: number;
  pop: boolean;
  box_active?: boolean;
  /** 0..10 soft halo in the outline colour */
  glow?: number;
  /** karaoke: words stay highlighted once spoken */
  fill_past?: boolean;
  /** outline colour of the active word ("" = off) */
  highlight_outline?: string | null;
  lowercase?: boolean;
  premium?: boolean;
  locked?: boolean;
};

/** Stream clips: facecam on top, gameplay below (backend app/pipeline/stream.py). Positions are fractions of the source. */
export type StreamLayout = {
  cam: [number, number, number, number] | null; // x, y, w, h
  split: number; // share of the height for the facecam (0.2..0.5)
  game_x: number; // centre of the gameplay crop
  game_fit: "crop" | "fit";
  auto: boolean; // re-detect the facecam on every render
};

export type Word = { w: string; s: number; e: number };

export type Look = "none" | "warm" | "cool" | "vivid" | "mono" | "cinematic" | "vintage" | "faded";
export type Effects = {
  look: Look;
  brightness: number; // -0.3..0.3
  contrast: number; // 0.6..1.6
  saturation: number; // 0..2
  speed: number; // 0.5..2
  fade_in: number; // s
  fade_out: number; // s
  keyframes: [number, number][]; // [t_rel_s, x01]
};

export type Clip = {
  id: string;
  project_id: string;
  idx: number;
  start_s: number;
  end_s: number;
  duration_s: number;
  title: string;
  hook: string;
  reason: string;
  caption: string;
  score: number;
  score_breakdown: Record<string, number>;
  crop_mode: "face" | "center" | "blur" | "stream";
  crop_x: number | null;
  stream_layout: StreamLayout;
  crop_path: [number, number][] | null;
  effects: Effects;
  aspect: "9:16" | "1:1" | "4:5";
  volume: number;
  captions_enabled: boolean;
  caption_style: CaptionStyle;
  words_overridden: boolean;
  status: "pending" | "rendering" | "ready" | "failed";
  error: string | null;
  has_captioned: boolean;
  has_clean: boolean;
  output_width: number;
  output_height: number;
  rendered_at: string | null;
  version: number;
};

export type ClipDetail = Clip & {
  words: Word[];
  context_words: Word[];
  project_title: string;
  project_duration_s: number;
  source_width: number;
  source_height: number;
  has_source: boolean;
  is_demo: boolean;
  latest_job: Job | null;
};

export type Project = {
  id: string;
  title: string;
  source_type: string;
  youtube_url: string | null;
  thumbnail_url: string | null;
  has_thumb: boolean;
  source_filename: string | null;
  has_source: boolean;
  has_captions_file: boolean;
  duration_s: number;
  width: number;
  height: number;
  fps: number;
  language: string;
  clip_min_s: number;
  clip_max_s: number;
  max_clips: number;
  content_type: "talk" | "stream";
  status: "draft" | "queued" | "processing" | "ready" | "failed";
  error: string | null;
  rights_confirmed_at: string | null;
  transcript_provider: string | null;
  highlight_provider: string | null;
  is_demo: boolean;
  source_deleted_at: string | null;
  clip_count: number;
  created_at: string;
  updated_at: string;
  clips?: Clip[];
  latest_job?: Job | null;
};

export type Segment = { start: number; end: number; text: string; speaker?: number; words: Word[] };

export type Capabilities = {
  ffmpeg: boolean;
  transcriber: string;
  transcription_demo: boolean;
  highlights: string;
  google_auth: boolean;
  jobs: string;
  storage: string;
  dev_unlimited: boolean;
};

export type YTMeta = {
  video_id: string;
  url: string;
  title: string | null;
  author: string | null;
  thumbnail_url: string;
  duration_s: number | null;
  note?: string;
};

export type DownloaderStatus = {
  enabled: boolean;
  yt_dlp: string | null;
  js_runtime: string | null;
  ffmpeg: boolean;
  ready: boolean;
  problems: string[];
};

export type DownloadItem = {
  id: string;
  url: string;
  quality: "best" | "1080" | "720" | "480";
  title: string | null;
  duration: number | null;
  thumbnail: string | null;
  video_id: string | null;
  status: "queued" | "running" | "done" | "failed";
  stage: string;
  progress: number;
  message: string;
  error: string | null;
  filename: string | null;
  bytes: number | null;
  has_file: boolean;
  created_at: string | null;
};
