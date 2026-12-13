import type { NextConfig } from "next";

const API = process.env.API_INTERNAL_URL || "http://localhost:8000";

const nextConfig: NextConfig = {
  // Docker builds set NEXT_OUTPUT=standalone for a slim runtime image; `npm start` uses the normal build.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  images: { unoptimized: true },
  env: { NEXT_PUBLIC_UPLOAD_BASE: process.env.NEXT_PUBLIC_UPLOAD_BASE ?? "auto" },
  async rewrites() {
    // Same-origin API: the httpOnly session cookie works without CORS and on any domain.
    return [{ source: "/api/:path*", destination: `${API}/api/:path*` }];
  },
};

export default nextConfig;
