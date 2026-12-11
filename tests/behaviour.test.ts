import { describe, expect, it } from "vitest";
import { applyChanges, applyTextSafe, ContentGuardError, contentChange, layerChange, textSnapshot, undoEntry, type Change, type HistoryEntry } from "@/contract/changes";
import { textOf, type Design, type ImageLayer, type Layer, type Measurements, type TextLayer } from "@/contract/design";
import { brandChanges, planBrandApply } from "@/design-system/apply-brand";
import { getBrandKit } from "@/design-system/kits";
import { lintDesign } from "@/design-system/lint/lint";
import { buildDesign } from "@/design-system/skills";
import { toChanges, type EditOutput } from "@/design-space/ai/edit";
import { cropChange, swapImageChanges } from "@/design-space/image-ops";
import { reducer, initialState } from "@/design-space/editor/store";
import { contentCheck, factsFromDesign } from "@/design-space/review/content-check";

/**
 * FigJam „Langvas Infra“, Abschnitt 13 „Verhaltensbeispiele: Poster und Story“.
 * Jede Zeile der Tabelle ist hier ein Test: Aktion → erwartetes Verhalten auf Poster und Story.
 * Gemessen wird wie im Editor (Messwerte je Ebene), nur ohne Browser.
 */

const nordlicht = getBrandKit("nordlicht");
const neutral = getBrandKit("neutral");
const slots = {
  eyebrow: "Nordlicht Team lädt ein",
  headline: "Weihnachts|markt",
  date: "Do, 17. Dezember · ab 16 Uhr",
  place: "Innenhof Haus B",
  program: "Glühwein · Waffeln · Wichteln · Chor um 18 Uhr",
  cta: "Jetzt anmelden bis 10. Dezember →",
  contact: "Fragen? Mara Kühn · Durchwahl 214",
};
const photo = { kind: "image" as const, src: "https://example.test/innenhof.jpg", assetRef: null, alt: "Innenhof" };
const make = (kit = nordlicht, visual: { kind: "shape" } | typeof photo = photo): Design =>
  buildDesign({ id: "job_behaviour", title: "Weihnachtsmarkt", kit, formats: ["poster-a4", "story-9x16"], slots, choices: { background: "navy", visual } });
const base = make();

const L = (d: Design, page: string, id: string) => d.pages.find((p) => p.id === page)!.layers.find((l) => l.id === id)! as Layer;
const T = (d: Design, page: string, id: string) => L(d, page, id) as TextLayer;
const I = (d: Design, page: string, id: string) => L(d, page, id) as ImageLayer;
const shown = (d: Design, page: string, id: string) => textOf(d, T(d, page, id)).replaceAll("­", "");
const entry = (id: string, changes: Change[], source: HistoryEntry["source"] = "user"): HistoryEntry => ({ id, label: id, source, at: 0, changes, undone: false });
/** Messwert: Inhalt passt genau, außer `extraH` (zu hoch) für diese Ebene. */
const fits = (l: TextLayer, extraH = 0) => ({ contentW: l.w, contentH: l.h + extraH, boxW: l.w, boxH: l.h, ink: null });

