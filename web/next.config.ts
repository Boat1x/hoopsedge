import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  distDir: process.env.HOOPSEDGE_ANALYSIS_FIXTURE === "1" && !process.env.VERCEL ? ".next-analysis" : ".next",
  devIndicators: process.env.HOOPSEDGE_ANALYSIS_FIXTURE === "1" || process.env.HOOPSEDGE_UI_FIXTURE === "1" ? false : undefined,
  // demo fixtures are read from disk by server code in demo mode only
  outputFileTracingIncludes: { "/**": ["./fixtures/**/*"], "/ufc": ["./lib/ufc/shell.html"], "/api/ufc/analysis": ["./public/ufc-assets/fighter-model.json"], "/api/ufc/pick-review": ["./public/ufc-assets/fighter-model.json"] },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
