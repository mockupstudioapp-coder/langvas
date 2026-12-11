import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import type { BrandKit } from "@/contract/brand-kit";
import type { Exemplar } from "@/contract/exemplars";
import { createProbe, deriveProbe, probeContext, runProbeStep } from "@/design-space/image-layout/probe";
import { MOCK_ART } from "@/design-space/image-layout/mock";
import { rankMessages } from "@/design-space/image-layout/rank";
import { directionFor, selectDirection, withDirection } from "@/design-system/direction";
import { getBrandKit, registerBrandKit } from "@/design-system/kits";
import type { ChatMessage, LlmCall } from "@/pipeline/providers";
import { estimateRenderer } from "@/pipeline/render";
import { createMemoryStore } from "@/storage/store";

const profile: NonNullable<BrandKit["directionProfile"]> = {
  worlds: [
    { id: "obj", name: "Objekt", kind: "product", weight: "sometimes", when: ["Retail"], look: "Klarer Umriss", never: [] },
    { id: "live", name: "Bühne", kind: "photo", weight: "mostly", when: ["Event"], look: "Gegenlicht", never: [] },
    { id: "no", name: "Unpassend", kind: "photo", weight: "never", when: ["immer"], look: "Regen", never: [] },
  ],
  media: [
    { id: "print", status: "source", differences: ["Auf Abstand prüfen"] },
    { id: "social", status: "derived", differences: ["Rand für Story freihalten"] },
  ],
  colors: [
    { color: "lime", name: "Lime", role: "Signal", confidence: "high", share: "rare", uses: [{ as: "Button", weight: "mostly" }, { as: "Fläche", weight: "never" }] },
    { color: "orange", name: "Orange", role: "Sonderedition", confidence: "low", share: "rare", context: "nur für Weihnachten", uses: [{ as: "Titel", weight: "rarely" }] },
  ],
};
function example(id: string, extra: Partial<Exemplar> = {}): Exemplar {
  return { id, title: id, src: "/api/assets/" + id + ".jpg", medium: "any", scope: "", why: "Kompakter Satz", focus: ["typography"], ...extra };
}
const all = example("type");
const pos = example("store", { medium: "print", scope: "Retail", focus: ["product"], why: "Weithin erkennbare Silhouette" });
const event = example("music", { medium: "print", scope: "Event", focus: ["mood"], why: "Warmes Bühnenlicht" });
const examples = [all, event, pos];
const kit: BrandKit = {
  ...getBrandKit("nordlicht"), id: "ds-example-direction", directionProfile: profile, templates: [],
  examples: examples.map(e => ({ ...e, format: e.medium })),
};

