import { describe, expect, it } from "vitest";
import testset from "@/data/testset/weihnachtsmarkt.json";
import { getBrandKit } from "@/design-system/kits";
import { MOCK_ART } from "@/design-space/image-layout/mock";
import { createProbe, FREE_BRIEFING, nextProbeStep, probeContext, runProbeStep, type Probe } from "@/design-space/image-layout/probe";
import { artMessages, posterPrompt } from "@/design-space/image-layout/prompt";
import { mockRoute } from "@/pipeline/mock";
import { estimateRenderer } from "@/pipeline/render";
import { createMemoryStore } from "@/storage/store";

const nordlicht = getBrandKit("nordlicht");
const route = mockRoute(testset.briefings[0].text);
const slots = { headline: "Oster|brunch", date: "16.03. · 10 Uhr", place: "Innenhof" };

describe("Leichte Leitplanken statt schwerer Vorgaben", () => {
  it("Art Direction: keine Beispielplakate, keine Farbregeln, Hintergrund frei", () => {
    const sys = String(artMessages("Oster-Brunch", route, nordlicht, "poster-a4")[0].content);
    // Beispielplakate des Design Systems (blaue Fläche, Lime-Kreis) führen zum immer gleichen Look
    for (const ex of nordlicht.examples) expect(sys).not.toContain(ex.why);
    expect(sys).not.toMatch(/Lime-Kreis/);
    expect(sys).not.toContain("Kontrast im Motiv");
    expect(sys).not.toContain("Lass Platz für die Texte");
    expect(sys).toContain("Der Hintergrund muss keine Markenfarbe sein");
    expect(sys).toContain("Der Text des Nutzers bestimmt Anlass, Inhalt und Stimmung");
    expect(sys).toContain("Du schreibst auch die Texte (texts)");
    const user = artMessages("Oster-Brunch im Loft", route, nordlicht, "poster-a4")[1].content;
    expect(String(user)).toContain("Text des Nutzers (das Wichtigste");
  });

  it("Bild-Prompt: Pflicht nur für Texte, Schrift und Logo; Aufbau und Hintergrund frei", () => {
    const prompt = posterPrompt({ art: MOCK_ART, kit: nordlicht, route, format: "poster-a4", slots });
    expect(prompt).not.toMatch(/Use them for all large areas/);
    expect(prompt).not.toMatch(/headline in the (top|middle|bottom) part/);
    expect(prompt).not.toMatch(/festive and premium/);
    expect(prompt).toContain("All text in the brand colors");
    expect(prompt).toContain("The background and imagery may use other colors");
    expect(prompt).toContain("Do not draw any logo");
    expect(prompt).toContain("«Osterbrunch»");
    expect(prompt).toMatch(/Margins: keep all text/);
  });

  it("Referenzen: nur Schrift und Textfarben des Design Systems gehen vor", () => {
    const art = { ...MOCK_ART, references: [{ image: 1, role: "style" as const, take: "hand-drawn blue line illustration on cream paper" }] };
    const prompt = posterPrompt({ art, kit: nordlicht, route, format: "poster-a4", slots, refCount: 1 });
    expect(prompt).toContain("The typography and text colors above win over the references; everything else may follow them.");
    const sys = String(artMessages("Text", route, nordlicht, "poster-a4", { refs: ["data:image/jpeg;base64,AA"] })[0].content);
    expect(sys).toContain("auch die Farbe des Hintergrunds");
  });

  it("Eigener Text ist das Briefing: nur Fakten lesen, Texte und Titel aus der Art Direction", async () => {
    const store = createMemoryStore();
    let p: Probe = createProbe({ briefingId: FREE_BRIEFING, title: "Eigener Text", briefing: "Oster-Brunch am 16.03. ab 10 Uhr im Innenhof, mit Musik", kitId: "nordlicht" });
    expect(nextProbeStep(p)).toBe("brief");
    p = await runProbeStep(p, await probeContext(p, { renderer: estimateRenderer, store }));
    expect(p.steps.brief.status).toBe("done");
    // Der alte Planer läuft nicht mehr: nach dem Lesen gibt es nur die Fakten
    expect(p.job?.steps.plan.status).toBe("pending");
    expect(p.slots).toBeUndefined();
    p = await runProbeStep(p, await probeContext(p, { renderer: estimateRenderer, store }));
    expect(p.steps.art.status).toBe("done");
    expect(p.title).toBe(p.art?.title);
    expect(p.slots?.date).toContain("16.03.");
    expect(p.slots?.headline).toBe(p.art?.texts.headline);
    // Editor und Bericht lesen die Art Direction als Plan
    expect(p.job?.steps.plan.status).toBe("done");
    expect((p.job?.steps.plan.output as { rationale: string }).rationale).toContain(p.art!.concept);
    expect(p.prompt).toContain(`«${p.art!.texts.headline.replaceAll("|", "")}»`);
  });

  it("Look der Referenz: alle Rollen eines Bilds und der vibe gehen an Nano Banana", () => {
    const art = {
      ...MOCK_ART,
      vibe: "Black hand-drawn line art with even medium stroke, no fills, off-white paper.",
      references: [
        { image: 1, role: "layout" as const, take: "big headline on top, facts in two columns at the bottom." },
        { image: 1, role: "style" as const, take: "black line drawing of characters on off-white paper." },
      ],
    };
    const prompt = posterPrompt({ art, kit: nordlicht, route, format: "poster-a4", slots, refCount: 1 });
    expect(prompt).toContain("- image 1, take its composition, grid and text placement and its visual language, technique, light and mood: big headline on top");
    expect(prompt).toContain("black line drawing of characters");
    expect(prompt).toContain("Keep the look of the reference closely: Black hand-drawn line art");
    expect(prompt).toContain("Only the subject changes to fit this event.");
    // ohne vibe keine Zeile
    expect(posterPrompt({ art: { ...art, vibe: "" }, kit: nordlicht, route, format: "poster-a4", slots, refCount: 1 })).not.toContain("Keep the look");
  });

  it("Varianten mit Referenz behalten den Look, ohne Referenz dürfen sie die Technik wechseln", () => {
    const withRef = String(artMessages("Text", route, nordlicht, "poster-a4", { refs: ["data:image/jpeg;base64,AA"], variant: { index: 2, of: 2 } })[0].content);
    expect(withRef).toContain("im selben Look");
    expect(withRef).toContain("nicht in Technik oder Stil");
    expect(withRef).toContain("Den Look einer Referenz übernimmst du immer mit (role style)");
    const noRef = String(artMessages("Text", route, nordlicht, "poster-a4", { variant: { index: 2, of: 2 } })[0].content);
    expect(noRef).toContain("andere Technik");
    expect(noRef).not.toContain("im selben Look");
  });

  it("Mit eigener Bildsprache im Design System geht die vor der Referenz", () => {
    const kit = { ...nordlicht, imageStyle: "Feine Linienzeichnungen in Blau." };
    const sys = String(artMessages("Text", route, kit, "poster-a4", { refs: ["data:image/jpeg;base64,AA"] })[0].content);
    expect(sys).toContain("Die Bildsprache kommt aus dem Design System");
    expect(sys).not.toContain("Den Look einer Referenz übernimmst du immer mit");
  });
});
