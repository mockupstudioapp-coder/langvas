import { z } from "zod";
import { WeightSchema, type BrandEssence, type Weight } from "@/contract/brand-essence";

/**
 * N4 „Skills & Regeln“ (Figma Flow 3 v2, 51:1512): Was eine Marke in Open Canvas
 * erzeugen kann und worauf Open Canvas dabei achtet.
 *
 * - Skills = Formate (Poster, Social, E-Mail …). Vorauswahl aus den Medien im Modell.
 * - Regeln = wenige Karten. „Fest“ setzt der Code genau so um (Logo-Schutzraum,
 *   Druckaufbau, Hausschrift). Alles andere ist ein Gewicht (immer … nie), also
 *   eine Tendenz für die KI, keine Pflicht.
 *
 * Alles wird aus dem Marken-Modell abgeleitet. Gespeichert wird nur, was die Marke
 * gegenüber der Vorauswahl ändert (an/aus, anderes Gewicht).
 */

export const SKILL_IDS = ["poster", "social", "email", "slides", "notice", "app"] as const;
export type SkillId = (typeof SKILL_IDS)[number];

export interface SkillCard {
  id: SkillId;
  name: string;
  /** Kurzer Medien-Name für die Pille. */
  medium: string;
  on: boolean;
  /** Kann der Design Space das Format heute schon erzeugen? */
  ready: boolean;
  /** Warum vorausgewählt oder nicht, ein Satz. */
  why: string;
}

/** Was die Vorschau einer Regel zeigt. */
export type RuleVisual =
  | { kind: "address"; wrong: string; right: string }
  | { kind: "accent"; surface: string; text: string; accent: string; label: string; share: string }
  | { kind: "logo"; src: string | null; onColor: string | null; wordmark: string; minWidth: string | null }
  | { kind: "print"; hex: string; cmyk: [number, number, number, number]; fromScreen: boolean; bleedMm: number }
  | { kind: "pairing"; background: string; foreground: string }
  | { kind: "title"; family: string; weight: number; color: string; sample: string }
  | { kind: "note"; text: string };

export interface RuleCard {
  id: string;
  title: string;
  /** fixed = setzt der Code durch; weighted = Tendenz mit Gewicht. */
  kind: "fixed" | "weighted";
  weight: Weight | null;
  on: boolean;
  /** Ein Satz: was das in der Praxis heißt. */
  says: string;
  /** Woher die Regel kommt, z. B. „Website, gemessen“ oder „von euch erklärt“. */
  from: string;
  visual: RuleVisual;
  /** Die ersten vier stehen als Karten da, der Rest hinter „weitere Regeln ansehen“. */
  main: boolean;
}

/** Was gespeichert wird: nur Abweichungen von der Vorauswahl. */
export const SetupSchema = z.object({
  kind: z.literal("ds-setup"),
  runId: z.string(),
  skills: z.record(z.string(), z.boolean()).default({}),
  rules: z.record(z.string(), z.object({ on: z.boolean().optional(), weight: WeightSchema.optional() })).default({}),
  updatedAt: z.string(),
});
export type DsSetupSaved = z.infer<typeof SetupSchema>;

export const setupStoreId = (runId: string) => `dsk-${runId}`;

/** Farben, mit denen die Vorschauen im Look der Marke gezeichnet werden. */
export interface PreviewTheme {
  name: string;
  dark: string;
  primary: string;
  accent: string;
  light: string;
  paper: string;
  onDark: string;
  onAccent: string;
  muted: string;
  titleFont: string;
  titleWeight: number;
  bodyFont: string;
  logo: { src: string | null; onColor: string | null } | null;
  du: boolean;
}

export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

/** Buntheit 0..1: ruhige Papiertöne haben wenig davon. */
function chroma(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const v = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return (Math.max(...v) - Math.min(...v)) / 255;
}

export function contrastRatio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** Einfache Umrechnung Bildschirm → Druck. Nur Anzeige, ersetzt kein Farbprofil. */
export function hexToCmyk(hex: string): [number, number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  const k = 1 - Math.max(r, g, b);
  if (k >= 1) return [0, 0, 0, 100];
  const f = (v: number) => Math.round(((1 - v - k) / (1 - k)) * 100);
  return [f(r), f(g), f(b), Math.round(k * 100)];
}

const RANK: Weight[] = ["always", "mostly", "sometimes", "rarely", "never"];
const strongest = (ws: Weight[]): Weight => ws.reduce((a, b) => (RANK.indexOf(b) < RANK.indexOf(a) ? b : a), "never" as Weight);

