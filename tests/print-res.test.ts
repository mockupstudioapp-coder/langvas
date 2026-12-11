import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { DesignSchema, printSource, type Design } from "@/contract/design";
import { effectivePpi, MIN_PRINT_PPI, needsUpscale, printImages, withPrintVersions } from "@/design-space/export/print-res";
import { allowedSource, upscaleStep } from "@/design-space/export/upscale";
import { NB3, type FalClient, type FalPending } from "@/design-space/image-layout/fal";
import { bytesToDataUrl } from "@/design-space/image-layout/pixels";
import { createMemoryStore } from "@/storage/store";

/** A4 in pt mit 3 mm Beschnitt; Hintergrund deckt den Beschnitt mit ab (wie im Bild-Design). */
const BLEED = 8.5;
const W = 595.28, H = 841.89;

function design(src: string, extra: Record<string, unknown> = {}): Design {
  return DesignSchema.parse({
    schemaVersion: 1, id: "d1", title: "Test", brandKit: "nordlicht", content: {},
    pages: [
      {
        id: "a4", name: "A4 Poster", format: "poster-a4", unit: "pt", width: W, height: H, bleed: BLEED,
        safe: { top: 20, right: 20, bottom: 20, left: 20 }, background: "#000000",
        layers: [{ id: "bg", name: "Hintergrund", type: "image", x: -BLEED, y: -BLEED, w: W + 2 * BLEED, h: H + 2 * BLEED, src, ...extra }],
      },
      {
        id: "story", name: "Story", format: "story-9x16", unit: "px", width: 1080, height: 1920, bleed: 0,
        safe: { top: 20, right: 20, bottom: 20, left: 20 }, background: "#000000",
        layers: [{ id: "bg2", name: "Hintergrund", type: "image", x: 0, y: 0, w: 1080, h: 1920, src }],
      },
    ],
  });
}

async function png(w: number, h: number, alpha = false): Promise<Buffer> {
  return sharp({ create: { width: w, height: h, channels: alpha ? 4 : 3, background: alpha ? { r: 36, g: 71, b: 245, alpha: 0 } : "#2447F5" } })
    .composite([{ input: await sharp({ create: { width: Math.round(w / 2), height: Math.round(h / 2), channels: 3, background: "#D7FF3A" } }).png().toBuffer(), top: 10, left: 10 }])
    .png().toBuffer();
}

