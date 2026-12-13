import { BrandKitSchema, type BrandKit } from "@/contract/brand-kit";
import { WEIGHT_LABEL, type BrandEssence, type Weight } from "@/contract/brand-essence";
import { FREE_FONTS } from "@/contract/fonts";
import neutral from "@/design-system/kits/neutral.json";

/**
 * Brücke vom Marken-Modell (Einlesen) zum Brand Kit, mit dem der Generator arbeitet.
 * Feste Werte (Farben, Schrift, Logo) werden Kit-Felder. Haltung, Prinzipien, Gewichte
 * und Notizen gehen als kurzer Text in `essence` an die Art Direction: Gewichte statt Regeln,
 * damit Nano Banana Spielraum behält.
 */

/** Schriften, die Langvas als Datei hat (public/fonts, in globals.css registriert). */
const LOADED = new Set(["Inter", "Inter Display", ...FREE_FONTS.map((f) => f.family)]);
const SERIF = /recoleta|garamond|georgia|times|playfair|merriweather|baskerville|bodoni|caslon|cooper|fraunces|lora|serif|didot|libre|tiempos|canela|freight|domaine|gt sectra|ivy/i;

const rank: Weight[] = ["always", "mostly", "sometimes", "rarely", "never"];
const byWeight = <T extends { weight: Weight }>(xs: T[]) => [...xs].sort((a, b) => rank.indexOf(a.weight) - rank.indexOf(b.weight));

/** Hat Langvas die Schrift nicht, nimmt es eine freie, die ihr nahe kommt. */
export function substituteFont(family: string, role: "display" | "body"): { family: string; weights: number[]; substitute: boolean } {
  if (LOADED.has(family)) {
    const free = FREE_FONTS.find((f) => f.family === family);
    return { family, weights: free ? [free.weight] : role === "display" ? [800, 900] : [400, 500, 600, 700], substitute: false };
  }
  if (role === "body") return { family: "Inter", weights: [400, 500, 600, 700], substitute: true };
  if (SERIF.test(family)) return { family: "Fraunces", weights: [900], substitute: true };
  return { family: "Inter Display", weights: [800, 900], substitute: true };
}

function slug(s: string, taken: Set<string>): string {
  const base = s.toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").slice(0, 24) || "farbe";
  let k = base;
  for (let i = 2; taken.has(k); i++) k = `${base}-${i}`;
  taken.add(k);
  return k;
}

export function directionProfile(e: BrandEssence, keys?: Map<string, string>): BrandKit["directionProfile"] {
  return {
    worlds: e.imageWorlds,
    media: e.media,
    colors: e.color.uses.map(u => ({
      ...u, color: keys?.get(u.color) ?? u.color, name: e.fixed.colors.find(c => c.id === u.color)?.name ?? u.color, confidence: u.origin.confidence,
    })),
  };
}

export function essenceToKit(e: BrandEssence, id: string, fonts: "canvas" | "brand" = "canvas"): BrandKit {
  const taken = new Set<string>();
  const key = new Map<string, string>();
  const colors: Record<string, string> = {};
  // Seltene oder saisonale Farben bleiben im Kit (für die Prüfung), die Art Direction erfährt das Gewicht im Text
  for (const c of e.fixed.colors) {
    const k = slug(c.name, taken);
    key.set(c.id, k);
    colors[k] = c.hex.toUpperCase();
  }
  const pairings = new Map<string, string[]>();
  for (const p of e.color.pairings) {
    // Selten bleibt möglich. Ein ausdrücklich ausgeschlossenes Paar hat Vorrang.
    if (e.color.pairings.some(other => other.background === p.background && other.foreground === p.foreground && other.weight === "never")) continue;
    const bg = key.get(p.background), fg = key.get(p.foreground);
    if (!bg || !fg) continue;
    pairings.set(bg, [...(pairings.get(bg) ?? []), fg]);
  }
  const head = e.fixed.fonts.find((f) => /überschrift|headline|titel|display/i.test(f.role)) ?? e.fixed.fonts[0];
  const body = e.fixed.fonts.find((f) => /fließtext|body|text|lesen/i.test(f.role) && f !== head) ?? e.fixed.fonts.find((f) => f !== head) ?? head;
  // An external editor may have the original fonts even when Canvas does not.
  const family = e.title.font.family || head.family;
  const titleFont = e.fixed.fonts.find(f => f.family === family);
  const titleWeights = titleFont?.weights;
  const additionalFonts = e.fixed.fonts
    .filter(f => f !== titleFont && f !== body && f.family.trim())
    .map(f => ({ family: f.family, role: f.role.trim() || "unspecified", weights: f.weights }));
  const display = fonts === "brand"
    ? { family, weights: titleWeights?.length ? titleWeights : [e.title.font.weight], substitute: false }
    : substituteFont(family, "display");
  const bodyFont = fonts === "brand" ? body : substituteFont(body.family, "body");
  const logo = e.fixed.logos.find((l) => l.src) ?? null;
  const worlds = byWeight(e.imageWorlds).filter((w) => w.weight !== "never");
  const top = worlds[0];

  const kit = {
    id,
    name: e.name,
    isDesignSystem: true,
    colors,
    pairings: [...pairings].map(([background, foreground]) => ({ background, foreground: [...new Set(foreground)] })),
    fonts: { display: { family: display.family, weights: display.weights }, body: { family: bodyFont.family, weights: bodyFont.weights } },
    ...(additionalFonts.length ? { additionalFonts } : {}),
    logo: { wordmark: e.name },
    voice: [
      e.voice.address && e.voice.address !== "offen" ? `Anrede: ${e.voice.address}` : "",
      e.voice.tone.length ? `Ton: ${e.voice.tone.join(", ")}` : "",
      e.voice.toneNot.length ? `nie: ${e.voice.toneNot.join(", ")}` : "",
      e.voice.houseMove ?? "",
    ].filter(Boolean),
    assets: {
      logos: logo ? [{ id: "logo-primary", name: logo.name, description: logo.note ?? "", variant: "primary" as const, src: logo.src, approval: "approved" as const }] : [],
      photos: [],
      mascots: [],
      products: [],
      illustrations: [],
    },
    examples: e.exemplars.filter(x => x.origin.method === "confirmed" && x.focus?.length).map(({ id, title, medium, src, why, focus, scope }) =>
      ({ id, title, format: medium, src, why, focus, scope })),
    directionProfile: directionProfile(e, key),
    templates: [],
    imageStyle: top ? `${top.look}${top.never.length ? ` Nie: ${top.never.slice(0, 3).join(", ")}.` : ""}` : "",
    skills: ["poster-a4", "story-9x16"],
    rules: neutral.rules,
    essence: essenceBrief(e, { display, head: fonts === "brand" ? family : head.family, colorKey: key }),
  };
  return BrandKitSchema.parse(kit);
}

