import type { NextConfig } from "next";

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
