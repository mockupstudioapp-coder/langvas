import { describe, expect, it } from "vitest";
import { applyChanges, contentChange, type HistoryEntry } from "@/contract/changes";
import type { Design, Measurements, TextLayer, TextMeasure } from "@/contract/design";
import { weihnachtsmarkt as base } from "@/data/designs/weihnachtsmarkt";
import { getBrandKit } from "@/design-system/kits";
import { canonical, checkFacts } from "@/design-system/lint/facts";
import { lintDesign } from "@/design-system/lint/lint";
import { keepsFacts, proposeShorter, shortenCandidates } from "@/design-system/lint/shorten";
import { compareLayout, pdfFonts } from "@/design-space/export/preflight";
import { consentedFacts, contentCheck, factsFromDesign } from "@/design-space/review/content-check";

const kit = getBrandKit("nordlicht");
const layer = (d: Design, page: string, id: string) => d.pages.find((p) => p.id === page)!.layers.find((l) => l.id === id) as TextLayer;
const withStyle = (d: Design, page: string, id: string, patch: Partial<TextLayer["style"]>): Design => ({
  ...d,
  pages: d.pages.map((p) => (p.id !== page ? p : { ...p, layers: p.layers.map((l) => (l.id === id && l.type === "text" ? { ...l, style: { ...l.style, ...patch } } : l)) })),
});
/** Messwert für eine Ebene: Inhalt `fw`/`fh`-mal so groß wie der Rahmen. */
const over = (l: TextLayer, fw: number, fh: number): TextMeasure => ({ boxW: l.w, boxH: l.h, contentW: l.w * fw, contentH: l.h * fh, ink: null });
const ctaIssue = (d: Design, page: string, m: TextMeasure) => {
  const ms: Measurements = { [page]: { [`${page === "poster" ? "p" : "s"}-cta`]: m } };
  return lintDesign(d, kit, ms).find((i) => i.ruleId === "text-overflow")!;
};

describe("Fakten in kanonischer Form", () => {
  it("kurze und lange Schreibweise sind derselbe Fakt", () => {
    expect(canonical("Do, 17. Dezember · ab 16:00 Uhr")).toBe(canonical("Donnerstag 17.12. ab 16 Uhr"));
    expect(canonical("20. Juni")).toBe(canonical("20.6."));
    expect(canonical("December 17")).toBe(canonical("17 December"));
  });

  it("ein anderes Datum bleibt ein anderer Fakt", () => {
    expect(canonical("20. Juni")).not.toBe(canonical("21.6."));
    expect(canonical("17.12.")).not.toBe(canonical("17.11."));
  });

  it("gekürzte Frist auf einer Seite gilt nicht als fehlender Fakt", () => {
    const d = applyChanges(base, [{ kind: "layer", pageId: "poster", layerId: "p-cta", before: { override: null }, after: { override: "Anmelden bis 10.12." } }] as never);
    expect(checkFacts(d, { deadline: "10. Dezember" })).toEqual([]);
    const wrong = applyChanges(base, [
      { kind: "layer", pageId: "poster", layerId: "p-cta", before: { override: null }, after: { override: "Anmelden bis 11.12." } },
      { kind: "layer", pageId: "story", layerId: "s-cta", before: { override: null }, after: { override: "Anmelden bis 11.12." } },
    ] as never);
    expect(checkFacts(wrong, { deadline: "10. Dezember" }).map((i) => i.key)).toContain("facts:deadline");
  });
});

describe("Kürzungsvorschlag behält die Fakten", () => {
  it("Jetzt anmelden bis 20. Juni → wird kürzer, Datum bleibt", () => {
    const c = shortenCandidates("Jetzt anmelden bis 20. Juni →");
    expect(c).toEqual(["Anmelden bis 20. Juni →", "Anmelden bis 20.6. →", "Anmelden bis 20.6."]);
    for (const s of c) expect(keepsFacts("Jetzt anmelden bis 20. Juni →", s)).toBe(true);
  });

  it("Wochentag und volle Stunde werden kurz", () => {
    expect(shortenCandidates("Donnerstag, 17. Dezember ab 16:00 Uhr").at(-1)).toBe("Do, 17.12. ab 16 Uhr");
  });

  it("nimmt den ersten Vorschlag, der passt, sonst keinen", () => {
    expect(proposeShorter("Jetzt anmelden bis 10. Dezember →", 21)).toBe("Anmelden bis 10.12. →");
    expect(proposeShorter("Jetzt anmelden bis 10. Dezember →", 10)).toBeNull();
  });

  it("lehnt Kandidaten mit anderen Zahlen ab", () => {
    expect(keepsFacts("bis 20. Juni", "bis 21.6.")).toBe(false);
    expect(keepsFacts("Chor um 18 Uhr", "Chor um Uhr")).toBe(false);
  });
});

