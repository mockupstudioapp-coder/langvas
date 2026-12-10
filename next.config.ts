import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Chromium für den PDF-Export nicht bündeln, sondern zur Laufzeit laden.
  serverExternalPackages: ["@sparticuz/chromium", "puppeteer-core"],
};

export default nextConfig;
