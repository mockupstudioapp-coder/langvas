import type { Browser } from "puppeteer-core";

let executable: Promise<string> | undefined;

/** Lokal: CHROME_PATH (oder Standardpfade). Auf Vercel: @sparticuz/chromium. */
export async function launchBrowser(): Promise<Browser> {
  const puppeteer = await import("puppeteer-core");
  const local = process.env.CHROME_PATH ?? defaultChromePath();
  if (local && !process.env.VERCEL) {
    return puppeteer.launch({ executablePath: local, headless: true, args: ["--no-sandbox", "--font-render-hinting=none"] });
  }
  const chromium = (await import("@sparticuz/chromium")).default;
  // Parallele Anfragen in derselben Instanz dürfen Chromium nicht gleichzeitig entpacken (ETXTBSY).
  executable ??= chromium.executablePath().catch((e) => {
    executable = undefined;
    throw e;
  });
  return puppeteer.launch({
    executablePath: await executable,
    args: [...chromium.args, "--font-render-hinting=none"],
    headless: true,
  });
}

function defaultChromePath(): string | undefined {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require("node:fs") as typeof import("node:fs");
  const candidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  return candidates.find((p) => fs.existsSync(p));
}