describe("Text passt nicht: erst Layoutvarianten, dann offene Stelle (E3)", () => {
  const cta = layer(base, "poster", "p-cta");

  it("nur zu breit und Platz bis zum Rand: Rahmen wird breiter, Schrift bleibt", () => {
    const issue = ctaIssue(base, "poster", { ...over(cta, 1, 1), contentW: cta.w + 40 });
    expect(issue.fix?.label).toMatch(/^Rahmen breiter/);
    const fixed = layer(applyChanges(base, issue.fix!.changes), "poster", "p-cta");
    expect(fixed.w).toBeGreaterThan(cta.w + 40);
    expect(fixed.style.size).toBe(cta.style.size);
    expect(fixed.x + fixed.w).toBeLessThanOrEqual(base.pages[0].width - cta.x);
  });

  it("zu hoch: kleiner, aber nicht unter die Mindestschrift", () => {
    expect(ctaIssue(base, "poster", over(cta, 1, 1.2)).fix?.label).toBe("Schrift 14 → 11.5");
    expect(ctaIssue(base, "poster", over(cta, 1, 3)).fix?.label).toBe("Schrift 14 → 8 (Mindestschrift)");
  });

  it("bei Mindestschrift: offene Stelle mit Vorschlag nur für diese Seite", () => {
    const d = withStyle(base, "poster", "p-cta", { size: 8 });
    const issue = ctaIssue(d, "poster", over(layer(d, "poster", "p-cta"), 1.2, 1.5));
    expect(issue.severity).toBe("block");
    expect(issue.fix).toBeUndefined();
    expect(issue.detail).toMatch(/Bei 8 pt Mindestschrift passt der Text nicht/);
    expect(issue.detail).toMatch(/nur mit deiner Zustimmung/);
    expect(issue.proposal?.after).toBe("Anmelden bis 10.12. →");
    expect(issue.proposal?.note).toBe("Gilt nur für A4 Poster. Instagram Story behält den Originaltext.");
    const after = applyChanges(d, issue.proposal!.changes);
    expect(layer(after, "poster", "p-cta").override).toBe("Anmelden bis 10.12. →");
    expect(layer(after, "story", "s-cta").override).toBeNull();
    expect(after.content.cta.value).toBe(base.content.cta.value);
  });

  it("Story nutzt die Mindestschrift in px", () => {
    const d = withStyle(base, "story", "s-cta", { size: 24 });
    const issue = ctaIssue(d, "story", over(layer(d, "story", "s-cta"), 1.2, 1.7));
    expect(issue.detail).toMatch(/Bei 24 px Mindestschrift/);
  });

  it("der Auto-Fix der Prüfung nimmt nie den Textvorschlag", () => {
    const d = withStyle(base, "poster", "p-cta", { size: 8 });
    const issue = ctaIssue(d, "poster", over(layer(d, "poster", "p-cta"), 1.2, 1.5));
    expect(issue.fix).toBeUndefined();
    expect(issue.proposal).toBeDefined();
  });
});

describe("Prüfung vor dem Export", () => {
  const m = (h: number, w = 300): TextMeasure => ({ boxW: 300, boxH: 100, contentW: w, contentH: h, ink: { x: 0, y: 0, w, h } });

  it("gleicher Umbruch in Editor und Export", () => {
    const ms: Measurements = { poster: { "p-date": m(32) } };
    expect(compareLayout(base, ms, ms)).toEqual([]);
  });

  it("andere Zeilenzahl im Export wird gemeldet", () => {
    const r = compareLayout(base, { poster: { "p-date": m(32) } }, { poster: { "p-date": m(64) } });
    expect(r).toHaveLength(1);
    expect(r[0].detail).toBe("1 Zeilen im Editor, 2 im Export");
  });

  it("anderer Zeilenfall bei gleicher Höhe wird gemeldet", () => {
    const r = compareLayout(base, { poster: { "p-date": m(32, 300) } }, { poster: { "p-date": m(32, 250) } });
    expect(r[0]?.detail).toBe("anderer Zeilenfall");
  });

  it("erkennt eingebettete Schriften und Type-3-Ersatz im PDF", () => {
    const ok = "<< /Type /Font /Subtype /Type0 /BaseFont /AAAAAA+Inter-Bold >> << /Type /FontDescriptor /FontFile2 5 0 R >>";
    expect(pdfFonts(new TextEncoder().encode(ok))).toEqual({ embedded: true, names: ["Inter-Bold"] });
    const t3 = ok + " << /Type /Font /Subtype /Type3 >>";
    expect(pdfFonts(new TextEncoder().encode(t3)).embedded).toBe(false);
    const missing = "<< /Type /Font /BaseFont /Inter >> << /Type /FontDescriptor >>";
    expect(pdfFonts(new TextEncoder().encode(missing)).embedded).toBe(false);
  });
});

