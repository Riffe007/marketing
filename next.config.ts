import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // The dev server's on-disk cache was serving an out-of-date stylesheet after
    // style changes (the Tailwind loader's inputs are not all tracked by it).
    turbopackFileSystemCacheForDev: false,
  },
  // Security headers for the hub itself. Published pages under /s/ are left
  // out: their route sets its own sandboxing Content-Security-Policy.
  // Only frame-ancestors, base-uri and object-src are restricted: a script
  // policy would break Next's inline scripts, and form-action would block
  // forms that redirect to an outside sign-in page (integration connections).
  // HSTS is added by Vercel.
  async headers() {
    return [
      {
        source: "/:path((?!s/).*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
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
