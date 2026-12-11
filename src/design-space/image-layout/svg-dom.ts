import type { Browser } from "puppeteer-core";
import type { SvgText } from "./mapping";

/**
 * SVG-Weg (Nano Banana 3 svg-layering): Das Modell liefert ein SVG mit echten
 * <text>-Elementen. In Headless Chrome lesen wir Lage, Farbe und Gewicht jeder Zeile und
 * bauen den Hintergrund, indem wir die Texte entfernen. Kein Wegmalen nötig.
 */

export interface SvgInspection {
  width: number;
  height: number;
  texts: SvgText[];
  /** Dasselbe SVG ohne Texte (Hintergrund, Vektor). */
  stripped: string;
  /** Hintergrund ohne Texte als PNG (für Prüfung und Vorschau). */
  raster: Buffer;
  /** Das ganze SVG mit Texten als PNG (Ersatz, falls FAL keine Vorschau liefert). */
  full: Buffer;
}

/** Skripte und Event-Handler raus: Das SVG ist Modell-Output und wird nur gezeichnet. */
export function sanitizeSvg(svg: string): string {
  return svg
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*')/gi, "")
    .replace(/<\?xml[^>]*>/i, "")
    .replace(/<!DOCTYPE[^>]*>/i, "");
}

const FAL_HOST = /(^|\.)fal\.(media|run|ai)$/;

/**
 * Bilder im SVG, die auf FAL-Server zeigen, als data-URI einbetten. Ein SVG als <img>
 * lädt nie externe Dateien; ohne Einbetten fehlten sie im Hintergrund. Andere Hosts bleiben
 * draußen (und werden beim Zeichnen blockiert).
 */
