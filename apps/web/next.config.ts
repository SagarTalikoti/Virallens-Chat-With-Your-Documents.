import fs from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

const rootEnvPath = path.resolve(import.meta.dirname, "../../.env");
if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && fs.existsSync(rootEnvPath)) {
  process.loadEnvFile?.(rootEnvPath);
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ["@virallens/shared"],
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
