import { describe, expect, it } from "vitest";
import { analyzeComposition, compositionInput } from "@/headless/composition";

const pages = [
  { id: "p", name: "Current", frames: ["a","b","c"].map(id => ({ id, name: "Mail" })) },
  { id: "q", name: "Archive", frames: [{ id: "x", name: "Final" }] },
  { id: "g", name: "Brand guide", frames: [{ id: "guide", name: "Colors" }] },
];
const shape = (layerId: string, extra = {}) => ({ layerId, x: 0, y: 0, width: 100, height: 100, role: "product", ...extra });
const layout = (frameId: string, layers: unknown[], extra = {}) => ({ frameId, layers, width: 100, height: 100, context: "mail", ...extra });
function analyze(layouts: unknown[], notes: unknown[] = []) {
  return analyzeComposition(compositionInput.parse({ pages, layouts, notes }));
}

describe("Farbrollen und Komposition", () => {
  it("verknüpft kleine Akzente mit der echten Unterlage und zählt gemeinsame Vorlagen je Kontext", () => {
    const rows = ["a","b","c"].map(id => layout(id, [
      shape(id, { role: "surface", fill: "#ffaa00" }),
      shape(id+"1", { role: "button", fill: "#112233", width: 20, height: 10, originId: "primary", on: id }),
      shape(id+"2", { role: "label", fill: "#FFFFFF", stroke: "#112233", width: 10, height: 6, on: id+"1" }),
    ], { context: id === "c" ? "seasonal" : "mail", groundId: id }));
    const r = analyze(rows);
    expect(r.profiles).toHaveLength(6);
    expect(r.profiles[1]).toMatchObject({ instances: 2, independentSources: 1, boxAreaPct: { max: 2 } });
    expect(r.profiles[2].pairs[0]).toMatchObject({ fill: "#FFFFFF", surface: "#112233", surfaceRole: "button" });
    expect(r.colors[1]).toMatchObject({ fills: ["button"], strokes: ["label"] });
    expect(r.layouts[0].overlapCount).toBe(0);
  });

  it("misst beschnittene Boxen und hält gleiche und verschiedene Varianten auseinander", () => {
    const r = analyze([layout("a", [
      shape("1", { x: -40, variant: "A" }), shape("2", { x: 30, variant: "A", rotation: -12 }),
      shape("3", { x: 60, variant: "B" }), shape("4", { x: 100 }),
    ])]);
    const l = r.layouts[0];
    expect(l.outside).toEqual(["4"]);
    expect(l.samples[0]).toMatchObject({ clipped: true, boxAreaPct: 60, centerXPct: 30 });
    expect(l.overlaps[0]).toEqual({ back: "1", front: "2", backPct: 50, frontPct: 42.86 });
    expect(l.relations[0]).toMatchObject({ variant: "same", pairs: 1, intersecting: 1, minBackPct: 50 });
    expect(l.relations[1]).toMatchObject({ variant: "different", pairs: 2, intersecting: 1, maxBackPct: 57.14 });
    expect(r.colors).toEqual([]);
  });

  it("trennt provisorische Quellen von realen Anwendungen und ignoriert Altstände", () => {
    const evidence = { frameId: "guide", layerId: "n", kind: "provisional", evidence: "Noch offen" };
    const r = analyze([layout("a", [shape("1")]),layout("x", [shape("2", { fill: "#ff0000" })])],
      [evidence, { ...evidence, frameId: "a", layerId: "u" }]);
    expect(r.notes).toEqual([evidence]);
    expect(r.excluded).toHaveLength(2);
    expect(r.colors).toEqual([]);
  });

  it("verwirft mehrdeutige oder unmögliche Zuordnungen", () => {
    expect(() => analyze([layout("x1", [shape("1")])])).toThrow("Unbekannter");
    expect(() => analyze([layout("a", [shape("1"),shape("1")])])).toThrow("mehrfach");
    expect(() => analyze([layout("a", [shape("1", { on: "2" }),shape("2")])])).toThrow("Unterlage");
    expect(() => analyze([layout("a", [shape("1", { width: 20 }),shape("2", { on: "1" })])])).toThrow("Unterlage");
    expect(() => analyze([layout("a", [shape("1")], { groundId: "wrong" })])).toThrow("Grundfläche");
  });

  it("begrenzt lange Paarlisten, ohne Häufigkeiten abzuschneiden", () => {
    const l = analyze([layout("a", Array.from({length: 15}, (_,i) => shape(String(i), { variant: "A" })))]).layouts[0];
    expect(l.truncated).toBe(true);
    expect(l.overlaps).toHaveLength(80);
    expect(l.relations[0].intersecting).toBe(105);
  });
});