describe("Art Direction je Auftrag", () => {
  it("wechselt die Bildwelt bei identischem Printformat und behält die Typografie", () => {
    const shelf = selectDirection(profile, examples, "print", "Eine Tafel am Regal im Supermarkt");
    const gig = selectDirection(profile, examples, "print", "Sommerfest im Hof");
    expect(shelf.world).toBe("Objekt");
    expect(gig.world).toBe("Bühne");
    expect(shelf.exemplars).toEqual([pos, all]);
    expect(gig.exemplars).toEqual([event, all]);
    expect(shelf.guidance.join(" ")).toContain("Lime · Signal · wenig Fläche · meist als Button · nie als Fläche");
    expect(shelf.guidance.join(" ")).not.toContain("Orange");
    expect(selectDirection(profile, [], "print", "Adventsaktion").guidance.join(" ")).toContain("Orange");
  });

  it("hält saisonale Farben aus der Auftragspalette heraus, ohne die Marke zu verändern", () => {
    const seasonal = { ...kit, colors: { lime: "#DDFF00", orange: "#FF6600" }, pairings: [{ background: "lime", foreground: ["orange"] }] };
    const summer = withDirection(seasonal, directionFor(seasonal, "poster-a4", "Sommerfest"));
    expect(summer.colors).toEqual({ lime: "#DDFF00" });
    expect(summer.pairings).toEqual([]);
    const winter = withDirection(seasonal, directionFor(seasonal, "poster-a4", "Adventsaktion"));
    expect(winter.colors.orange).toBe("#FF6600");
    expect(seasonal.pairings).toHaveLength(1);
  });

  it("lässt bei einem neuen Einsatzgebiet auch alle Plätze frei", () => {
    const other = selectDirection(profile, [pos, event], "presentation", "Geschäftsbericht");
    expect(other.world).toBeUndefined();
    expect(other.exemplars).toEqual([]);
    expect(other.guidance.join(" ")).not.toContain("Abstand");
    const regular = getBrandKit("nordlicht");
    expect(directionFor(regular, "poster-a4", "Regal")).toBeUndefined();
    expect(withDirection(regular)).toBe(regular);
  });

  it("priorisiert passende Stichwörter und begrenzt die Auswahl auf drei", () => {
    const special = example("abc", { scope: "Süd-West" });
    expect(selectDirection(profile, [...examples, example("extra"), special], "print", "Süd West · Regal").exemplars).toEqual([pos, special, all]);
    expect(selectDirection(profile, [special], "print", "Süd Westfalen").exemplars).toEqual([]);
  });

  it("übermittelt nur passende Vorbilder an die Planung und wählt für die Story neu", async () => {
    vi.stubEnv("FAL_KEY", "");
    try {
      registerBrandKit(kit);
      const store = createMemoryStore();
      const bytes = await sharp({ create: { width: 40, height: 56, channels: 3, background: "#143124" } }).jpeg().toBuffer();
      await store.putAsset("store.jpg", "image/jpeg", bytes);
      const initial = createProbe({ briefingId: "test", title: "Test", briefing: "Plakat für das Regal.", kitId: kit.id });
      const ctx = await probeContext(initial, { renderer: estimateRenderer, store });
      const routed = await runProbeStep(initial, ctx);
      let messages: ChatMessage[] = [];
      ctx.llm = { name: "fixture", async json<T>(call: LlmCall<T>) {
        messages = call.messages;
        return MOCK_ART as T;
      }};
      const planned = await runProbeStep(routed, ctx);
      expect(planned.steps.art.status).toBe("done");
      expect(planned.direction?.exemplars.map(x => x.id)).toEqual(["store", "type"]);
      const input = JSON.stringify(messages);
      expect(input).toContain("Markenvorbild A (mit Bild)");
      expect(input).toContain("Produktinszenierung");
      expect(input).toContain("Markenvorbild B (nur Beschreibung)");
      expect(input).not.toContain(event.why);
      expect(input.match(/data:image/g)).toHaveLength(1);
      expect(planned.prompt).not.toContain(pos.why);
      const story = deriveProbe({ ...planned, status: "done", image: { src: pos.src, width: 40, height: 56 } }, "story-9x16");
      expect(story.direction?.exemplars.map(x => x.id)).toEqual(["type"]);
      expect(story.prompt).toContain("Rand für Story freihalten");
      expect(story.prompt).not.toContain("Auf Abstand prüfen");
      expect(story.prompt).not.toContain(pos.why);
    } finally { vi.unstubAllEnvs(); }
  });

  it("setzt Markenvorbilder hinter Entwurf und Nutzerbilder in der Bewertung", () => {
    const direction = directionFor(kit, "poster-a4", "Regal");
    const messages = rankMessages({
      kit: withDirection(kit, direction), preview: "design", briefing: "Regal", refs: ["nutzer"], facts: [],
      exemplars: direction!.exemplars.map(example => ({ example, dataUrl: example.src })),
    });
    const parts = messages[1].content;
    if (typeof parts === "string") throw Error("Bewertung ohne Bilder");
    expect(parts.flatMap(p => p.type === "image_url" ? [p.image_url.url] : [])).toEqual(["design", "nutzer", pos.src, all.src]);
    expect(JSON.stringify(parts)).toContain(pos.why);
    expect(JSON.stringify(parts)).not.toContain(event.why);
  });
});
