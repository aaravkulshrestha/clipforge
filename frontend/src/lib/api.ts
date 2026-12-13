export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function messageFrom(body: unknown, status: number): string {
  if (body && typeof body === "object" && "detail" in body) {
    const d = (body as { detail: unknown }).detail;
    if (typeof d === "string") return d;
    if (Array.isArray(d) && d.length) {
      const first = d[0] as { msg?: string; loc?: string[] };
      const field = first.loc?.[first.loc.length - 1];
      return `${field ? `${field}: ` : ""}${first.msg ?? "Invalid input"}`.replace("Value error, ", "");
    }
  }
  if (status === 413) return "That file is too large.";
  if (status >= 500) return "The server hit an error. Please try again.";
  return `Request failed (${status})`;
}

export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, headers, ...rest } = init;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      credentials: "include",
      cache: "no-store",
      ...rest,
      headers: json !== undefined ? { "Content-Type": "application/json", ...headers } : headers,
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    });
  } catch {
    throw new ApiError(0, "Can't reach the Clip Farm server. Is the backend running?");
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) throw new ApiError(res.status, messageFrom(body, res.status));
  return body as T;
}

/** multipart upload with progress (fetch has no upload progress) */
function uploadBase(): string {
  const v = process.env.NEXT_PUBLIC_UPLOAD_BASE ?? "auto";
  if (v === "auto") return typeof window === "undefined" ? "" : `${window.location.protocol}//${window.location.hostname}:8000`;
  return v.replace(/\/$/, "");
}

export function upload<T = unknown>(path: string, form: FormData, onProgress?: (f: number) => void, method = "POST"): {
  promise: Promise<T>;
  abort: () => void;
} {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<T>((resolve, reject) => {
    xhr.open(method, `${uploadBase()}/api${path}`);
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        body = xhr.responseText;
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body as T);
      else reject(new ApiError(xhr.status, messageFrom(body, xhr.status)));
    };
    xhr.onerror = () => reject(new ApiError(0, "Upload failed. Check your connection and try again."));
    xhr.onabort = () => reject(new ApiError(0, "Upload cancelled."));
    xhr.send(form);
  });
  return { promise, abort: () => xhr.abort() };
}

export const fmtTime = (s: number) => {
  if (!isFinite(s)) return "0:00";
  const sign = s < 0 ? "-" : "";
  s = Math.abs(s);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  return h ? `${sign}${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${sign}${m}:${String(sec).padStart(2, "0")}`;
};

export const fmtTimePrecise = (s: number) => `${fmtTime(s)}.${Math.floor((Math.abs(s) % 1) * 10)}`;

export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
