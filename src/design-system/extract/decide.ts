import { deltaE } from "./aggregate";
import type { LookOut, QuoteCheck, TextsOut } from "./read";
import type { DsLogo, MeasuredBrand } from "./types";

/**
 * N3 „Kurz entscheiden“: Nur was ein Mensch der Marke klären kann, kommt als Karte.
 * Höchstens 4 Karten. Jede zeigt Belege und hat eine Empfehlung, die gilt, wenn
 * niemand antwortet.
 */

export interface DsOption {
  id: string;
  label: string;
  detail: string;
  swatch?: string;
  image?: string;
  text?: string;
}

export interface DsQuestion {
  id: string;
  kind: "stance" | "color" | "logo" | "font" | "open";
  title: string;
  sub: string;
  options: DsOption[];
  recommended: string;
  evidence: string[];
  answer: string | null;
}

export function buildQuestions(input: {
  brand: MeasuredBrand;
  logos: DsLogo[];
  look: LookOut | null;
  texts: TextsOut | null;
  checks: QuoteCheck | null;
}): DsQuestion[] {
  const { brand, logos, look, texts, checks } = input;
  const qs: DsQuestion[] = [];

  // 1) Haltung bestätigen: der Kern. Kommt immer, wenn es eine gibt.
  if (texts?.stance) {
    const s = texts.stance;
    const verified = !!checks?.stance;
    qs.push({
      id: "stance",
      kind: "stance",
      title: "Stimmt diese Haltung?",
      sub: verified ? "So habe ich eure Texte verstanden. Sie entscheidet später alles, wofür es keine Vorgabe gibt." : "Das ist abgeleitet, ein wörtlicher Beleg fehlt. Bitte kurz prüfen.",
      options: [
        { id: "yes", label: "Ja, das sind wir", detail: s.statement, text: s.statement },
        { id: "none", label: "Lieber ohne Haltung", detail: "Open Canvas arbeitet dann nur mit Prinzipien und Ausdruck." },
      ],
      recommended: verified && s.confidence !== "low" ? "yes" : "none",
      evidence: [s.quote ? `„${s.quote}“ (${s.source})` : "kein wörtlicher Beleg"],
      answer: null,
    });
  }

  // 2) Fast gleiche Farben in derselben Rolle: welche gilt?
  const named = (hex: string) => look?.colorNames.find((c) => c.hex.toLowerCase() === hex.toLowerCase())?.name;
  const cs = brand.colors;
  for (let i = 0; i < cs.length && qs.filter((q) => q.kind === "color").length < 2; i++) {
    for (let j = i + 1; j < cs.length; j++) {
      const a = cs[i], b = cs[j];
      const d = deltaE(a.hex, b.hex);
      const sameRole = a.roles.some((r) => b.roles.includes(r) && r !== "Seitenhintergrund");
      const chromatic = !/Weiß|grau|Schwarz/i.test(a.name + b.name);
      if (d < 7 || d > 18 || !sameRole || !chromatic) continue;
      const where = (c: typeof a) => [c.surface >= 0.01 ? `${Math.round(c.surface * 100)} % der Fläche` : "", c.buttons ? `${c.buttons} Buttons` : "", c.headings ? `${c.headings} Überschriften` : "", c.text >= 0.01 ? `${Math.round(c.text * 100)} % des Textes` : ""].filter(Boolean).join(", ");
      const first = (a.surface + a.text + a.buttons * 0.05) >= (b.surface + b.text + b.buttons * 0.05) ? a : b;
      qs.push({
        id: `color-${a.id}-${b.id}`,
        kind: "color",
        title: `Welches ${named(first.hex) ?? first.name} ist das richtige?`,
        sub: "Zwei fast gleiche Farben in derselben Rolle. Du entscheidest einmal, danach gilt es überall.",
        options: [
          { id: a.id, label: named(a.hex) ?? a.name, detail: `${a.hex} · ${where(a)}`, swatch: a.hex },
          { id: b.id, label: named(b.hex) ?? b.name, detail: `${b.hex} · ${where(b)}`, swatch: b.hex },
          { id: "both", label: "Beide behalten", detail: "Beide Werte bleiben im System, mit eigener Rolle." },
        ],
        recommended: first.id,
        evidence: [`Abstand ΔE ${d.toFixed(1)}`, `Gemeinsame Rolle: ${a.roles.filter((r) => b.roles.includes(r)).join(", ")}`],
        answer: null,
      });
      break;
    }
  }

  // 3) Hauptlogo, wenn das Modell unsicher war und es mehrere gibt
  if (logos.length >= 2 && (look?.logo.index === null || look?.logo.index === undefined)) {
    qs.push({
      id: "logo",
      kind: "logo",
      title: "Welches ist euer Hauptlogo?",
      sub: "Ich habe mehrere Kandidaten im Seitenkopf gefunden.",
      options: logos.slice(0, 3).map((l, i) => ({ id: l.id, label: `Logo ${i + 1}`, detail: l.alt || l.origin.slice(0, 60), image: l.src })),
      recommended: logos[0].id,
      evidence: logos.slice(0, 3).map((l) => l.origin.slice(0, 80)),
      answer: null,
    });
  }

  // 4) Überschriften in einer Systemschrift: oft nur Ersatz für die echte Hausschrift
  const head = brand.fonts.find((f) => f.role === "Überschriften");
  if (head && !head.loaded && qs.length < 4) {
    qs.push({
      id: "font",
      kind: "font",
      title: `Ist ${head.family} wirklich eure Schrift?`,
      sub: "Die Website lädt dafür keine eigene Schrift. Das ist oft nur ein Ersatz.",
      options: [
        { id: "yes", label: `Ja, ${head.family}`, detail: "So bleibt es." },
        { id: "own", label: "Nein, wir haben eine eigene", detail: "Ich frage später nach der Schriftdatei." },
      ],
      recommended: "yes",
      evidence: [`${head.family} ${head.weights.join("/")} in Überschriften, keine Webfont geladen`],
      answer: null,
    });
  }

  // 5) Offene Fragen des Modells
  for (const [i, q] of (texts?.questions ?? []).entries()) {
    if (qs.length >= 4 || q.options.length < 2) break;
    qs.push({
      id: `open-${i}`,
      kind: "open",
      title: q.question,
      sub: "Das lässt sich aus dem Material nicht sicher sagen.",
      options: q.options.slice(0, 3).map((o, k) => ({ id: `o${k}`, label: o, detail: "" })),
      recommended: `o${Math.max(0, q.options.indexOf(q.defaultChoice))}`,
      evidence: q.evidence.slice(0, 3),
      answer: null,
    });
  }
  return qs.slice(0, 4);
}