/**
 * Kurzer Markentext für die Art Direction. Gewichte als Wörter (immer … nie), keine Regel-Listen.
 * Medien und Farbrollen kommen auftragsabhängig hinzu.
 */
export function essenceBrief(e: BrandEssence, x: { display: { family: string; substitute: boolean }; head: string; colorKey: Map<string, string> }): string {
  const w = (v: Weight) => WEIGHT_LABEL[v];
  const name = (id: string) => e.fixed.colors.find((c) => c.id === id)?.name ?? id;
  const lines: string[] = [];
  if (e.stance) lines.push(`Haltung: ${e.stance.statement}`);
  if (e.stance?.meaning) lines.push(e.stance.meaning);
  const pr = byWeight(e.principles);
  if (pr.length) lines.push(`Prinzipien: ${pr.map((p) => `${p.name} (${w(p.weight)}: ${p.visibleAs.join(", ")} · ${p.why})`).join("; ")}`);
  // Rollen und Bildwelt werden bei der Auswahl pro Auftrag ergänzt.
  lines.push("Farben nach Funktion einsetzen. Der Anteil beschreibt die Fläche, nicht die Bedeutung.");
  const pairs = e.color.pairings.filter(p => p.weight === "never" || (p.weight === "rarely" &&
    !e.color.pairings.some(q => q.background === p.background && q.foreground === p.foreground && q.weight === "never")));
  if (pairs.length) lines.push("Farbpaare: " + pairs.map(p =>
    `${name(p.foreground)} auf ${name(p.background)} ${w(p.weight)}${p.why ? " (" + p.why + ")" : ""}`).join(", "));
  const t = e.title;
  const treat = (Object.entries(t.treatment) as [string, Weight][]).filter(([, v]) => v === "always" || v === "mostly").map(([k]) => ({ pure: "pur", onSurface: "auf Fläche", decoration: "verziert", shadow: "mit Schatten", outline: "mit Kontur", gradient: "mit Verlauf" })[k] ?? k);
  lines.push(
    `Titelbau: ${x.head} ${t.font.weight}${x.display.substitute ? ` (Langvas setzt ersatzweise ${x.display.family}, bis die Schriftdatei da ist)` : ""}, ${t.size}${treat.length ? `, ${treat.join(", ")}` : ""}, ${({ sentence: "Satzschreibung", upper: "Versalien", title: "Wortanfänge groß", mixed: "gemischt" } as const)[t.setting.case]}${t.accent.how ? `; Akzent ${w(t.accent.weight)}: ${t.accent.how}` : ""}`,
  );
  const el = byWeight(e.elements).filter((k) => k.weight !== "never").slice(0, 3);
  if (el.length) lines.push(`Elemente: ${el.map((k) => `${k.name} (${w(k.weight)})`).join(", ")}`);
  for (const n of e.notes) lines.push(`Von der Marke erklärt: ${n.text}`);
  return lines.join("\n");
}
