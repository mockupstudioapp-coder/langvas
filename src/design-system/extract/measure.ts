import sharp from "sharp";
import { launchBrowser } from "@/design-space/export/browser";
import type { Store } from "@/storage/store";
import { COLLECT_JS, DISMISS_JS, TEXT_JS } from "./collect";
import type { DsImage, DsLogo, RawPage, SiteCrop, SiteMeasure, Spot } from "./types";

/**
 * Schritt „measure“: Website im Headless Chrome öffnen (1440 × 900), Cookie-Banner
 * wegklicken, messen (collect.ts), Bildschirmfoto, bis zu zwei „Über uns“-Seiten lesen,
 * große Bilder und Logo-Kandidaten herunterladen und als Assets speichern.
 */

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 LangvasBrandReader/1.0";

export function normalizeUrl(input: string): string {
  const t = input.trim();
  const withScheme = /^https?:\/\//i.test(t) ? t : `https://${t}`;
  const u = new URL(withScheme);
  if (!/^https?:$/.test(u.protocol)) throw new Error("Nur http- und https-Links");
  if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.)/.test(u.hostname) && !process.env.LANGVAS_ALLOW_LOCAL) throw new Error("Interne Adressen gehen nicht");
  return u.href;
}

export async function measureSite(input: string, store: Store, runId: string): Promise<SiteMeasure> {
  const url = normalizeUrl(input);
  const started = Date.now();
  const notes: string[] = [];
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setUserAgent(UA);
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    const open = async (target: string) => {
      try {
        const res = await page.goto(target, { waitUntil: "networkidle2", timeout: 25_000 });
        if (res && res.status() >= 400) throw new Error(res.status() === 403 || res.status() === 429 ? `Die Website blockt automatische Besucher (Status ${res.status()})` : `Die Website antwortet mit Fehler ${res.status()}`);
        return true;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/timeout/i.test(msg)) {
          notes.push("Seite hat nicht ganz fertig geladen, gemessen wurde der Stand nach 25 s.");
          return true;
        }
        if (/^Die Website/.test(msg)) throw e;
        return false;
      }
    };
    if (!(await open(url))) {
      // https zuerst; manche Seiten können nur http
      const http = url.replace(/^https:/, "http:");
      if (http !== url && (await open(http))) notes.push("Nur über http erreichbar.");
      else throw new Error("Die Website ist nicht erreichbar. Stimmt die Adresse?");
    }
    // Banner kommen oft verzögert: klicken, kurz warten, nochmal; danach übrig gebliebene Overlays ausblenden.
    const first = await page.evaluate(`(${DISMISS_JS})(false)`).catch(() => null);
    await new Promise((r) => setTimeout(r, first ? 700 : 1200));
    const second = await page.evaluate(`(${DISMISS_JS})(true)`).catch(() => null) as { how: string | null; hidden: number } | null;
    if (second?.hidden) {
      notes.push(`${second.hidden} Overlay${second.hidden > 1 ? "s" : ""} (z. B. Cookie-Hinweis) ausgeblendet, damit sie nicht als Markenfläche zählen.`);
      await new Promise((r) => setTimeout(r, 300));
    }
    // Schriften fertig laden lassen, sonst steht ein Alias noch auf „loading“ statt „error“.
    await page.evaluate(`Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 3000))])`).catch(() => null);
    const raw = (await page.evaluate(`(${COLLECT_JS})(${JSON.stringify({ maxScreens: 8 })})`)) as RawPage;
    if (raw.mainText.trim().length < 60 && raw.heads.length === 0) throw new Error("Auf der Seite war kaum etwas zu lesen. Vielleicht blockt sie automatische Besucher.");
    const shot = await page.screenshot({ type: "jpeg", quality: 72 });
    const screenshotId = `${runId}-shot.jpg`;
    await store.putAsset(screenshotId, "image/jpeg", Buffer.from(shot));

    const crops = await cropSpots(page, raw, store, runId).catch(() => [] as SiteCrop[]);

    const aboutPages: SiteMeasure["aboutPages"] = [];
    // Zeitbudget: der Schritt darf auf Vercel höchstens 120 s laufen.
    const late = () => Date.now() - started > 70_000;
    for (const a of raw.about.slice(0, late() ? 0 : 2)) {
      if (late()) {
        notes.push("Weitere Unterseiten aus Zeitgründen übersprungen.");
        break;
      }
      try {
        await page.goto(a.href, { waitUntil: "domcontentloaded", timeout: 12_000 });
        await new Promise((r) => setTimeout(r, 800));
        const t = (await page.evaluate(`(${TEXT_JS})()`)) as { url: string; title: string; text: string };
        if (t.text.trim().length > 200) aboutPages.push(t);
      } catch {
        notes.push(`„${a.text || a.href}“ ließ sich nicht öffnen.`);
      }
    }

    const [images, logos] = await Promise.all([storeImages(raw.images.slice(0, late() ? 5 : 10), store, runId, raw.url), storeLogos(raw.logos, store, runId)]);
    const { logos: _l, images: _i, mainText, ...rest } = raw;
    void _l;
    void _i;
    return {
      url,
      finalUrl: raw.url,
      title: raw.title,
      lang: raw.lang,
      screenshot: `/api/assets/${screenshotId}`,
      raw: rest,
      mainText,
      aboutPages,
      images,
      logos,
      ms: Date.now() - started,
      notes,
      crops,
    };
  } finally {
    await browser.close().catch(() => {});
  }
}