describe("FigJam 13: Verhaltensbeispiele Poster und Story", () => {
  it("1 · Ort ändern: Poster geändert, Story ändert sich mit (geteiltes Feld)", () => {
    const d = applyChanges(base, [contentChange(base, "place", { value: "Kantine" })]);
    expect(shown(d, "poster", "p-place")).toBe("Kantine");
    expect(shown(d, "story", "s-place")).toBe("Kantine");
  });

  it("2 · Ort ändern mit „nur hier“: Poster geändert, Story behält den alten Wert", () => {
    const d = applyChanges(base, [layerChange(base, "poster", "p-place", { override: "Kantine" })]);
    expect(shown(d, "poster", "p-place")).toBe("Kantine");
    expect(shown(d, "story", "s-place")).toBe("Innenhof Haus B");
    expect(d.content.place.value).toBe("Innenhof Haus B");
  });

  it("3 · Textblock verschieben: Poster verschoben und als bewusst markiert, Story unverändert", () => {
    const before = L(base, "story", "s-date");
    const d = applyChanges(base, [layerChange(base, "poster", "p-date", { x: 60, y: 590, pinned: true })]);
    expect(L(d, "poster", "p-date")).toMatchObject({ x: 60, y: 590, pinned: true });
    expect(L(d, "story", "s-date")).toEqual(before);
  });

  describe("4 · Headline wird zweizeilig", () => {
    // Mit Bild oben rechts ist über der Headline kein Platz: Der Rahmen wächst nach unten.
    const d = applyChanges(base, [contentChange(base, "headline", { value: "Weihnachts\u00admarkt am Werk" })]);
    const m = (design: Design): Measurements => ({
      poster: { "p-headline": fits(T(design, "poster", "p-headline"), 60) },
      story: { "s-headline": fits(T(design, "story", "s-headline"), 140) },
    });
    const flowFix = (design: Design, page: string) => lintDesign(design, nordlicht, m(design)).find((i) => i.ruleId === "text-overflow" && i.pageId === page)!.fix!;

    it("Poster: Datum rückt nach, Weißraum über der Anmeldung fängt auf, Schrift bleibt", () => {
      const fix = flowFix(d, "poster");
      expect(fix.follows).toBe(true);
      expect(fix.label).toBe("Headline höher, Datum, Ort, Programm rücken nach");
      const after = applyChanges(d, fix.changes);
      const shift = L(after, "poster", "p-date").y - L(d, "poster", "p-date").y;
      expect(shift).toBeGreaterThan(0);
      for (const id of ["p-place", "p-program"]) expect(L(after, "poster", id).y - L(d, "poster", id).y).toBe(shift);
      for (const id of ["p-cta", "p-contact", "p-logo"]) expect(L(after, "poster", id).y).toBe(L(d, "poster", id).y);
      // Abstand Headline → Linie bleibt mindestens 16 pt
      const h = L(after, "poster", "p-headline");
      expect(L(after, "poster", "p-rule").y - (h.y + h.h)).toBeGreaterThanOrEqual(16 - 0.5);
      expect(T(after, "poster", "p-headline").style.size).toBe(T(d, "poster", "p-headline").style.size);
      expect(textSnapshot(after)).toEqual(textSnapshot(d));
    });

    it("Poster: bewusst platziertes Datum bleibt stehen", () => {
      const pinned = applyChanges(d, [layerChange(d, "poster", "p-date", { pinned: true })]);
      const fix = flowFix(pinned, "poster");
      const after = applyChanges(pinned, fix.changes);
      expect(L(after, "poster", "p-date").y).toBe(L(d, "poster", "p-date").y);
      expect(L(after, "poster", "p-headline").h).toBeGreaterThan(L(d, "poster", "p-headline").h);
    });

    it("Story: Headline ändert sich mit, das Story-Layout rückt eigenständig nach", () => {
      expect(shown(d, "story", "s-headline")).toBe("Weihnachtsmarkt am Werk");
      // Ohne Bild ist unter Absender und Kreis Platz: Die Headline wächst nach oben, die Fakten bleiben
      const noImage = applyChanges(make(nordlicht, { kind: "shape" } as never), [contentChange(base, "headline", { value: "Weihnachts\u00admarkt am Werk" })]);
      const ms = { story: { "s-headline": fits(T(noImage, "story", "s-headline"), 100) } };
      const fix = lintDesign(noImage, nordlicht, ms).find((i) => i.ruleId === "text-overflow" && i.pageId === "story")!.fix!;
      expect(fix.label).toBe("Headline: Rahmen wächst nach oben");
      expect(fix.changes.every((c) => c.kind === "layer" && c.pageId === "story")).toBe(true);
      const after = applyChanges(noImage, fix.changes);
      const h = L(after, "story", "s-headline");
      const was = L(noImage, "story", "s-headline");
      expect(h.y + h.h).toBe(was.y + was.h);
      // nicht in den Lime-Kreis hinein (weiß auf Lime wäre unlesbar)
      const circle = L(noImage, "story", "s-circle");
      expect(h.y).toBeGreaterThanOrEqual(circle.y + circle.h);
      expect(L(after, "story", "s-date").y).toBe(L(noImage, "story", "s-date").y);
      // Mit Bild oben rechts ist oben kein Platz: Die Story wächst nach unten in ihren eigenen Weißraum,
      // das Datum bleibt, solange der Mindestabstand reicht. Das Poster ist davon unberührt.
      const withImage = flowFix(d, "story");
      expect(withImage.label).toBe("Headline: Rahmen höher");
      const after2 = applyChanges(d, withImage.changes);
      expect(L(after2, "story", "s-date").y).toBe(L(d, "story", "s-date").y);
      const h2 = L(after2, "story", "s-headline");
      expect(L(after2, "story", "s-date").y - (h2.y + h2.h)).toBeGreaterThanOrEqual(40 - 0.5);
    });

    it("Editor: das Nachrücken gehört zum selben Verlaufsschritt wie die Textänderung", () => {
      let s = initialState(base);
      s = reducer(s, { type: "commit", label: "Text „Headline“ geändert", changes: [contentChange(base, "headline", { value: "Weihnachts\u00admarkt am Werk" })] });
      const id = s.history[0].id;
      s = reducer(s, { type: "amend", id, note: "Layout rückt nach", changes: flowFix(s.design, "poster").changes });
      expect(s.history).toHaveLength(1);
      expect(s.history[0].label).toBe("Text „Headline“ geändert · Layout rückt nach");
      s = reducer(s, { type: "undoEntry", id });
      expect(s.design).toEqual(base);
    });

    it("passt es nicht mehr auf die Seite, greift die nächste Variante (kleiner)", () => {
      const big = { poster: { "p-headline": fits(T(d, "poster", "p-headline"), 120) } };
      const fix = lintDesign(d, nordlicht, big).find((i) => i.ruleId === "text-overflow" && i.pageId === "poster")!.fix!;
      expect(fix.label).toMatch(/^Schrift/);
    });
  });

  it("5 · Bild tauschen: neues Bild auf Poster und Story, jede Seite mit dem Zuschnitt ihres Archetyps", () => {
    const cropped = applyChanges(base, [cropChange(base, "story", "s-visual", { x: 0.2, y: 0.7, zoom: 1.6 })]);
    const changes = swapImageChanges(cropped, "poster", "p-visual", { src: "https://example.test/kantine.jpg", alt: "Kantine", fit: "cover" });
    expect(changes).toHaveLength(2);
    const d = applyChanges(cropped, changes);
    for (const [page, id] of [["poster", "p-visual"], ["story", "s-visual"]]) {
      expect(I(d, page, id)).toMatchObject({ src: "https://example.test/kantine.jpg", crop: null, hidden: false, fit: "cover" });
    }
    // Größe und Lage bleiben je Format, wie im Archetyp
    expect(I(d, "story", "s-visual")).toMatchObject({ x: I(base, "story", "s-visual").x, w: I(base, "story", "s-visual").w });
  });

  it("5b · KI tauscht das Bild auf einer Seite: die anderen Formate ziehen im selben Schritt mit", () => {
    const kit = structuredClone(nordlicht);
    kit.assets.photos[1].src = "https://example.test/innenhof-winter.jpg";
    const out: EditOutput = {
      label: "Innenhof-Foto", summary: "s", pageBackground: [], contentOps: [], declined: [],
      layerOps: [{ pageId: "poster", layerId: "p-visual", assetId: kit.assets.photos[1].id, x: null, y: null, w: null, h: null, hidden: false, color: null, background: null, size: null, weight: null, uppercase: null, align: null }],
    };
    const r = toChanges(base, kit, out, { instruction: "nimm das Innenhof-Foto" });
    const d = applyChanges(base, r.changes);
    expect(I(d, "story", "s-visual").src).toBe("https://example.test/innenhof-winter.jpg");
    expect(I(d, "story", "s-visual").assetRef).toBe(kit.assets.photos[1].id);
  });

  it("6 · Bild zuschneiden: neuer Ausschnitt auf dem Poster, Story unverändert", () => {
    const d = applyChanges(base, [cropChange(base, "poster", "p-visual", { x: 0.3, y: 0.4, zoom: 1.5 })]);
    expect(I(d, "poster", "p-visual").crop).toEqual({ x: 0.3, y: 0.4, zoom: 1.5 });
    expect(I(d, "story", "s-visual")).toEqual(I(base, "story", "s-visual"));
    // Zurück auf Mitte ohne Zoom heißt: wieder der Zuschnitt des Archetyps
    expect(I(applyChanges(d, [cropChange(d, "poster", "p-visual", { x: 0.5, y: 0.5, zoom: 1 })]), "poster", "p-visual").crop).toBeNull();
  });

  const shorter: EditOutput = { label: "Headline kürzer", summary: "s", pageBackground: [], layerOps: [], declined: [], contentOps: [{ contentId: "headline", value: "Markt" }] };

  it("7 · KI: „Headline kürzer“: neue Headline als eigener Verlaufsschritt, Story ändert sich im selben Schritt", () => {
    const r = toChanges(base, nordlicht, shorter, { instruction: "Headline kürzer" });
    let s = initialState(base);
    s = reducer(s, { type: "commit", label: r.label, source: "ai", changes: r.changes });
    expect(s.history).toHaveLength(1);
    expect(s.history[0].source).toBe("ai");
    expect(shown(s.design, "poster", "p-headline")).toBe("Markt");
    expect(shown(s.design, "story", "s-headline")).toBe("Markt");
  });

  it("8 · Diesen KI-Schritt zurücknehmen, nach 2 manuellen Edits: Headline wie vorher, die Verschiebungen bleiben", () => {
    const ai = toChanges(base, nordlicht, shorter, { instruction: "Headline kürzer" }).changes;
    const d1 = applyChanges(base, ai);
    const move1 = [layerChange(d1, "poster", "p-eyebrow", { x: 60, pinned: true })];
    const d2 = applyChanges(d1, move1);
    const move2 = [layerChange(d2, "story", "s-date", { y: 1320, pinned: true })];
    const d3 = applyChanges(d2, move2);
    const history = [entry("ai", ai, "ai"), entry("m1", move1), entry("m2", move2)];
    const r = undoEntry(d3, history, "ai");
    expect(shown(r.design, "poster", "p-headline")).toBe("Weihnachtsmarkt");
    expect(shown(r.design, "story", "s-headline")).toBe("Weihnachtsmarkt");
    expect(L(r.design, "poster", "p-eyebrow").x).toBe(60);
    expect(L(r.design, "story", "s-date").y).toBe(1320);
    expect(r.skipped).toEqual([]);
  });

  it("9 · Headline aus der Safe Zone ziehen: Hinweis an der Kante mit Fix-Vorschlag auf dem Poster, Story unverändert", () => {
    const h = T(base, "poster", "p-headline");
    const d = applyChanges(base, [layerChange(base, "poster", "p-headline", { x: 80, pinned: true })]);
    // Gemessene Druckfläche: rechts über den 5-mm-Sicherheitsabstand hinaus
    const ink = { x: 80, y: h.y + 40, w: 520, h: 190 };
    const story = { "s-headline": fits(T(d, "story", "s-headline")) };
    const issues = lintDesign(d, nordlicht, { poster: { "p-headline": { ...fits(h), ink } }, story });
    const sz = issues.filter((i) => i.ruleId === "safe-zone" && i.pageId === "poster");
    expect(sz.map((i) => i.layerId)).toEqual(["p-headline"]);
    // Story: dieselben Meldungen wie vorher, nichts Neues durch die Änderung am Poster
    const storyKeys = (list: typeof issues) => list.filter((i) => i.pageId === "story").map((i) => i.key);
    expect(storyKeys(issues)).toEqual(storyKeys(lintDesign(base, nordlicht, { story })));
    expect(sz[0].severity).toBe("hint");
    expect(sz[0].fix?.label).toBe("In Safe Zone verschieben");
    const fixed = applyChanges(d, sz[0].fix!.changes);
    const right = fixed.pages[0].width - fixed.pages[0].safeZone!.right;
    expect(L(fixed, "poster", "p-headline").x + 520).toBeLessThanOrEqual(right + 0.5);
    expect(L(fixed, "story", "s-headline")).toEqual(L(base, "story", "s-headline"));
  });

  it("10 · Marke anwenden: „Inhalt unverändert“, alle Inhaltsfelder gleich, Ansprechpartner steht drin", () => {
    const plain = make(neutral, { kind: "shape" } as never);
    const plan = planBrandApply(plain, nordlicht);
    const changes = brandChanges(plain, plan, { groups: { colors: true, logo: true }, keep: [] });
    const after = applyTextSafe(plain, changes);
    expect(after.brandKit).toBe("nordlicht");
    const check = contentCheck(plain, after, factsFromDesign(plain));
    expect(check.unchanged).toBe(true);
    expect(textSnapshot(after)).toEqual(textSnapshot(plain));
    expect(shown(after, "poster", "p-contact")).toBe("Fragen? Mara Kühn · Durchwahl 214");
  });

  it("10b · Würde sich Inhalt ändern, wird „Inhalt unverändert“ zurückgehalten (nichts wird übernommen)", () => {
    const plain = make(neutral, { kind: "shape" } as never);
    const plan = planBrandApply(plain, nordlicht);
    const sneaky = [...brandChanges(plain, plan, { groups: { colors: true, logo: true }, keep: [] }), contentChange(plain, "contact", { value: "Fragen? Marketing" })];
    expect(() => applyTextSafe(plain, sneaky)).toThrow(ContentGuardError);
  });
});
