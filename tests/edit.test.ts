import { describe, expect, it } from "vitest";
import { weihnachtsmarkt as base } from "@/data/designs/weihnachtsmarkt";
import { getBrandKit } from "@/design-system/kits";
import { applyChanges, undoEntry, type HistoryEntry } from "@/contract/changes";
import { mockEdit, toChanges, type EditOutput } from "@/design-space/ai/edit";

const kit = getBrandKit("nordlicht");
const empty = { x: null, y: null, w: null, h: null, hidden: null, color: null, background: null, size: null, weight: null, uppercase: null, align: null, assetId: null };
const out = (p: Partial<EditOutput>): EditOutput => ({ label: "t", summary: "s", pageBackground: [], layerOps: [], contentOps: [], declined: [], ...p });
const factId = Object.values(base.content).find((f) => f.protected)!.id;
const freeId = Object.values(base.content).find((f) => !f.protected)!.id;
const imageLayer = (d = base, page = "poster") => d.pages.find((p) => p.id === page)!.layers.find((l) => l.type === "image")!;

describe("KI-Edits", () => {
  it("hat auf jeder Seite einen (ggf. leeren, ausgeblendeten) Bildplatz", () => {
    for (const p of base.pages) expect(p.layers.some((l) => l.type === "image")).toBe(true);
  });

  it("ändert keine geschützten Fakten, freie Texte schon", () => {
    const r = toChanges(base, kit, out({ contentOps: [{ contentId: factId, value: "erfunden" }, { contentId: freeId, value: "Neu" }] }), { instruction: "x" });
    expect(r.changes).toHaveLength(1);
    expect(r.declined.join(" ")).toMatch(/geschützter Fakt/);
    expect(applyChanges(base, r.changes).content[factId].value).toBe(base.content[factId].value);
  });

  it("lehnt Farben außerhalb des Design Systems ab", () => {
    const r = toChanges(base, kit, out({ layerOps: [{ ...empty, pageId: "poster", layerId: "p-headline", color: "#FF7A00" }] }), { instruction: "orange" });
    expect(r.changes).toHaveLength(0);
    expect(r.declined[0]).toMatch(/nicht im Design System/);
  });

  it("nimmt nur freigegebene Assets mit Bild", () => {
    const img = imageLayer();
    const op = (assetId: string) => out({ layerOps: [{ ...empty, pageId: "poster", layerId: img.id, hidden: false, assetId }] });
    expect(toChanges(base, kit, op("becher-lime"), { instruction: "x" }).declined.join(" ")).toMatch(/nicht freigegeben/);
    expect(toChanges(base, kit, op("becher-blau"), { instruction: "x" }).declined.join(" ")).toMatch(/noch kein Bild/);
    expect(toChanges(base, kit, op("gibt-es-nicht"), { instruction: "x" }).declined.join(" ")).toMatch(/gibt es im Design System nicht/);
  });

  it("Testmodus: Hintergrund Blau wird ein einzelner, prüfbarer Schritt", () => {
    const r = toChanges(base, kit, mockEdit(base, kit, { instruction: "Hintergrund in Blau" }), { instruction: "x" });
    expect(applyChanges(base, r.changes).pages.every((p) => p.background === "brand.primary")).toBe(true);
  });

  it("KI-Schritt und Hintergrund sind einzeln rückgängig, spätere Edits bleiben", () => {
    const ai = toChanges(base, kit, out({ pageBackground: [{ pageId: "poster", color: "brand.primary" }], layerOps: [{ ...empty, pageId: "poster", layerId: "p-headline", size: 40 }] }), { instruction: "x" });
    const later = toChanges(base, kit, out({ layerOps: [{ ...empty, pageId: "poster", layerId: "p-headline", weight: 700 }] }), { instruction: "y" });
    let d = applyChanges(applyChanges(base, ai.changes), later.changes);
    const history: HistoryEntry[] = [
      { id: "a", label: "ai", source: "ai", at: 0, changes: ai.changes, undone: false },
      { id: "b", label: "later", source: "user", at: 1, changes: later.changes, undone: false },
    ];
    expect(d.pages[0].background).toBe("brand.primary");
    d = undoEntry(d, history, "a").design;
    expect(d.pages[0].background).toBe(base.pages[0].background);
    // Stil wurde später erneut angefasst: bleibt stehen
    const h = d.pages[0].layers.find((l) => l.id === "p-headline")!;
    expect(h.type === "text" && h.style.weight).toBe(700);
  });
});