async function fetchBytes(src: string, referer: string): Promise<Buffer | null> {
  try {
    if (src.startsWith("data:")) return Buffer.from(src.slice(src.indexOf(",") + 1), src.includes(";base64,") ? "base64" : "utf8");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(src, { headers: { "user-agent": UA, referer }, signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 12_000_000 ? null : buf;
  } catch {
    return null;
  }
}

async function storeImages(list: RawPage["images"], store: Store, runId: string, referer: string): Promise<DsImage[]> {
  const out: DsImage[] = [];
  await Promise.all(
    list.map(async (img, i) => {
      const bytes = await fetchBytes(img.src, referer);
      if (!bytes) return;
      try {
        const { data, info } = await sharp(bytes, { animated: false }).rotate().resize(900, 900, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 80 }).toBuffer({ resolveWithObject: true });
        if (info.width < 200 || info.height < 120) return;
        const id = `${runId}-img${i}.jpg`;
        await store.putAsset(id, "image/jpeg", data);
        out.push({ id, src: `/api/assets/${id}`, origin: img.src, from: "website", width: info.width, height: info.height, alt: img.alt });
      } catch {
        /* kein lesbares Bild */
      }
    }),
  );
  // Reihenfolge wie auf der Seite (größte zuerst)
  return out.sort((a, b) => list.findIndex((x) => x.src === a.origin) - list.findIndex((x) => x.src === b.origin));
}

async function storeLogos(list: RawPage["logos"], store: Store, runId: string): Promise<DsLogo[]> {
  const out: DsLogo[] = [];
  for (const [i, l] of list.slice(0, 4).entries()) {
    try {
      const bytes = l.kind === "svg" ? Buffer.from(l.svg ?? "", "utf8") : await fetchBytes(l.src ?? "", "");
      if (!bytes || !bytes.length) continue;
      const isSvg = l.kind === "svg" || /<svg[\s>]/i.test(bytes.subarray(0, 400).toString("utf8"));
      // Als PNG mit Transparenz speichern (für Vorschau und Modell). SVG zusätzlich im Original.
      const png = await sharp(bytes, { density: 300 }).resize(800, 400, { fit: "inside", withoutEnlargement: !isSvg }).png().toBuffer({ resolveWithObject: true });
      const id = `${runId}-logo${i}.png`;
      await store.putAsset(id, "image/png", png.data);
      if (isSvg) await store.putAsset(`${runId}-logo${i}.svg`, "image/svg+xml", bytes);
      out.push({
        id,
        src: `/api/assets/${id}`,
        origin: l.kind === "svg" ? "Inline-SVG im Seitenkopf" : (l.src ?? ""),
        from: "website",
        width: png.info.width,
        height: png.info.height,
        alt: l.alt,
        kind: isSvg ? "svg" : "img",
        onColor: l.bg.kind === "color" ? l.bg.hex.toUpperCase() : null,
        score: l.score,
      });
    } catch {
      /* Logo nicht lesbar */
    }
  }
  return out;
}

/**
 * Kleine Ausschnitte rund um die Fundstellen der wichtigsten Farben und Buttons,
 * mit blauem Rahmen um die Stelle. Die Entscheidungskarten zeigen sie, damit man sieht, worum es geht.
 */
async function cropSpots(page: import("puppeteer-core").Page, raw: RawPage, store: Store, runId: string): Promise<SiteCrop[]> {
  const spots = raw.spots ?? [];
  if (!spots.length) return [];
  const weight = (h: string) => (raw.samples.surface[h] ?? 0) * 30 + (raw.textColor[h] ?? 0);
  const hexes = [...new Set(spots.map((p) => p.hex))].sort((a, b) => weight(b) - weight(a)).slice(0, 8);
  const pick: Spot[] = [];
  for (const h of hexes) {
    const sp = spots.find((p) => p.hex === h && p.kind === "bg") ?? spots.find((p) => p.hex === h && p.kind === "text");
    if (sp) pick.push(sp);
  }
  for (const b of spots.filter((p) => p.kind === "button").slice(0, 3)) pick.push(b);
  const docW = raw.viewport.w;
  const docH = Math.max(raw.viewport.h, raw.measuredHeight);
  // Ein einziges Bild der ganzen gemessenen Seite, dann lokal zuschneiden (viel schneller als ein Foto pro Stelle)
  let full: Buffer;
  try {
    full = Buffer.from(await page.screenshot({ type: "png", clip: { x: 0, y: 0, width: docW, height: docH }, captureBeyondViewport: true }));
  } catch {
    return [];
  }
  const meta = await sharp(full).metadata();
  const fx = (meta.width ?? docW) / docW, fy = (meta.height ?? docH) / docH;
  const out: SiteCrop[] = [];
  for (const [i, sp] of pick.entries()) {
    const w = Math.min(docW, Math.max(560, sp.w + 64));
    const h = Math.min(640, Math.max(300, sp.h + 64));
    const x = Math.max(0, Math.min(docW - w, Math.round(sp.x + sp.w / 2 - w / 2)));
    const y = Math.max(0, Math.min(docH - h, Math.round(sp.y + Math.min(sp.h, h - 64) / 2 - h / 2)));
    try {
      const shot = await sharp(full).extract({ left: Math.round(x * fx), top: Math.round(y * fy), width: Math.round(w * fx), height: Math.round(h * fy) }).resize(w, h, { fit: "fill" }).png().toBuffer();
      const bx = Math.max(2, sp.x - x - 4), by = Math.max(2, sp.y - y - 4);
      const bw = Math.min(w - bx - 2, sp.w + 8), bh = Math.min(h - by - 2, sp.h + 8);
      const frame = Buffer.from(`<svg width="${w}" height="${h}"><rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="6" fill="none" stroke="#3b5bfd" stroke-width="4"/></svg>`);
      const scale = Math.min(1, 640 / w);
      // sharp skaliert vor dem Zusammensetzen, darum in zwei Schritten
      const framed = await sharp(shot).composite([{ input: frame }]).png().toBuffer();
      const img = await sharp(framed).resize(Math.round(w * scale), Math.round(h * scale), { fit: "fill" }).jpeg({ quality: 74 }).toBuffer();
      const id = `${runId}-spot-${i}.jpg`;
      await store.putAsset(id, "image/jpeg", img);
      out.push({ src: `/api/assets/${id}`, kind: sp.kind, hex: sp.hex.toUpperCase(), w: Math.round(w * scale), h: Math.round(h * scale) });
    } catch {
      // ein Ausschnitt fehlt, die Karte zeigt dann nur das Farbfeld
    }
  }
  return out;
}
