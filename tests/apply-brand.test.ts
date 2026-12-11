import { describe, expect, it } from "vitest";
import { resolveColor } from "@/contract/brand-kit";
import { applyChanges, applyTextSafe, diffTexts, undoEntry, type HistoryEntry } from "@/contract/changes";
import type { Design } from "@/contract/design";
import { brandChanges, planBrandApply } from "@/design-system/apply-brand";
import { getBrandKit } from "@/design-system/kits";
import { buildDesign } from "@/design-system/skills";

const neutral = getBrandKit("neutral");
const nordlicht = getBrandKit("nordlicht");
const slots = {
  eyebrow: "Team Einkauf lädt ein",
  headline: "Weihnachts|markt",
  date: "Fr, 18. Dezember · ab 17 Uhr",
  place: "Kantine",
  cta: "Anmelden bis 11. Dezember →",
  contact: "Fragen? Ali Demir · Durchwahl 300",
};
const plain = (visual: { kind: "shape" } | { kind: "image"; src: string; assetRef?: string }) =>
  buildDesign({ id: "t", title: "Test", kit: neutral, formats: ["poster-a4", "story-9x16"], slots, choices: { background: "navy", visual } });
const all = { colors: true, logo: true };
const logo = (d: Design) => d.pages[0].layers.find((l) => l.type === "logo")!;

describe("Marke anwenden (Screen I)", () => {
  it("ohne Design System gibt es einen ausgeblendeten Logo-Platz", () => {
    expect(logo(plain({ kind: "shape" })).hidden).toBe(true);
  });

  it("plant Farben und Logo, Schrift bleibt gleich", () => {
    const plan = planBrandApply(plain({ kind: "shape" }), nordlicht);
    const colors = plan.groups.find((g) => g.id === "colors")!;
    expect(colors.count).toBeGreaterThan(0);
    expect(colors.swatches).toContainEqual({ from: neutral.colors.navy, to: nordlicht.colors.navy });
    expect(plan.groups.find((g) => g.id === "logo")).toMatchObject({ available: true, count: 1 });
    expect(plan.keeps.join(" ")).toMatch(/Schrift bleibt/);
  });

  it("alle übernehmen: Design System gewechselt, Logo sichtbar, Inhalt unverändert", () => {
    const d = plain({ kind: "shape" });
    const changes = brandChanges(d, planBrandApply(d, nordlicht), { groups: all, keep: [] });
    expect(() => applyTextSafe(d, changes)).not.toThrow();
    const after = applyChanges(d, changes);
    expect(after.brandKit).toBe("nordlicht");
    expect(logo(after).hidden).toBe(false);
    expect(diffTexts(d, after)).toEqual([]);
  });

  it("ein Schritt im Verlauf: rückgängig gibt das Original zurück", () => {
    const d = plain({ kind: "shape" });
    const changes = brandChanges(d, planBrandApply(d, nordlicht), { groups: all, keep: [] });
    const history: HistoryEntry[] = [{ id: "b", label: "Marke angewendet", source: "user", at: 0, changes, undone: false }];
    expect(undoEntry(applyChanges(d, changes), history, "b").design).toEqual(d);
  });

  it("nur Logo: Farben bleiben sichtbar gleich (als Hex festgehalten)", () => {
    const d = plain({ kind: "shape" });
    const after = applyChanges(d, brandChanges(d, planBrandApply(d, nordlicht), { groups: { colors: false, logo: true }, keep: [] }));
    expect(after.brandKit).toBe("nordlicht");
    expect(logo(after).hidden).toBe(false);
    d.pages.forEach((p, i) => expect(resolveColor(nordlicht, after.pages[i].background)).toBe(resolveColor(neutral, p.background)));
  });

  it("nur Farben: Logo bleibt aus", () => {
    const d = plain({ kind: "shape" });
    const after = applyChanges(d, brandChanges(d, planBrandApply(d, nordlicht), { groups: { colors: true, logo: false }, keep: [] }));
    expect(after.brandKit).toBe("nordlicht");
    expect(logo(after).hidden).toBe(true);
  });

  it("nichts gewählt: keine Änderung", () => {
    const d = plain({ kind: "shape" });
    expect(brandChanges(d, planBrandApply(d, nordlicht), { groups: { colors: false, logo: false }, keep: [] })).toEqual([]);
  });

  it("fremde Bilder werden vorerst ausgeblendet, „Behalten“ lässt sie stehen", () => {
    const d = plain({ kind: "image", src: "https://v3b.fal.media/files/x.png" });
    const plan = planBrandApply(d, nordlicht);
    expect(plan.open).toHaveLength(2);
    expect(plan.open[0].detail).toMatch(/Ohne Nordlicht erzeugt/);
    const hidden = applyChanges(d, brandChanges(d, plan, { groups: all, keep: [] }));
    expect(hidden.pages[0].layers.find((l) => l.type === "image")!.hidden).toBe(true);
    const kept = applyChanges(d, brandChanges(d, plan, { groups: all, keep: [plan.open[0].key] }));
    expect(kept.pages[0].layers.find((l) => l.type === "image")!.hidden).toBe(false);
  });

  it("fremde Hex-Farben gehen auf das nächste Token, Weiß mit Transparenz bleibt", () => {
    const d = plain({ kind: "shape" });
    const orange = { ...d, pages: d.pages.map((p, i) => (i ? p : { ...p, background: "#FF7A00" })) };
    const after = applyChanges(orange, brandChanges(orange, planBrandApply(orange, nordlicht), { groups: all, keep: [] }));
    expect(after.pages[0].background.startsWith("brand.")).toBe(true);
    const contact = after.pages[0].layers.find((l) => l.id === "p-contact")!;
    expect(contact.type === "text" && contact.style.color).toBe("#FFFFFFCC");
  });
});
