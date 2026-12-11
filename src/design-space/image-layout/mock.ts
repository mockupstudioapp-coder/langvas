import sharp from "sharp";
import type { BrandKit } from "@/contract/brand-kit";
import type { SlotId } from "@/design-system/skills";
import type { FalClient, FalOutcome, FalPending } from "./fal";
import type { Box } from "./geometry";
import type { Block, Mapping } from "./mapping";
import { imageText, type ArtDirection } from "./prompt";

/**
 * Testbetrieb ohne FAL-Key: ein einfaches Plakat als SVG mit echten Texten. Daraus werden
 * „Bild mit Text“, „Hintergrund ohne Text“ und das SVG für Weg C. Die Boxen kennt der
 * Generator selbst, sie ersetzen die Vision-KI. So läuft die ganze Kette lokal mit echter
 * Bildverarbeitung, nur ohne gute Gestaltung.
 */

const W = 1024, H = 1536;

export interface MockPoster {
  width: number;
  height: number;
  withText: string;
  withoutText: string;
  mapping: Mapping;
}

const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function inkBox(x: number, baseline: number, size: number, text: string, upper: boolean, anchor: "start" | "middle" = "start"): Box {
  const w = text.length * size * (upper ? 0.68 : 0.56);
  const left = anchor === "middle" ? x - w / 2 : x;
  const top = baseline - 0.73 * size;
  const bottom = baseline + (/[gjpqy,]/.test(text) ? 0.2 * size : 0);
  return { xmin: (left / W) * 1000, xmax: ((left + w) / W) * 1000, ymin: (top / H) * 1000, ymax: (bottom / H) * 1000 };
}

export function mockPoster(slots: Partial<Record<SlotId, string>>, kit: BrandKit, art: ArtDirection): MockPoster {
  const c = kit.colors;
  const bg = c.navy ?? "#111827", accent = c.accent ?? "#F5F5F4", ink = c.white ?? "#FFFFFF", dark = c.navy ?? "#111827";
  const x = 88;
  const blocks: Block[] = [];
  const texts: string[] = [];
  const put = (slot: SlotId, baseline: number, size: number, weight: number, upper = false, color = ink) => {
    const raw = slots[slot];
    if (!raw?.trim()) return;
    const t = imageText(slot, raw);
    texts.push(`<text x="${x}" y="${baseline}" font-family="Inter, DejaVu Sans, Arial, sans-serif" font-size="${size}" font-weight="${weight}" fill="${color}"${upper ? ' letter-spacing="3"' : ""}>${esc(t)}</text>`);
    blocks.push({ slot, text: t, box: inkBox(x, baseline, size, t, upper), lines: 1, align: "left", color, weight: weight >= 800 ? "black" : weight >= 700 ? "bold" : "regular", uppercase: upper, style: "plain", pill: null });
  };
  const headline = imageText("headline", slots.headline ?? "");
  const hs = Math.min(150, Math.floor(860 / Math.max(4, headline.length * 0.6)));
  put("eyebrow", 160, 26, 700, true);
  put("headline", 640, hs, 900);
  put("date", 1040, 52, 700);
  put("place", 1110, 34, 500);
  put("program", 1170, 30, 500);
  let pill = "";
  if (slots.cta?.trim()) {
    const t = imageText("cta", slots.cta);
    const tw = t.length * 30 * 0.56, pw = tw + 72, py = 1220, ph = 76;
    pill = `<rect x="${x}" y="${py}" width="${pw}" height="${ph}" rx="38" fill="${accent}"/>`;
    texts.push(`<text x="${x + 36}" y="${py + 49}" font-family="Inter, DejaVu Sans, Arial, sans-serif" font-size="30" font-weight="700" fill="${dark}">${esc(t)}</text>`);
    blocks.push({
      slot: "cta", text: t, box: inkBox(x + 36, py + 49, 30, t, false), lines: 1, align: "left", color: dark, weight: "bold", uppercase: false, style: "plain",
      pill: { box: { xmin: (x / W) * 1000, xmax: ((x + pw) / W) * 1000, ymin: (py / H) * 1000, ymax: ((py + ph) / H) * 1000 }, color: accent },
    });
  }
  put("contact", 1400, 22, 500);
  const scene = [
    `<rect width="${W}" height="${H}" fill="${bg}"/>`,
    `<circle cx="${W - 120}" cy="180" r="300" fill="${accent}" opacity="0.9"/>`,
    `<circle cx="${W - 260}" cy="420" r="60" fill="${ink}" opacity="0.25"/>`,
    `<path d="M ${W - 160} 760 l 18 44 44 18 -44 18 -18 44 -18 -44 -44 -18 44 -18 z" fill="${ink}" opacity="0.5"/>`,
    `<desc>${esc(art.concept)}</desc>`,
  ].join("");
  const open = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`;
  return {
    width: W,
    height: H,
    withText: `${open}<g id="background">${scene}${pill}</g><g id="text">${texts.join("")}</g></svg>`,
    withoutText: `${open}<g id="background">${scene}${pill.replace(/<rect[^>]*\/>/, "")}</g></svg>`,
    mapping: { blocks, logoArea: { xmin: 700, xmax: 920, ymin: 900, ymax: 960 } },
  };
}

export const MOCK_ART: ArtDirection = {
  title: "Testplakat",
  direction: "Testrichtung",
  texts: { eyebrow: "Einladung", headline: "Test", program: null, ctaText: null },
  concept: "Testbild: Lichterkreis über dunkler Fläche",
  scene: "a big glowing circle and a star over a dark plane",
  style: "flat vector shapes",
  palette: "navy background, accent circle",
  layout: { headline: "middle", details: "bottom", align: "left", logoCorner: "top-left" },
  why: "Testbetrieb ohne Bildmodell.",
  vibe: "",
  references: [],
  typeface: null,
};

const png = async (svg: string) => `data:image/png;base64,${(await sharp(Buffer.from(svg)).png().toBuffer()).toString("base64")}`;

/** FAL-Ersatz: antwortet sofort mit den Bildern des Test-Plakats. */
export async function mockFal(poster: MockPoster): Promise<FalClient> {
  const withText = await png(poster.withText);
  const withoutText = await png(poster.withoutText);
  const img = (url: string) => ({ url, width: poster.width, height: poster.height, content_type: "image/png" });
  const results: Record<string, unknown> = {
    "google/nano-banana-3": { images: [img(withText)], usage: { cost: 0 } },
    "google/nano-banana-3/edit": { images: [img(withoutText)], usage: { cost: 0 } },
  };
  return {
    name: "mock",
    async submit(endpoint: string, input?: Record<string, unknown>): Promise<FalPending> {
      if (!(endpoint in results)) throw new Error(`Testbetrieb: ${endpoint} gibt es nicht`);
      // Edit ohne Maske malt ein ganzes Plakat (mit Referenzen oder aus einem Plakat): mit Text
      const key = endpoint === "google/nano-banana-3/edit" && input && !input.mask_url ? "google/nano-banana-3" : endpoint;
      return { endpoint, statusUrl: `mock:${key}`, responseUrl: `mock:${key}`, submittedAt: Date.now() };
    },
    async poll<T>(pending: FalPending): Promise<FalOutcome<T>> {
      return { done: true, data: results[pending.statusUrl.slice(5)] as T, costUsd: 0, ms: 0 };
    },
  };
}
