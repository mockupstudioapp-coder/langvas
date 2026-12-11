import { describe, expect, it } from "vitest";
import { BrandEssenceSchema } from "@/contract/brand-essence";
import { applySaved, deriveRules, deriveSkills, diffSetup, hexToCmyk, isDu, previewTheme } from "@/design-system/setup/skills-rules";

const origin = { source: "kiosk.de, gemessen", method: "measured", confidence: "high", verifiableFrom: ["website"] } as const;

/** Fiktive Marke (echte Marken liegen nie im Repo). */
const base = {
  id: "kiosk",
  name: "Kiosk am Eck",
  version: "test",
  stance: null,
  principles: [{ id: "laut", name: "Laut und klar", visibleAs: ["Große Titel"], why: "Straße", weight: "always", origin }],
  fixed: {
    colors: [
      { id: "blau", name: "Nachtblau", hex: "#0B1B4D", origin },
      { id: "lime", name: "Neon Lime", hex: "#D7FF3A", cmyk: [20, 0, 85, 0], origin },
      { id: "weiss", name: "Weiß", hex: "#FFFFFF", origin },
      { id: "gruen", name: "Tannengrün", hex: "#347847", origin },
    ],
    fonts: [
      { family: "Archivo", role: "Überschriften", weights: [800], origin },
      { family: "Inter", role: "Fließtext", weights: [400], origin },
    ],
    logos: [{ id: "logo-0", name: "Hauptlogo", src: "/api/assets/logo.svg", origin }],
  },
  color: {
    uses: [
      { color: "blau", role: "Fläche", share: "dominant", uses: [{ as: "Fläche", weight: "mostly" }], origin },
      { color: "lime", role: "Akzent", share: "accent", uses: [{ as: "Button", weight: "always" }, { as: "Seitenhintergrund", weight: "never" }], origin },
      { color: "weiss", role: "Text", share: "supporting", uses: [{ as: "Text", weight: "mostly" }], origin },
      { color: "gruen", role: "Saison", share: "rare", context: "nur zu Weihnachten", uses: [{ as: "Fläche", weight: "sometimes" }], origin },
    ],
    pairings: [{ background: "weiss", foreground: "lime", weight: "never", why: "Kaum Kontrast", origin }],
  },
  title: {
    font: { family: "Archivo", weight: 800 },
    size: "groß",
    treatment: { pure: "always", onSurface: "sometimes", decoration: "never", shadow: "never", outline: "never", gradient: "never" },
    accent: { how: "ein Wort in Lime", weight: "sometimes" },
    setting: { case: "sentence", leading: "tight", align: "left" },
    origin,
  },
  imageWorlds: [{ id: "foto", name: "Foto", kind: "photo", weight: "always", look: "hell", when: ["immer"], origin }],
  voice: { address: "du, durchgehend", tone: ["direkt"], origin },
  media: [
    { id: "print", status: "source", differences: ["3 mm Anschnitt"], origin },
    { id: "product", status: "missing", differences: [], origin },
  ],
  notes: [{ about: "Grün", text: "Grün ist nur saisonal.", weight: "rarely", origin: { ...origin, method: "confirmed" } }],
};
const e = BrandEssenceSchema.parse(base);

describe("N4 Skills & Regeln", () => {
  it("wählt Druck, Social und E-Mail vor, Fehlendes nicht", () => {
    const skills = deriveSkills(e);
    const on = (id: string) => skills.find((s) => s.id === id)!.on;
    expect(on("poster")).toBe(true);
    expect(on("social")).toBe(true);
    expect(on("email")).toBe(true);
    expect(on("app")).toBe(false); // Produkt fehlt in den Quellen
    expect(skills.find((s) => s.id === "poster")!.ready).toBe(true);
    expect(skills.find((s) => s.id === "email")!.ready).toBe(false);
  });

  it("baut wenige Hauptregeln: Anrede, Akzent, Logo, Druck", () => {
    const rules = deriveRules(e);
    expect(rules.filter((r) => r.main).map((r) => r.id)).toEqual(["address", "accent-lime", "logo-space", "print"]);
    const accent = rules.find((r) => r.id === "accent-lime")!;
    expect(accent.title).toBe("Lime nur als Akzent");
    expect(accent.kind).toBe("weighted");
    expect(rules.find((r) => r.id === "print")!.kind).toBe("fixed");
    // Druckwert aus dem Modell, nicht aus Hex umgerechnet: Hauptfläche ist Nachtblau ohne CMYK
    const print = rules.find((r) => r.id === "print")!.visual;
    expect(print.kind === "print" && print.fromScreen).toBe(true);
    // Weitere: Hausschrift, Kombination, Saison, Erklärtes
    const extra = rules.filter((r) => !r.main).map((r) => r.id);
    expect(extra).toContain("title-font");
    expect(extra).toContain("never-weiss-lime");
    expect(extra).toContain("context-gruen");
    expect(extra.some((id) => id.startsWith("note-"))).toBe(true);
  });

  it("nimmt Saisonfarben nicht als Grundton für die Vorschau", () => {
    const t = previewTheme(e);
    expect(t.dark).toBe("#0B1B4D");
    expect(t.accent).toBe("#D7FF3A");
    expect([t.dark, t.primary, t.accent]).not.toContain("#347847");
    expect(t.onAccent).toBe("#0B1B4D");
    expect(t.du).toBe(true);
  });

  it("speichert nur Abweichungen und spielt sie wieder ein", () => {
    const b = { skills: deriveSkills(e), rules: deriveRules(e) };
    const now = {
      skills: b.skills.map((s) => (s.id === "social" ? { ...s, on: false } : s)),
      rules: b.rules.map((r) => (r.id === "accent-lime" ? { ...r, weight: "always" as const } : r)),
    };
    const d = diffSetup("ds-test-1", b, now);
    expect(d.skills).toEqual({ social: false });
    expect(d.rules).toEqual({ "accent-lime": { weight: "always" } });
    const back = applySaved(b.skills, b.rules, d);
    expect(back.skills.find((s) => s.id === "social")!.on).toBe(false);
    expect(back.rules.find((r) => r.id === "accent-lime")!.weight).toBe("always");
  });

  it("erkennt Sie und rechnet CMYK grob um", () => {
    expect(isDu(BrandEssenceSchema.parse({ ...base, voice: { ...base.voice, address: "Sie, förmlich" } }))).toBe(false);
    expect(hexToCmyk("#000000")).toEqual([0, 0, 0, 100]);
    expect(hexToCmyk("#FF0000")).toEqual([0, 100, 100, 0]);
  });
});
