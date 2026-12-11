import sharp from "sharp";
import { describe, expect, it } from "vitest";
import testset from "@/data/testset/weihnachtsmarkt.json";
import { getBrandKit } from "@/design-system/kits";
import type { FalClient } from "@/design-space/image-layout/fal";
import { MOCK_ART } from "@/design-space/image-layout/mock";
import { createProbe, probeContext, runProbeStep, type Probe, type ProbeContext } from "@/design-space/image-layout/probe";
import { artMessages, posterPrompt, usedRefs, type ArtDirection } from "@/design-space/image-layout/prompt";
import { imageFromLink, isPrivateIp, metaImage, normalizeRef } from "@/design-space/image-layout/refs";
import { mockRoute } from "@/pipeline/mock";
import { estimateRenderer } from "@/pipeline/render";
import { createMemoryStore } from "@/storage/store";

const kit = getBrandKit("nordlicht");
const png = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: "#2447F5" } }).png().toBuffer();

describe("Referenzen: Links sicher abholen", () => {
  it("private und lokale Adressen sind gesperrt, öffentliche nicht", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "224.0.0.1"]) expect(isPrivateIp(ip), ip).toBe(true);
    for (const ip of ["8.8.8.8", "151.101.1.1", "2a00:1450:4001:80b::200e"]) expect(isPrivateIp(ip), ip).toBe(false);
  });

  it("Links auf lokale Ziele werden abgelehnt, bevor etwas geladen wird", async () => {
    await expect(imageFromLink("http://127.0.0.1/a.png")).rejects.toThrow(/öffentliches Ziel/);
    await expect(imageFromLink("http://localhost:3000/a.png")).rejects.toThrow();
    await expect(imageFromLink("https://user:pw@example.com/a.png")).rejects.toThrow(/Zugangsdaten/);
    await expect(imageFromLink("file:///etc/passwd")).rejects.toThrow(/http/);
  });

  it("Vorschaubild einer Seite (Pinterest-artig) wird gefunden", () => {
    const html = `<html><head><meta name="twitter:image" content="https://i.example.com/t.jpg"><meta content="https://i.example.com/a.jpg?x=1&amp;y=2" property="og:image"></head></html>`;
    expect(metaImage(html)).toBe("https://i.example.com/a.jpg?x=1&y=2");
    expect(metaImage("<html></html>")).toBeNull();
  });

  it("Bilder werden geprüft und auf höchstens 1600 px verkleinert", async () => {
    const out = await normalizeRef(await png(3200, 1600));
    expect(Math.max(out.width, out.height)).toBe(1600);
    expect((await sharp(out.bytes).metadata()).format).toBe("jpeg");
    await expect(normalizeRef(Buffer.from("kein bild"))).rejects.toThrow();
  });
});

describe("Referenzen: Art Direction und Prompt", () => {
  const route = mockRoute(testset.briefings[0].text);
  it("die Art Direction sieht die Bilder und den Wunsch", () => {
    const msgs = artMessages("Briefing", route, kit, "poster-a4", { wish: "Wie Bild 1, nur in unserem Stil", refs: ["data:image/jpeg;base64,AA", "data:image/jpeg;base64,BB"], variant: { index: 2, of: 3 } });
    expect(String(msgs[0].content)).toContain("2 Referenzbilder");
    expect(String(msgs[0].content)).toContain("Variante 2 von 3");
    const user = msgs[1].content;
    expect(Array.isArray(user)).toBe(true);
    const parts = user as { type: string; text?: string }[];
    expect(parts.filter((p) => p.type === "image_url")).toHaveLength(2);
    expect(parts[0].text).toContain("Wunsch zum Look: Wie Bild 1");
  });

  it("nur genutzte Bilder gehen ans Bildmodell, neu nummeriert", () => {
    const art: ArtDirection = {
      ...MOCK_ART,
      references: [
        { image: 1, role: "ignore", take: "-" },
        { image: 2, role: "layout", take: "big headline top left, details bottom" },
        { image: 2, role: "style", take: "doppelt" },
        { image: 3, role: "style", take: "paper-cut illustration" },
        { image: 9, role: "motif", take: "außerhalb" },
      ],
    };
    const used = usedRefs(art, 3);
    expect(used.map((u) => u.image)).toEqual([2, 3]);
    const prompt = posterPrompt({ art, kit, route, format: "poster-a4", slots: { headline: "Weihnachtsmarkt" }, refCount: 3 });
    expect(prompt).toContain("image 1, take its composition");
    expect(prompt).toContain("image 2, take its visual language");
    expect(prompt).toContain("Never copy any text");
    expect(posterPrompt({ art: MOCK_ART, kit, route, format: "poster-a4", slots: { headline: "X" } })).not.toContain("Reference images");
  });
});

describe("Referenzen: Lauf", () => {
  it("nur Weg A gewählt: B und C laufen nicht, Bild kommt von Edit mit den Referenzen", async () => {
    const prev = process.env.FAL_KEY;
    delete process.env.FAL_KEY;
    const store = createMemoryStore();
    const ref = await png(400, 600);
    await store.putAsset("ref-test.jpg", "image/png", ref);
    const b = testset.briefings.find((x) => x.id === "wm-01")!;
    let p: Probe = createProbe({ briefingId: b.id, title: b.title, briefing: b.text, kitId: b.kit, wish: "wie Bild 1", refs: [{ src: "/api/assets/ref-test.jpg", width: 400, height: 600 }], routes: ["A"] });
    expect(p.routes.B.status).toBe("failed");
    expect(p.routes.C.status).toBe("failed");
    // Briefing im Testbetrieb lesen
    p = await runProbeStep(p, await probeContext(p, { renderer: estimateRenderer, store }));
    const base = await probeContext(p, { renderer: estimateRenderer, store });
    const calls: { endpoint: string; input: Record<string, unknown> }[] = [];
    const image = `data:image/png;base64,${(await png(1024, 1536)).toString("base64")}`;
    const fal: FalClient = {
      name: "fal",
      submit: async (endpoint, input) => (calls.push({ endpoint, input }), { endpoint, statusUrl: "s", responseUrl: "r", submittedAt: Date.now() }),
      poll: async <T,>() => ({ done: true as const, data: { images: [{ url: image, width: 1024, height: 1536 }] } as T, costUsd: 0.04, ms: 10 }),
    };
    const art: ArtDirection = { ...MOCK_ART, references: [{ image: 1, role: "layout", take: "headline top, details bottom" }] };
    const ctx: ProbeContext = { ...base, fal, llm: { name: "fake", json: async <T,>() => art as T } };
    p = await runProbeStep(p, ctx); // art
    expect(p.prompt).toContain("image 1, take its composition");
    p = await runProbeStep(p, ctx); // generate
    if (prev) process.env.FAL_KEY = prev;
    expect(p.steps.generate.status, p.log.join("\n")).toBe("done");
    expect(calls).toHaveLength(1);
    expect(calls[0].endpoint).toContain("nano-banana-3/edit");
    const urls = calls[0].input.image_urls as string[];
    expect(urls).toHaveLength(1);
    expect(urls[0].startsWith("data:image/")).toBe(true);
    expect(calls[0].input.mask_url).toBeUndefined();
  });
});
