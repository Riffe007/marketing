import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // The dev server's on-disk cache was serving an out-of-date stylesheet after
    // style changes (the Tailwind loader's inputs are not all tracked by it).
    turbopackFileSystemCacheForDev: false,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