export async function inlineSvgImages(svg: string, fetcher: (url: string) => Promise<{ bytes: Buffer; type: string }> = defaultFetch, max = 12): Promise<string> {
  const re = /(\s(?:xlink:)?href\s*=\s*)(["'])(https:\/\/[^"']+)\2/gi;
  const urls = [...new Set([...svg.matchAll(re)].map((m) => m[3]))]
    .filter((u) => {
      try {
        return FAL_HOST.test(new URL(u.replace(/&amp;/g, "&")).hostname);
      } catch {
        return false;
      }
    })
    .slice(0, max);
  if (!urls.length) return svg;
  const data = new Map<string, string>();
  await Promise.all(
    urls.map(async (u) => {
      try {
        const { bytes, type } = await fetcher(u.replace(/&amp;/g, "&"));
        data.set(u, `data:${type};base64,${bytes.toString("base64")}`);
      } catch {
        /* bleibt extern und fehlt dann im Bild */
      }
    }),
  );
  return svg.replace(re, (all, pre: string, q: string, url: string) => (data.has(url) ? `${pre}${q}${data.get(url)}${q}` : all));
}

async function defaultFetch(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const type = (res.headers.get("content-type") ?? "image/png").split(";")[0].trim();
  if (!type.startsWith("image/")) throw new Error(`Kein Bild: ${type}`);
  return { bytes: Buffer.from(await res.arrayBuffer()), type };
}

export async function inspectSvg(svgRaw: string, browser?: Browser): Promise<SvgInspection> {
  const own = !browser;
  const b = browser ?? (await (await import("@/design-space/export/browser")).launchBrowser());
  try {
    const page = await b.newPage();
    await page.setRequestInterception(true);
    page.on("request", (r) => (r.url().startsWith("data:") || r.url() === "about:blank" ? r.continue() : r.abort()));
    await page.setViewport({ width: 1024, height: 1600, deviceScaleFactor: 1 });
    const svg = sanitizeSvg(svgRaw);
    await page.setContent(`<!doctype html><html><body style="margin:0;background:#fff">${svg}</body></html>`, { waitUntil: "load" });
    const out = await page.evaluate((source: string) => {
      const root = document.querySelector("svg");
      if (!root) throw new Error("Kein SVG gefunden");
      // Ohne viewBox aus width/height ableiten, dann auf 1024 px Breite zeichnen
      if (!root.getAttribute("viewBox")) {
        const w = parseFloat(root.getAttribute("width") ?? "0"), h = parseFloat(root.getAttribute("height") ?? "0");
        if (w > 0 && h > 0) root.setAttribute("viewBox", `0 0 ${w} ${h}`);
      }
      root.setAttribute("width", "1024");
      root.removeAttribute("height");
      root.style.display = "block";
      const rr = root.getBoundingClientRect();
      const hex = (c: string) => {
        const m = c.match(/\d+(\.\d+)?/g);
        if (!m || m.length < 3) return "#FFFFFF";
        return "#" + m.slice(0, 3).map((v) => Math.round(Number(v)).toString(16).padStart(2, "0")).join("").toUpperCase();
      };
      const texts = Array.from(root.querySelectorAll("text"))
        .map((el) => {
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          return {
            text: (el.textContent ?? "").replace(/\s+/g, " ").trim(),
            box: { ymin: ((r.top - rr.top) / rr.height) * 1000, xmin: ((r.left - rr.left) / rr.width) * 1000, ymax: ((r.bottom - rr.top) / rr.height) * 1000, xmax: ((r.right - rr.left) / rr.width) * 1000 },
            fontSize: (parseFloat(cs.fontSize) / rr.height) * 1000,
            color: hex(cs.fill),
            weight: parseInt(cs.fontWeight, 10) || 400,
            anchor: (cs.textAnchor as "start" | "middle" | "end") || "start",
            w: r.width,
          };
        })
        .filter((t) => t.text && t.w > 1);
      // Buttons: eine Form direkt hinter einem Text (enthält ihn, höchstens 8× so groß) wird
      // zur Hintergrundfarbe der Textebene, sonst bliebe ein leerer Button im Bild stehen.
      const SHAPES = "rect, path, ellipse, circle, polygon";
      const shapes = Array.from(root.querySelectorAll(SHAPES)).map((el, i) => ({ i, r: el.getBoundingClientRect(), fill: getComputedStyle(el).fill }));
      const textEls = Array.from(root.querySelectorAll("text")).filter((el) => (el.textContent ?? "").trim() && el.getBoundingClientRect().width > 1);
      const pillOf = new Map<number, { i: number; box: { ymin: number; xmin: number; ymax: number; xmax: number }; color: string }>();
      textEls.forEach((el, ti) => {
        const t = el.getBoundingClientRect();
        const area = t.width * t.height;
        let best: (typeof shapes)[number] | null = null;
        for (const sh of shapes) {
          const r = sh.r;
          const a = r.width * r.height;
          if (!sh.fill || sh.fill === "none" || sh.fill.startsWith("url(") || /rgba\([^)]*,\s*0\)/.test(sh.fill)) continue;
          if (r.left > t.left + 1 || r.top > t.top + 1 || r.right < t.right - 1 || r.bottom < t.bottom - 1) continue;
          if (a < area * 1.1 || a > area * 8) continue;
          if (!best || a < best.r.width * best.r.height) best = sh;
        }
        if (best) pillOf.set(ti, { i: best.i, color: hex(best.fill), box: { ymin: ((best.r.top - rr.top) / rr.height) * 1000, xmin: ((best.r.left - rr.left) / rr.width) * 1000, ymax: ((best.r.bottom - rr.top) / rr.height) * 1000, xmax: ((best.r.right - rr.left) / rr.width) * 1000 } });
      });
      const pillIdx = new Set([...pillOf.values()].map((p) => p.i));
      const withPills = texts.map((t, ti) => ({ ...t, pill: pillOf.get(ti) ? { box: pillOf.get(ti)!.box, color: pillOf.get(ti)!.color } : null }));
      // Hintergrund: Original ohne Texte (und ohne deren Buttons), unverändert in Größe und viewBox
      const doc = new DOMParser().parseFromString(source, "image/svg+xml");
      doc.querySelectorAll(SHAPES).forEach((n, i) => pillIdx.has(i) && n.remove());
      doc.querySelectorAll("text").forEach((n) => n.remove());
      const stripped = new XMLSerializer().serializeToString(doc.documentElement);
      root.querySelectorAll(SHAPES).forEach((n, i) => pillIdx.has(i) && n.setAttribute("data-lv-pill", "1"));
      return { width: rr.width, height: rr.height, texts: withPills, stripped };
    }, svg);
    const el = await page.$("svg");
    const full = Buffer.from(await el!.screenshot({ type: "png" }));
    await page.evaluate(() => document.querySelectorAll("svg text, svg [data-lv-pill]").forEach((n) => n.remove()));
    const raster = Buffer.from(await el!.screenshot({ type: "png" }));
    await page.close();
    // Die Box eines <text> umfasst Ober- und Unterlänge der Schrift: auf die Tinte verkleinern
    const texts: SvgText[] = out.texts.map((t) => ({
      text: t.text,
      color: t.color,
      weight: t.weight,
      anchor: t.anchor,
      pill: t.pill,
      box: { ...t.box, ymin: t.box.ymin + 0.2 * t.fontSize, ymax: Math.max(t.box.ymin + 0.3 * t.fontSize, t.box.ymax - 0.2 * t.fontSize) },
    }));
    return { width: Math.round(out.width), height: Math.round(out.height), texts, stripped: out.stripped, raster, full };
  } finally {
    if (own) await b.close();
  }
}