export function isDu(e: BrandEssence): boolean {
  const a = e.voice.address.toLowerCase();
  if (/\bsie\b|siezen|gesiezt/.test(a) && !/\bdu\b|duzen|geduzt/.test(a)) return false;
  return /\bdu\b|duzen|geduzt|\bdich\b|\bihr\b/.test(a);
}

export function previewTheme(e: BrandEssence): PreviewTheme {
  const colors = e.fixed.colors;
  const byId = new Map(colors.map((c) => [c.id, c.hex]));
  const share = (id: string) => e.color.uses.find((u) => u.color === id)?.share ?? "rare";
  // Saisonale oder eingeschränkte Farben nicht als Grundton nehmen
  const limited = new Set(e.color.uses.filter((u) => u.context).map((u) => u.color));
  const usable = colors.filter((c) => !limited.has(c.id));
  const pool = usable.length ? usable : colors;
  const sorted = [...pool].sort((a, b) => luminance(a.hex) - luminance(b.hex));
  const darkest = sorted[0]?.hex ?? "#111111";
  const lightest = sorted[sorted.length - 1]?.hex ?? "#FFFFFF";
  const dark = luminance(darkest) < 0.2 ? darkest : "#1C1C1E";
  const light = luminance(lightest) > 0.6 ? lightest : "#FFFFFF";
  // Hauptfarbe: dominant oder tragend, aber weder fast weiß noch die Akzentfarbe
  const accentUse = e.color.uses.find((u) => u.share === "accent" && !limited.has(u.color));
  const accent = (accentUse && byId.get(accentUse.color)) ?? pool.find((c) => share(c.id) === "accent")?.hex ?? pool.find((c) => luminance(c.hex) > 0.3 && luminance(c.hex) < 0.8)?.hex ?? dark;
  const primary =
    pool.find((c) => (share(c.id) === "dominant" || share(c.id) === "supporting") && luminance(c.hex) < 0.6 && c.hex !== accent)?.hex ??
    pool.find((c) => luminance(c.hex) < 0.6 && c.hex !== accent)?.hex ??
    dark;
  const warmPaper = sorted.filter((c) => luminance(c.hex) > 0.75 && c.hex.toUpperCase() !== "#FFFFFF").sort((a, b) => chroma(a.hex) - chroma(b.hex))[0]?.hex;
  const body = e.fixed.fonts.find((f) => /fließ|lesen|body|text/i.test(f.role) && f.family !== e.title.font.family)?.family ?? e.fixed.fonts.find((f) => f.family !== e.title.font.family)?.family ?? e.title.font.family;
  const logo = (e.fixed.logos ?? []).find((l) => l.src && /^(\/|https:)/.test(l.src)) ?? null;
  const onColorOf = (note?: string) => note?.match(/#[0-9a-f]{6}/i)?.[0] ?? null;
  return {
    name: e.name,
    dark,
    primary,
    accent,
    light,
    paper: warmPaper ?? "#FAF7F2",
    onDark: contrastRatio("#FFFFFF", dark) >= contrastRatio(light, dark) ? "#FFFFFF" : light,
    onAccent: contrastRatio(dark, accent) >= contrastRatio("#FFFFFF", accent) ? dark : "#FFFFFF",
    muted: "#D9D4C9",
    titleFont: e.title.font.family,
    titleWeight: e.title.font.weight,
    bodyFont: body,
    logo: logo ? { src: logo.src, onColor: onColorOf(logo.note) } : null,
    du: isDu(e),
  };
}

const SKILLS: { id: SkillId; name: string; medium: string; media: string[]; ready: boolean }[] = [
  { id: "poster", name: "Poster & Flyer", medium: "Print", media: ["print"], ready: true },
  { id: "social", name: "Social Posts", medium: "Social", media: ["social"], ready: true },
  { id: "email", name: "E-Mail", medium: "E-Mail", media: ["email"], ready: false },
  { id: "slides", name: "Präsentation", medium: "Slides", media: ["presentation"], ready: false },
  { id: "notice", name: "HR-Aushang", medium: "Print", media: ["print"], ready: false },
  { id: "app", name: "App-Screens", medium: "Software", media: ["web", "product"], ready: false },
];

export function deriveSkills(e: BrandEssence): SkillCard[] {
  const status = new Map((e.media ?? []).map((m) => [m.id, m.status]));
  return SKILLS.map((s) => {
    const st = s.media.map((m) => status.get(m as never)).find(Boolean);
    // Druck zuerst, E-Mail als drittes Medium: diese drei sind immer vorausgewählt.
    const core = s.id === "poster" || s.id === "social" || s.id === "email" || s.id === "notice";
    const on = st === "missing" ? false : core || st === "source" || st === "derived";
    const why =
      st === "source" ? "Eure Quellen zeigen dieses Medium." : st === "derived" ? "Abgeleitet aus eurem Modell, bis ihr es genauer vorgebt." : st === "missing" ? "In euren Quellen nicht gefunden." : core ? "Gehört zur Grundausstattung." : "Nicht in euren Quellen, bei Bedarf einschalten.";
    return { id: s.id, name: s.name, medium: s.medium, on, ready: s.ready, why };
  });
}

export function deriveRules(e: BrandEssence): RuleCard[] {
  const theme = previewTheme(e);
  const colorOf = (id: string) => e.fixed.colors.find((c) => c.id === id);
  const out: RuleCard[] = [];

  // 1 Anrede
  if (e.voice.address.trim()) {
    const du = theme.du;
    out.push({
      id: "address",
      title: du ? "Du statt Sie" : "Sie statt du",
      kind: "weighted",
      weight: "always",
      on: true,
      says: "Wird beim Schreiben automatisch angepasst.",
      from: originLabel(e.voice.origin),
      visual: du ? { kind: "address", wrong: "Sie", right: "dich!" } : { kind: "address", wrong: "dich", right: "Sie!" },
      main: true,
    });
  }

  // 2 Akzentfarbe sparsam
  const accentUse = e.color.uses.find((u) => u.share === "accent" && !u.context) ?? e.color.uses.find((u) => u.share === "accent");
  const accentColor = accentUse ? colorOf(accentUse.color) : null;
  if (accentUse && accentColor) {
    const surfaceUses = accentUse.uses.filter((u) => /fläche|hintergrund|band|grund/i.test(u.as) && !/button|knopf|schalt/i.test(u.as)).map((u) => u.weight);
    const surface = surfaceUses.length ? strongest(surfaceUses) : "rarely";
    out.push({
      id: `accent-${accentColor.id}`,
      title: `${shortName(accentColor.name)} nur als Akzent`,
      kind: "weighted",
      weight: "mostly",
      on: true,
      says: `Als Fläche ${WEIGHT_WORD[surface]}, sonst für Knöpfe und Hervorhebungen.`,
      from: originLabel(accentUse.origin),
      visual: { kind: "accent", surface: theme.dark, text: theme.onDark, accent: accentColor.hex, label: "Weihnachtsmarkt", share: "≤10 %" },
      main: true,
    });
  }

  // 3 Logo-Schutzraum (fest)
  const logo = (e.fixed.logos ?? [])[0];
  if (logo) {
    out.push({
      id: "logo-space",
      title: "Logo braucht Luft",
      kind: "fixed",
      weight: null,
      on: true,
      says: logo.minWidthMm ? `Schutzraum rundum, nie kleiner als ${logo.minWidthMm} mm.` : "Schutzraum rundum, Logo wird nie verzerrt oder nachgezeichnet.",
      from: originLabel(logo.origin),
      visual: { kind: "logo", src: theme.logo?.src ?? null, onColor: theme.logo?.onColor ?? null, wordmark: e.name, minWidth: logo.minWidthMm ? `${logo.minWidthMm} mm` : null },
      main: true,
    });
  }

  // 4 Druckaufbau (fest)
  const print = (e.media ?? []).find((m) => m.id === "print");
  if (!print || print.status !== "missing") {
    const base = colorOf(e.color.uses.find((u) => u.share === "dominant" && luminance(colorOf(u.color)?.hex ?? "#FFFFFF") < 0.6)?.color ?? "") ?? e.fixed.colors.find((c) => c.hex === theme.primary) ?? e.fixed.colors[0];
    const bleed = Number(print?.differences.join(" ").match(/(\d+)\s*mm\s*(Anschnitt|Beschnitt)/i)?.[1] ?? 3);
    out.push({
      id: "print",
      title: "Druck in CMYK + Beschnitt",
      kind: "fixed",
      weight: null,
      on: true,
      says: base.cmyk ? "Druckwerte aus euren Vorgaben, nie aus dem Bildschirmwert umgerechnet." : "Kein Druckwert bekannt: wird aus dem Bildschirmwert umgerechnet, bitte einmal prüfen.",
      from: base.cmyk ? originLabel(base.origin) : "Open Canvas, Standard",
      visual: { kind: "print", hex: base.hex, cmyk: base.cmyk ?? hexToCmyk(base.hex), fromScreen: !base.cmyk, bleedMm: bleed },
      main: true,
    });
  }

  // Weitere: Hausschrift, Kombinationen, die nicht gehen, eingeschränkte Farben, Erklärtes
  out.push({
    id: "title-font",
    title: `Titel in ${e.title.font.family}`,
    kind: "fixed",
    weight: null,
    on: true,
    says: `Überschriften setzt Open Canvas selbst in ${e.title.font.family} ${e.title.font.weight}, die KI zeichnet keine Schrift.`,
    from: originLabel(e.title.origin),
    visual: { kind: "title", family: e.title.font.family, weight: e.title.font.weight, color: theme.primary, sample: "Weihnachtsmarkt" },
    main: false,
  });
  for (const p of (e.color.pairings ?? []).filter((x) => x.weight === "never").slice(0, 2)) {
    const bg = colorOf(p.background), fg = colorOf(p.foreground);
    if (!bg || !fg) continue;
    out.push({
      id: `never-${p.background}-${p.foreground}`,
      title: `${shortName(fg.name)} nie auf ${shortName(bg.name)}`,
      kind: "weighted",
      weight: "never",
      on: true,
      says: p.why ?? "Zu wenig Kontrast.",
      from: originLabel(p.origin),
      visual: { kind: "pairing", background: bg.hex, foreground: fg.hex },
      main: false,
    });
  }
  for (const u of e.color.uses.filter((x) => x.context).slice(0, 2)) {
    const c = colorOf(u.color);
    if (!c) continue;
    out.push({
      id: `context-${c.id}`,
      title: `${shortName(c.name)}: ${u.context}`,
      kind: "weighted",
      weight: "rarely",
      on: true,
      says: `Außerhalb davon ${WEIGHT_WORD.rarely}.`,
      from: originLabel(u.origin),
      visual: { kind: "accent", surface: theme.light, text: theme.dark, accent: c.hex, label: shortName(c.name), share: u.context ?? "" },
      main: false,
    });
  }
  for (const [i, n] of (e.notes ?? []).slice(-3).entries()) {
    out.push({
      id: `note-${i}-${slug(n.about)}`,
      title: n.about,
      kind: "weighted",
      weight: n.weight ?? "mostly",
      on: true,
      says: n.text,
      from: "von euch erklärt",
      visual: { kind: "note", text: n.text },
      main: false,
    });
  }

  // Fehlt eine der vier Hauptkarten, rückt die nächste nach
  let mains = out.filter((r) => r.main).length;
  for (const r of out) if (!r.main && mains < 4) (r.main = true), mains++;
  return out;
}

/** Vorauswahl plus gespeicherte Änderungen. */
export function applySaved(skills: SkillCard[], rules: RuleCard[], saved: DsSetupSaved | null): { skills: SkillCard[]; rules: RuleCard[] } {
  if (!saved) return { skills, rules };
  return {
    skills: skills.map((s) => (s.id in saved.skills ? { ...s, on: saved.skills[s.id] } : s)),
    rules: rules.map((r) => {
      const x = saved.rules[r.id];
      if (!x) return r;
      return { ...r, on: x.on ?? r.on, weight: r.kind === "weighted" && x.weight ? x.weight : r.weight };
    }),
  };
}

/** Nur Abweichungen von der Vorauswahl speichern. */
export function diffSetup(runId: string, base: { skills: SkillCard[]; rules: RuleCard[] }, now: { skills: SkillCard[]; rules: RuleCard[] }): DsSetupSaved {
  const skills: Record<string, boolean> = {};
  for (const s of now.skills) if (base.skills.find((b) => b.id === s.id)?.on !== s.on) skills[s.id] = s.on;
  const rules: DsSetupSaved["rules"] = {};
  for (const r of now.rules) {
    const b = base.rules.find((x) => x.id === r.id);
    if (!b) continue;
    const d: { on?: boolean; weight?: Weight } = {};
    if (b.on !== r.on) d.on = r.on;
    if (r.weight && b.weight !== r.weight) d.weight = r.weight;
    if (Object.keys(d).length) rules[r.id] = d;
  }
  return { kind: "ds-setup", runId, skills, rules, updatedAt: new Date().toISOString() };
}

export const WEIGHT_WORD: Record<Weight, string> = { always: "immer", mostly: "meist", sometimes: "manchmal", rarely: "selten", never: "nie" };

function shortName(name: string): string {
  // „Neon Lime“ → „Lime“, „Reines Weiß“ bleibt
  const words = name.trim().split(/\s+/);
  return words.length === 2 && /^(neon|pastel|pastell|deep|dark|light|hell|dunkel|simply|warm|gently)$/i.test(words[0]) ? words[1] : name.trim();
}

function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9äöüß]+/g, "-").slice(0, 24);
}

function originLabel(o: { source: string; method: string }): string {
  const how = { measured: "gemessen", read: "gelesen", inferred: "abgeleitet", confirmed: "von euch bestätigt" }[o.method] ?? o.method;
  const src = o.source.replace(/,\s*(gemessen|abgeleitet)$/i, "");
  return `${src}, ${how}`;
}
