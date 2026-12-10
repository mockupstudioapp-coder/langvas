import { describe, expect, it } from "vitest";
import { sommerfest } from "@/data/designs/sommerfest";
import { getBrandKit } from "@/data/brand-kits";
import {
  applyChanges, applyRespectingProtection, applyTextSafe, contentChange, ContentGuardError, diffTexts,
  layerChange, undoEntry, type HistoryEntry,
} from "@/lib/design/ops";
import { DesignSchema, isShared, textOf, type TextLayer } from "@/lib/design/schema";
import { lintDesign } from "@/lib/lint/lint";

const entry = (id: string, changes: HistoryEntry["changes"]): HistoryEntry => ({ id, label: id, source: "user", at: 0, changes, undone: false });
const layer = (d = sommerfest, page = "poster", id = "p-headline") =>
  d.pages.find((p) => p.id === page)!.layers.find((l) => l.id === id)! as TextLayer;

describe("Design-JSON", () => {
  it("Sommerfest-Design ist gültig und teilt die Headline zwischen Poster und Story", () => {
    expect(() => DesignSchema.parse(sommerfest)).not.toThrow();
    expect(isShared(sommerfest, layer())).toBe(true);
  });

  it("Geteilter Inhalt ändert sich in allen Formaten, 'Nur hier' entkoppelt", () => {
    const d1 = applyChanges(sommerfest, [contentChange(sommerfest, "headline", { value: "Fest" })]);
    expect(textOf(d1, layer(d1))).toBe("Fest");
    expect(textOf(d1, layer(d1, "story", "s-headline"))).toBe("Fest");
    const d2 = applyChanges(d1, [layerChange(d1, "poster", "p-headline", { override: "Nur Poster" })]);
    expect(textOf(d2, layer(d2))).toBe("Nur Poster");
    expect(textOf(d2, layer(d2, "story", "s-headline"))).toBe("Fest");
  });
});

describe("Verlauf: einzeln rückgängig", () => {
  it("nimmt nur den gewählten Schritt zurück, spätere bleiben", () => {
    const a = layerChange(sommerfest, "poster", "p-date", { y: 600, pinned: true });
    const d1 = applyChanges(sommerfest, [a]);
    const b = contentChange(d1, "headline", { value: "Fest" });
    const d2 = applyChanges(d1, [b]);
    const hist = [entry("a", [a]), entry("b", [b])];
    const r = undoEntry(d2, hist, "a");
    expect(layer(r.design, "poster", "p-date").y).toBe(572);
    expect(r.design.content.headline.value).toBe("Fest");
    expect(r.history.find((h) => h.id === "a")!.undone).toBe(true);
  });

  it("lässt Felder stehen, die ein späterer Schritt erneut geändert hat", () => {
    const a = layerChange(sommerfest, "poster", "p-date", { y: 600 });
    const d1 = applyChanges(sommerfest, [a]);
    const b = layerChange(d1, "poster", "p-date", { y: 650 });
    const d2 = applyChanges(d1, [b]);
    const r = undoEntry(d2, [entry("a", [a]), entry("b", [b])], "a");
    expect(layer(r.design, "poster", "p-date").y).toBe(650);
    expect(r.skipped.length).toBe(1);
  });
});

describe("Inhaltsschutz", () => {
  it("Auto-Fix darf nie Text ändern", () => {
    const style = { ...layer().style, size: 90 };
    expect(() => applyTextSafe(sommerfest, [layerChange(sommerfest, "poster", "p-headline", { style })])).not.toThrow();
    expect(() => applyTextSafe(sommerfest, [contentChange(sommerfest, "headline", { value: "x" })])).toThrow(ContentGuardError);
    expect(() => applyTextSafe(sommerfest, [layerChange(sommerfest, "poster", "p-headline", { override: "x" })])).toThrow(ContentGuardError);
  });

  it("KI darf freie Texte ändern, geschützte nie", () => {
    expect(() => applyRespectingProtection(sommerfest, [contentChange(sommerfest, "headline", { value: "Fest" })])).not.toThrow();
    expect(() => applyRespectingProtection(sommerfest, [contentChange(sommerfest, "cta", { value: "Anmelden" })])).toThrow(ContentGuardError);
  });

  it("diffTexts erkennt unveränderten Inhalt", () => {
    const d = applyChanges(sommerfest, [layerChange(sommerfest, "story", "s-headline", { x: 100 })]);
    expect(diffTexts(sommerfest, d)).toEqual([]);
  });
});

describe("Linter", () => {
  const kit = getBrandKit("nordlicht");
  it("meldet Textüberlauf mit Fix, der nur die Schriftgröße ändert", () => {
    const issues = lintDesign(sommerfest, kit, {
      story: { "s-headline": { contentW: 916, contentH: 300, boxW: 900, boxH: 440, ink: null } },
    });
    const overflow = issues.find((i) => i.ruleId === "text-overflow")!;
    expect(overflow.severity).toBe("block");
    expect(() => applyTextSafe(sommerfest, overflow.fix!.changes)).not.toThrow();
  });

  it("meldet Safe-Zone-Verletzung auf der Story, nicht auf dem Poster", () => {
    const issues = lintDesign(sommerfest, kit, {
      story: { "s-headline": { contentW: 900, contentH: 300, boxW: 900, boxH: 440, ink: { x: 90, y: 640, w: 930, h: 300 } } },
      poster: { "p-headline": { contentW: 520, contentH: 200, boxW: 520, boxH: 230, ink: { x: 44, y: 262, w: 580, h: 200 } } },
    });
    expect(issues.filter((i) => i.ruleId === "safe-zone").map((i) => i.pageId)).toEqual(["story"]);
  });

  it("Kontrast: Blau auf Blau wird blockiert", () => {
    const d = applyChanges(sommerfest, [layerChange(sommerfest, "poster", "p-place", { style: { ...layer(sommerfest, "poster", "p-place").style, color: "brand.primary" } })]);
    expect(lintDesign(d, kit, {}).some((i) => i.ruleId === "contrast" && i.layerId === "p-place")).toBe(true);
  });
});
