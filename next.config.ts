import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Chromium für den PDF-Export nicht bündeln, sondern zur Laufzeit laden.
  serverExternalPackages: ["@sparticuz/chromium", "puppeteer-core"],
  // Vercel verfolgt die gepackten Chromium-Binaries nicht automatisch: explizit mitnehmen.
  outputFileTracingIncludes: {
    "/api/export": ["./node_modules/@sparticuz/chromium/bin/**"],
    "/api/jobs/step": ["./node_modules/@sparticuz/chromium/bin/**"],
    "/api/probe/step": ["./node_modules/@sparticuz/chromium/bin/**"],
  },
};

export default nextConfig;
