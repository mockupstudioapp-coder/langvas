import type { ShapeKind, MeasuredBrand, MeasuredTitle, PaletteColor, SiteMeasure } from "./types";

/**
 * Aus den Rohmessungen der Website wird ein gemessenes Markenbild: Palette mit
 * Flächen- und Textanteilen und Rollen, Kombinationen (Text auf Fläche), Schriften
 * nach Rolle, Titelbau. Reiner Code, keine KI: Diese Werte sind exakt.
 */

// --- Farbe -----------------------------------------------------------------

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function toLab(hex: string): [number, number, number] {
  const lin = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const [r, g, b] = lin;
  const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  const y = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

export function deltaE(a: string, b: string): number {
  const [l1, a1, b1] = toLab(a);
  const [l2, a2, b2] = toLab(b);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** Einfache deutsche Farbnamen nach Farbton und Helligkeit. Die KI darf später schöner benennen. */
export function colorName(hex: string): string {
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (s < 0.12 || d < 0.06) {
    if (l > 0.96) return "Weiß";
    if (l > 0.85) return "Hellgrau";
    if (l > 0.55) return "Grau";
    if (l > 0.18) return "Dunkelgrau";
    return "Schwarz";
  }
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  const base =
    h < 15 ? "Rot" : h < 40 ? "Orange" : h < 62 ? "Gelb" : h < 85 ? "Lime" : h < 160 ? "Grün" : h < 195 ? "Petrol" : h < 255 ? "Blau" : h < 290 ? "Violett" : h < 335 ? "Pink" : "Rot";
  if (l > 0.82) return `Helles ${base}`.replace("Helles Rot", "Rosa").replace("Helles Gelb", "Creme").replace("Helles Orange", "Sand");
  if (l < 0.28) return `Dunkles ${base}`;
  return base;
}

interface Cluster {
  hex: string;
  members: string[];
  surface: number;
  text: number;
  buttons: number;
  headings: number;
}

function cluster(entries: { hex: string; weight: number }[], threshold: number): Map<string, string> {
  const reps: string[] = [];
  const map = new Map<string, string>();
  for (const e of [...entries].sort((a, b) => b.weight - a.weight)) {
    if (map.has(e.hex)) continue;
    const rep = reps.find((r) => deltaE(r, e.hex) < threshold);
    if (rep) map.set(e.hex, rep);
    else {
      reps.push(e.hex);
      map.set(e.hex, e.hex);
    }
  }
  return map;
}

const NEAR = 7;

export function aggregate(m: SiteMeasure): MeasuredBrand {
  const raw = m.raw;
  const surfaceTotal = Math.max(1, raw.samples.total - raw.samples.imagePts - raw.samples.gradientPts);
  const textTotal = Math.max(1, Object.values(raw.textColor).reduce((a, b) => a + b, 0));
  const headCount = Math.max(1, raw.heads.length);

  // alle Farben mit Gewicht sammeln, dann ähnliche zusammenlegen
  const weights = new Map<string, number>();
  const add = (hex: string | null | undefined, w: number) => {
    if (!hex) return;
    weights.set(hex, (weights.get(hex) ?? 0) + w);
  };
  for (const [hex, n] of Object.entries(raw.samples.surface)) add(hex, n / surfaceTotal);
  for (const [hex, n] of Object.entries(raw.textColor)) add(hex, (0.6 * n) / textTotal);
  for (const b of raw.buttons) add(b.bg, 0.05);
  for (const h of raw.heads) add(h.color, 0.03), add(h.ownBg, 0.03), add(h.accent?.color, 0.03), add(h.accent?.bg, 0.03);
  const map = cluster([...weights].map(([hex, weight]) => ({ hex, weight })), NEAR);

  const clusters = new Map<string, Cluster>();
  const get = (hex: string) => {
    const rep = map.get(hex) ?? hex;
    let c = clusters.get(rep);
    if (!c) clusters.set(rep, (c = { hex: rep, members: [], surface: 0, text: 0, buttons: 0, headings: 0 }));
    if (!c.members.includes(hex)) c.members.push(hex);
    return c;
  };
  for (const [hex, n] of Object.entries(raw.samples.surface)) get(hex).surface += n / surfaceTotal;
  for (const [hex, n] of Object.entries(raw.textColor)) get(hex).text += n / textTotal;
  for (const b of raw.buttons) get(b.bg).buttons += 1;
  for (const h of raw.heads) {
    if (h.color) get(h.color).headings += 1;
    if (h.accent?.color) get(h.accent.color).headings += 1;
    if (h.accent?.bg) get(h.accent.bg).headings += 1;
    if (h.ownBg) get(h.ownBg).headings += 1;
  }

  const kept = [...clusters.values()]
    .filter((c) => c.surface >= 0.015 || c.text >= 0.04 || c.buttons >= 1 || c.headings >= 2 || (c.headings >= 1 && headCount <= 3))
    .map((c) => ({ c, score: c.surface + 0.6 * c.text + 0.05 * c.buttons + 0.03 * c.headings }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 9)
    .map((x) => x.c);

  const topSurface = Math.max(0, ...kept.map((c) => c.surface));
  const usedNames = new Map<string, number>();
  const colors: PaletteColor[] = kept.map((c) => {
    const roles: string[] = [];
    if (c.surface === topSurface && c.surface >= 0.25) roles.push("Seitenhintergrund");
    else if (c.surface >= 0.05) roles.push("Fläche");
    if (c.text >= 0.3) roles.push("Fließtext");
    else if (c.text >= 0.05) roles.push("Text");
    if (c.headings >= 1) roles.push("Überschriften");
    if (c.buttons >= 1) roles.push("Buttons");
    if (!roles.length) roles.push("Akzent");
    const share: PaletteColor["share"] =
      c.surface >= 0.4 || c.text >= 0.5 ? "dominant" : c.surface >= 0.08 || c.text >= 0.15 ? "supporting" : c.buttons || c.headings || c.surface >= 0.015 ? "accent" : "rare";
    let name = colorName(c.hex);
    const n = (usedNames.get(name) ?? 0) + 1;
    usedNames.set(name, n);
    if (n > 1) name = `${name} ${n}`;
    return {
      id: `c${c.hex.slice(1).toLowerCase()}`,
      hex: c.hex.toUpperCase(),
      name,
      surface: round(c.surface),
      text: round(c.text),
      buttons: c.buttons,
      headings: c.headings,
      roles,
      share,
    };
  });
  const idOf = (hex: string) => {
    const rep = map.get(hex) ?? hex;
    return colors.find((c) => c.hex.toLowerCase() === rep.toLowerCase())?.id ?? null;
  };

  // Text auf Fläche
  const pairAcc = new Map<string, number>();
  for (const [k, n] of Object.entries(raw.pairs)) {
    const [bg, fg] = k.split(">");
    const fgId = idOf(fg);
    const bgId = bg === "image" || bg === "gradient" ? bg : idOf(bg);
    if (!fgId || !bgId) continue;
    const key = `${bgId}>${fgId}`;
    pairAcc.set(key, (pairAcc.get(key) ?? 0) + n / textTotal);
  }
  const pairings = [...pairAcc]
    .map(([k, share]) => ({ bg: k.split(">")[0], fg: k.split(">")[1], share: round(share) }))
    .filter((p) => p.share >= 0.02 && p.bg !== p.fg)
    .sort((a, b) => b.share - a.share);

  // Schriften
  // Schlüssel „Familie Gewicht [italic]“; Gewicht kann auch „bold“, „normal“ oder „100 900“ sein
  const loaded = new Set(raw.fontFaces.map((f) => f.replace(/\s+(\d+(\s+\d+)?|normal|bold|bolder|lighter)(\s+(italic|oblique.*))?$/i, "").trim().toLowerCase()));
  const famAcc = new Map<string, { h: number; b: number; p: number; weights: Set<number>; loaded: boolean; alias?: string; css?: string }>();
  for (const [k, n] of Object.entries(raw.fonts)) {
    const [rawFamily, weight, role] = k.split("|");
    if (!rawFamily) continue;
    const { family, weight: implied } = cleanFamily(rawFamily);
    const e = famAcc.get(family) ?? { h: 0, b: 0, p: 0, weights: new Set<number>(), loaded: false };
    if (role === "h") e.h += n;
    else e.b += n;
    if (role === "p") e.p += n;
    const css = Number(weight) || 400;
    e.weights.add(implied !== null && css <= 400 ? implied : css);
    e.loaded ||= loaded.has(rawFamily.toLowerCase());
    e.alias ??= raw.fontAlias?.[rawFamily];
    if (rawFamily !== family) e.css ??= rawFamily;
    famAcc.set(family, e);
  }
  const fontTotal = Math.max(1, [...famAcc.values()].reduce((a, e) => a + e.h + e.b, 0));
  const headFam = [...famAcc].sort((a, b) => b[1].h - a[1].h)[0]?.[0];
  // Fließtext: wer die echten Absätze setzt; erst ohne Absätze zählt aller übrige Text
  const bodyFam = [...famAcc].sort((a, b) => b[1].p - a[1].p || b[1].b - a[1].b)[0]?.[0];
  const btnFam = mode(raw.buttons.map((b) => cleanFamily(b.family).family));
  const fonts: MeasuredBrand["fonts"] = [];
  for (const [family, e] of famAcc) {
    const roles: MeasuredBrand["fonts"][number]["role"][] = [];
    if (family === headFam && e.h > 0) roles.push("Überschriften");
    if (family === bodyFam) roles.push("Fließtext");
    if (!roles.length && family === btnFam) roles.push("Buttons");
    // Weitere Familie mit echtem Anteil (z. B. eine Leseschrift neben der Hausschrift) nicht wegwerfen
    if (!roles.length && (e.h + e.b) / fontTotal >= 0.04 && e.loaded) roles.push("Zweitschrift");
    if (!roles.length) continue;
    for (const role of roles) {
      fonts.push({ family, role, weights: [...e.weights].sort((a, b) => a - b), share: round((e.h + e.b) / fontTotal), loaded: e.loaded, ...(e.alias ? { alias: e.alias } : {}), ...(e.css ? { css: e.css } : {}) });
    }
  }

  const bodyPx = Number(mode(Object.entries(raw.bodySizes).flatMap(([s, n]) => Array(Math.min(50, Math.ceil(n / 40))).fill(s))) ?? 16) || 16;
  const title = measureTitle(raw.heads, bodyPx, (id) => colors.find((c) => c.id === id)?.name ?? id, idOf);

  const btnRadius = mode(raw.buttons.map((b) => b.radius));
  const btnBg = mode(raw.buttons.map((b) => b.bg));
  const button = btnBg ? { radius: btnRadius ?? "0px", bg: btnBg.toUpperCase(), color: raw.buttons.find((b) => b.bg === btnBg)?.color?.toUpperCase() ?? null } : null;

  return {
    name: brandName(m),
    colors,
    imageShare: round(raw.samples.imagePts / Math.max(1, raw.samples.total)),
    pairings,
    fonts,
    title,
    button,
    shapes: measureShapes(raw.corners ?? {}),
    fontCss: raw.fontLinks,
  };
}

function measureTitle(heads: SiteMeasure["raw"]["heads"], bodyPx: number, nameOf: (id: string) => string, idOf: (hex: string) => string | null): MeasuredTitle | null {
  const big = heads.filter((h) => h.tag === "h1" || h.tag === "h2" || h.size >= bodyPx * 1.6);
  if (!big.length) return null;
  const weighted = big.flatMap((h) => Array(Math.max(1, Math.round(h.size / 8))).fill(h));
  const fam = (h: (typeof heads)[number]) => cleanFamily(h.family);
  const family = mode(weighted.map((h) => fam(h).family)) ?? fam(big[0]).family;
  const weight =
    Number(mode(weighted.filter((h) => fam(h).family === family).map((h) => { const w = fam(h).weight; return String(w !== null && h.weight <= 400 ? w : h.weight); }))) || big[0].weight;
  const sizes = big.map((h) => h.size).sort((a, b) => b - a);
  const h1 = big.find((h) => h.tag === "h1");
  const sizePx = Math.round(h1?.size ?? sizes[0]);
  const upper = big.filter((h) => h.transform === "uppercase" || (/[a-zäöü]/i.test(h.text) && h.text === h.text.toUpperCase())).length / big.length;
  const titleCase = big.filter((h) => h.transform === "capitalize").length / big.length;
  const kase: MeasuredTitle["case"] = upper >= 0.7 ? "upper" : titleCase >= 0.7 ? "title" : upper <= 0.2 ? "sentence" : "mixed";
  const ratios = big.map((h) => {
    const lh = parseFloat(h.lineHeight);
    return Number.isFinite(lh) ? lh / h.size : 1.2;
  });
  const lr = ratios.reduce((a, b) => a + b, 0) / ratios.length;
  const leading: MeasuredTitle["leading"] = lr < 1.1 ? "tight" : lr > 1.35 ? "loose" : "normal";
  const al = big.map((h) => (h.align === "start" || h.align === "left" || h.align === "justify" ? "left" : h.align === "end" ? "right" : h.align));
  const alMode = mode(al);
  const align: MeasuredTitle["align"] = al.filter((a) => a === alMode).length / al.length >= 0.7 && (alMode === "left" || alMode === "center" || alMode === "right") ? alMode : "mixed";
  const frac = (f: (h: (typeof big)[number]) => boolean) => round(big.filter(f).length / big.length);
  const acc = big.find((h) => h.accent);
  let accentSample: MeasuredTitle["accentSample"] = null;
  if (acc?.accent) {
    const a = acc.accent;
    const bits: string[] = [];
    if (a.bg) bits.push(`auf ${nameOf(idOf(a.bg) ?? a.bg)}`);
    if (a.color && a.color !== acc.color) bits.push(`in ${nameOf(idOf(a.color) ?? a.color)}`);
    if (a.italic) bits.push("kursiv");
    if (a.underline) bits.push("unterstrichen");
    if (a.family && a.family !== acc.family) bits.push(`in ${a.family}`);
    accentSample = { text: a.text, how: bits.join(", ") || "abgesetzt" };
  }
  return {
    family,
    weight,
    sizePx,
    bodyPx,
    case: kase,
    leading,
    align,
    treatments: {
      onSurface: frac((h) => !!h.ownBg),
      shadow: frac((h) => !!h.shadow),
      outline: frac((h) => !!h.stroke),
      gradient: frac((h) => h.gradient),
      accentWord: frac((h) => !!h.accent),
    },
    colors: [...new Set(big.map((h) => h.color).filter((c): c is string => !!c).map((c) => c.toUpperCase()))].slice(0, 4),
    accentSample,
    samples: big.slice(0, 6).map((h) => h.text).filter(Boolean),
    count: big.length,
  };
}

export function brandName(m: SiteMeasure): string {
  const site = m.raw.meta.siteName?.trim();
  // „pickem.store“ ist ein Domainname, kein Markenname: dann lieber den Seitentitel nehmen
  if (site && !/^[\w-]+(\.[\w-]+)*\.[a-z]{2,}$/i.test(site)) return site.slice(0, 60);
  const t = m.title.split(/\s[|–—·-]\s/).map((s) => s.trim()).filter(Boolean);
  const host = new URL(m.finalUrl || m.url).hostname.replace(/^www\./, "");
  const short = t.sort((a, b) => a.length - b.length)[0];
  return (short && short.length <= 40 ? short : host.split(".")[0]).slice(0, 60);
}

function mode<T extends string | number>(xs: (T | null | undefined)[]): T | undefined {
  const c = new Map<T, number>();
  for (const x of xs) if (x !== null && x !== undefined && x !== "") c.set(x, (c.get(x) ?? 0) + 1);
  let best: T | undefined;
  let n = 0;
  for (const [k, v] of c) if (v > n) (best = k), (n = v);
  return best;
}

function round(x: number) {
  return Math.round(x * 1000) / 1000;
}

const STYLE_WORDS: [RegExp, number][] = [
  [/(thin|hairline)/, 100],
  [/(extra|ultra)\s?light/, 200],
  [/light/, 300],
  [/(regular|book|normal|roman)/, 400],
  [/medium/, 500],
  [/(semi|demi)\s?bold/, 600],
  [/(extra|ultra)\s?bold/, 800],
  [/bold/, 700],
  [/(black|heavy)/, 900],
];

/**
 * Webfont-Namen tragen oft den Schnitt im Namen („Recoleta Bold“, „Inter SemiBold“).
 * Für das Modell zählt die Familie; der Schnitt wird zum Gewicht.
 */
export function cleanFamily(name: string): { family: string; weight: number | null } {
  const m = name.trim().match(/^(.*?\S)[\s_-]+((?:extra|ultra|semi|demi)?[\s_-]?(?:thin|hairline|light|regular|book|normal|roman|medium|bold|black|heavy))$/i);
  if (!m || m[1].length < 2) return { family: name.trim(), weight: null };
  const word = m[2].toLowerCase().replace(/[_-]/g, " ");
  const hit = STYLE_WORDS.find(([re]) => re.test(word));
  return { family: m[1], weight: hit ? hit[1] : null };
}

/** Ecken großer Kästen in wenige Formarten fassen, nach Flächenanteil. */
export function measureShapes(corners: Record<string, number>): NonNullable<MeasuredBrand["shapes"]> {
  const acc = new Map<ShapeKind, { area: number; sample: string; best: number }>();
  let total = 0;
  for (const [k, area] of Object.entries(corners)) {
    const [c, side] = k.split("|");
    const r = c.split(" ").map(Number);
    const short = Number(side) || 1;
    const max = Math.max(...r), min = Math.min(...r);
    let kind: ShapeKind;
    if (max - min >= Math.max(12, short * 0.08) && r.filter((x) => x === max).length === 1) kind = "eine Ecke anders";
    else if (max <= 2) kind = "eckig";
    else if (min >= short * 0.45) kind = "rund oder Pille";
    else if (max <= 12) kind = "leicht gerundet";
    else kind = "deutlich gerundet";
    total += area;
    const e = acc.get(kind) ?? { area: 0, sample: "", best: 0 };
    e.area += area;
    if (area > e.best) Object.assign(e, { best: area, sample: r.every((x) => x === r[0]) ? `${r[0]} px` : r.map((x) => `${x}`).join("/") + " px (oben links, oben rechts, unten rechts, unten links)" });
    acc.set(kind, e);
  }
  if (!total) return [];
  return [...acc]
    .map(([kind, e]) => ({ kind, share: Math.round((e.area / total) * 100) / 100, sample: e.sample }))
    .filter((x) => x.share >= 0.05 || x.kind === "eine Ecke anders")
    .sort((a, b) => b.share - a.share);
}
