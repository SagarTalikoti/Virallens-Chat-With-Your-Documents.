import fs from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

const rootEnvPath = path.resolve(import.meta.dirname, "../../.env");
if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && fs.existsSync(rootEnvPath)) {
  process.loadEnvFile?.(rootEnvPath);
}

const nextConfig: NextConfig = {
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ["@virallens/shared"],
  async headers() {
    return await Promise.resolve([
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "X-DNS-Prefetch-Control", value: "off" },
        ],
      },
    ]);
  },
  webpack: (config) => {
    // Prevent Node-only optional canvas import inside pdfjs-dist during Next.js browser bundling
    config.resolve.alias = {
      ...(config.resolve.alias ?? {}),
      canvas: false,
    };
    return config;
  },
};

export default nextConfig;