describe("Druckauflösung", () => {
  it("2K-Entwurf hat auf A4 rund 160 ppi, 4K über 300", () => {
    const layer = { w: W + 2 * BLEED, h: H + 2 * BLEED, fit: "cover" as const, crop: null };
    expect(Math.round(effectivePpi(layer, { unit: "pt" }, { width: 1365, height: 2048 })!)).toBe(161);
    expect(effectivePpi(layer, { unit: "pt" }, { width: 2730, height: 4096 })!).toBeGreaterThan(300);
    // Zoom im Ausschnitt senkt die Auflösung, Bildschirmseiten (px) zählen nicht
    expect(effectivePpi({ ...layer, crop: { x: 0.5, y: 0.5, zoom: 2 } }, { unit: "pt" }, { width: 2730, height: 4096 })!).toBeLessThan(MIN_PRINT_PPI);
    expect(effectivePpi(layer, { unit: "px" }, { width: 1365, height: 2048 })).toBeNull();
  });

  it("findet zu kleine Bilder nur auf Druckseiten und trägt Druckfassungen überall ein", () => {
    const d = design("/api/assets/plate.png");
    const imgs = printImages(d, { "/api/assets/plate.png": { width: 1365, height: 2048 } });
    expect(imgs).toHaveLength(1);
    expect(imgs[0].layers.map((l) => l.pageId)).toEqual(["a4"]);
    expect(needsUpscale(imgs)).toHaveLength(1);

    const up = withPrintVersions(d, { "/api/assets/plate.png": { src: "/api/assets/print-plate.jpg", width: 2730, height: 4096 } });
    const a4 = up.pages[0].layers[0];
    const story = up.pages[1].layers[0];
    if (a4.type !== "image" || story.type !== "image") throw new Error("Bildebene erwartet");
    expect(a4.src).toBe("/api/assets/plate.png"); // der Editor zeigt weiter den Entwurf
    expect(printSource(a4)).toBe("/api/assets/print-plate.jpg");
    expect(printSource(story)).toBe("/api/assets/print-plate.jpg");
    expect(needsUpscale(printImages(up, {}))).toHaveLength(0);
    expect(printImages(up, {})[0].upgraded).toBe(true);
    // Neues Bild im Editor: die alte Druckfassung gilt nicht mehr
    expect(printSource({ ...a4, src: "/api/assets/anderes.png" })).toBe("/api/assets/anderes.png");
    // Die Druckfassung übersteht das Speichern
    expect(DesignSchema.parse(JSON.parse(JSON.stringify(up))).pages[0].layers[0]).toMatchObject({ print: { for: "/api/assets/plate.png" } });
  });

  it("lässt nur eigene Assets, Design-System-Dateien, FAL-Bilder und data-URLs zu", () => {
    expect(allowedSource("/api/assets/probe_1-a-plate-ab12.png")).toBe(true);
    expect(allowedSource("https://v3b.fal.media/files/b/x.png")).toBe(true);
    expect(allowedSource("data:image/png;base64,AAAA")).toBe(true);
    expect(allowedSource("https://example.com/x.png")).toBe(false);
    expect(allowedSource("http://169.254.169.254/latest")).toBe(false);
    expect(allowedSource("/api/assets/../secret")).toBe(false);
  });

  it("Testbetrieb: rechnet lokal hoch und speichert ein Druck-JPEG", async () => {
    const store = createMemoryStore();
    await store.putAsset("plate.png", "image/png", await png(400, 600));
    const out = await upscaleStep({ src: "/api/assets/plate.png" }, { fal: null, store });
    if (!out.done) throw new Error("fertig erwartet");
    expect(out.method).toBe("lokal");
    expect(out.costUsd).toBe(0);
    expect(out.print.for).toBe("/api/assets/plate.png");
    expect(out.print.src).toMatch(/^\/api\/assets\/print-plate-[\w]+\.jpg$/);
    expect([out.print.width, out.print.height]).toEqual([1600, 2400]); // höchstens 4-fach
    const saved = await store.getAsset(out.print.src.split("/").pop()!);
    expect(saved?.contentType).toBe("image/jpeg");
    expect((await sharp(saved!.bytes).metadata()).width).toBe(1600);
  });

  it("mit FAL: Nano Banana 3 Upsample in 4K, fortsetzbar und ohne Doppelzahlung", async () => {
    const store = createMemoryStore();
    const big = await png(1200, 1800);
    const calls: { endpoint: string; input: Record<string, unknown> }[] = [];
    let polls = 0;
    const pending: FalPending = { endpoint: NB3.upsample, statusUrl: "https://queue.fal.run/x/status", responseUrl: "https://queue.fal.run/x", submittedAt: 1 };
    const fal: FalClient = {
      name: "mock",
      async submit(endpoint, input) {
        calls.push({ endpoint, input });
        return pending;
      },
      async poll<T>() {
        polls++;
        if (polls === 1) return { done: false as const, pending };
        return { done: true as const, data: { images: [{ url: bytesToDataUrl(big, "image/png"), width: 1200, height: 1800 }] } as T, costUsd: 0.071, ms: 9000 };
      },
    };
    // Erster Aufruf lädt die Quelle zur Prüfung auf Transparenz: hier als data-URL statt Netz
    const dataSrc = bytesToDataUrl(await png(400, 600), "image/png");
    const first = await upscaleStep({ src: dataSrc }, { fal, store, waitMs: 10 });
    expect(first.done).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0].endpoint).toBe("google/nano-banana-3/upsample");
    expect(calls[0].input).toMatchObject({ resolution: "4K", image_urls: [dataSrc] });
    if (first.done) return;
    const second = await upscaleStep({ src: dataSrc, pending: first.pending }, { fal, store, waitMs: 10 });
    expect(calls).toHaveLength(1); // nicht neu abgeschickt
    if (!second.done) throw new Error("fertig erwartet");
    expect(second.method).toBe("nb3");
    expect(second.costUsd).toBe(0.071);
    expect(second.print).toMatchObject({ for: dataSrc, width: 1200, height: 1800 });
    expect(second.print.src).toMatch(/^\/api\/assets\/print-bild-[\w]+\.jpg$/);
  });

  it("freigestellte Bilder (Headline als Artwork) behalten ihre Transparenz und kosten nichts", async () => {
    const store = createMemoryStore();
    await store.putAsset("headline.png", "image/png", await png(300, 100, true));
    let submitted = false;
    const fal: FalClient = { name: "mock", async submit() { submitted = true; throw new Error("nicht erwartet"); }, async poll() { throw new Error("nicht erwartet"); } };
    const out = await upscaleStep({ src: "/api/assets/headline.png" }, { fal, store });
    expect(submitted).toBe(false);
    if (!out.done) throw new Error("fertig erwartet");
    expect(out.print.src).toMatch(/\.png$/);
    const saved = await store.getAsset(out.print.src.split("/").pop()!);
    expect((await sharp(saved!.bytes).stats()).isOpaque).toBe(false);
  });
});
