import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Chromium für den PDF-Export nicht bündeln, sondern zur Laufzeit laden.
  serverExternalPackages: ["@sparticuz/chromium", "puppeteer-core"],
  // Vercel verfolgt die gepackten Chromium-Binaries nicht automatisch: explizit mitnehmen.
  outputFileTracingIncludes: {
    "/api/mcp": ["./public/fonts/*.woff2"],
    "/api/export": ["./node_modules/@sparticuz/chromium/bin/**"],
    "/api/jobs/step": ["./node_modules/@sparticuz/chromium/bin/**"],
    // Grundvorlagen der Design Systems liest der Probe-Schritt direkt aus public/kits
    "/api/probe/step": ["./node_modules/@sparticuz/chromium/bin/**", "./public/kits/**/*"],
    // Design System einlesen: Schritt „measure“ öffnet die Website im Chromium
    "/api/ds/**": ["./node_modules/@sparticuz/chromium/bin/**"],
  },
};

export default nextConfig;