describe("Inhalt unverändert", () => {
  const facts = factsFromDesign(base);

  it("frischer Entwurf: alles unverändert", () => {
    const c = contentCheck(base, base, facts);
    expect(c.unchanged).toBe(true);
    expect(c.protectedLabels).toContain("Datum");
  });

  it("Kürzung mit Zustimmung zählt als gekürzt, nicht als verändert", () => {
    const d = applyChanges(base, [{ kind: "layer", pageId: "poster", layerId: "p-cta", before: { override: null }, after: { override: "Anmelden bis 10.12." } }] as never);
    const c = contentCheck(base, d, { deadline: "10. Dezember" });
    expect(c.unchanged).toBe(true);
    expect(c.shortened).toEqual(["Anmeldung (A4 Poster)"]);
  });

  it("ohne Job: Fakten einzeln aus den geschützten Feldern", () => {
    expect(facts).toMatchObject({ date: "17. Dezember", "date-2": "16 Uhr", place: "Innenhof Haus B", cta: "10. Dezember", contact: "214" });
  });

  it("Kürzung auf beiden Seiten: Fakt bleibt, nichts fehlt", () => {
    const short = "Anmelden bis 10.12.";
    const d = applyChanges(base, [
      { kind: "layer", pageId: "poster", layerId: "p-cta", before: { override: null }, after: { override: short } },
      { kind: "layer", pageId: "story", layerId: "s-cta", before: { override: null }, after: { override: short } },
    ] as never);
    const c = contentCheck(base, d, facts);
    expect(c.missing).toEqual([]);
    expect(c.shortened).toHaveLength(2);
  });

  it("„Nur hier“-Text mit anderem Datum ist eine Änderung, keine Kürzung", () => {
    const d = applyChanges(base, [{ kind: "layer", pageId: "poster", layerId: "p-cta", before: { override: null }, after: { override: "Anmelden bis 11.12." } }] as never);
    const c = contentCheck(base, d, facts);
    expect(c.unchanged).toBe(false);
    expect(c.changed).toEqual(["Anmeldung (A4 Poster)"]);
    expect(c.shortened).toEqual([]);
  });

  it("geänderter geschützter Inhalt wird genannt", () => {
    const d: Design = { ...base, content: { ...base.content, place: { ...base.content.place, value: "Kantine" } } };
    const c = contentCheck(base, d, facts);
    expect(c.unchanged).toBe(false);
    expect(c.changed).toEqual(["Ort"]);
  });
});

describe("Fakt bewusst geändert (Stresstest FigJam 11: Ort ändern)", () => {
  const facts = { date: "Do, 17. Dezember · ab 16 Uhr", place: "Innenhof Haus B", deadline: "10. Dezember", contact: "Mara Kühn · Durchwahl 214" };
  const change = contentChange(base, "place", { value: "Innenhof Haus C" });
  const d = applyChanges(base, [change]);
  const entry = (source: HistoryEntry["source"], undone = false): HistoryEntry => ({ id: "h1", label: "Text „Ort“ geändert", source, at: 0, changes: [change], undone });

  it("von der Person geändert: kein Block, ein Hinweis, Export nicht gesperrt", () => {
    const c = consentedFacts(base, d, [entry("user")], facts);
    expect(c.facts).not.toHaveProperty("place");
    expect(c.hints.map((h) => [h.severity, h.title])).toEqual([["hint", "Ort von dir geändert"]]);
    expect(checkFacts(d, c.facts).filter((i) => i.severity === "block")).toEqual([]);
    const content = contentCheck(base, d, c.facts);
    expect(content.missing).toEqual([]);
    expect(content.changed).toEqual(["Ort"]);
  });

  it("von der KI oder rückgängig gemacht: bleibt ein Block", () => {
    for (const h of [entry("ai"), entry("user", true)]) {
      const c = consentedFacts(base, d, [h], facts);
      expect(c.hints).toEqual([]);
      expect(checkFacts(d, c.facts).find((i) => i.key === "facts:place")?.title).toBe("Fakt fehlt: Ort");
    }
  });
});
