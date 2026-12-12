import { DirectionError } from "@/headless/memory";
import { matchModules, modules, normalize, type MediumModule } from "./modules";
import type { Assumption, Briefing, MediumProfile, Question } from "./schema";
import { defaultTraits, traitLabels, traitNames, type TraitName, type Traits, type TraitSource } from "./traits";

// Bei widersprüchlichen Modulen gilt der anspruchsvollere Wert: ein Video in Social bleibt zeitbasiert.
const demanding: Partial<{ [K in TraitName]: Traits[K][] }> = {
  time: ["timed", "live", "sequential", "static"],
  space: ["environment", "object", "flat"],
  sound: ["present", "none"],
  surroundings: ["competitive", "own"],
};

const goals: [NonNullable<NonNullable<Briefing["objective"]>["goal"]>, RegExp][] = [
  ["conversion", /\b(anmeld\w*|kauf\w*|bestell\w*|buch(en|ung)\w*|registrier\w*|download\w*|termin\w*|bewerb\w*|sign up|buy|order)\b/],
  ["engage", /\b(einladung\w*|mitmach\w*|teilnehm\w*|feier\w*|event\w*|community|abstimm\w*)\b/],
  ["inform", /\b(informier\w*|erklar\w*|anleitung\w*|hinweis\w*|bericht\w*|anderung\w*|uberblick\w*|zahlen)\b/],
  ["retain", /\b(danke\w*|treue\w*|bestandskund\w*|wiederkehr\w*)\b/],
  ["awareness", /\b(launch\w*|neu\w*|einfuhr\w*|eroffn\w*|bekannt\w*|marke\w*|kampagne\w*)\b/],
];
export const goalLabels = {
  awareness: "Aufmerksamkeit und Bekanntheit", consideration: "Interesse und Abwägung", conversion: "eine konkrete Handlung",
  inform: "verständliche Information", engage: "Beteiligung", retain: "Bindung",
};

/**
 * Hinweise auf einzelne Eigenschaften, unabhängig von einem Medium. So bekommt auch ein unbekanntes
 * Medium Eigenschaften, wenn das Briefing etwas über die Situation sagt. Zusammensetzungen erlaubt.
 */
const cues: { trait: TraitName; value: string; re: RegExp }[] = [
  { trait: "space", value: "environment", re: /(foyer|lobby|\bhalle|\braum\b|\braume\b|eingangsbereich|empfang|fassade|gelande|bahnhof|schaufenster|messe\b|installation)/ },
  { trait: "space", value: "object", re: /(verpackung|\bobjekt|gegenstand|tasse|becher|textil|shirt|merch)/ },
  { trait: "output", value: "projection", re: /(projektion|projizier|beamer|leinwand)/ },
  { trait: "output", value: "physical", re: /(\bmaterial|\bholz\b|metall|\bstoff\b|folie|\bduft|geruch)/ },
  { trait: "time", value: "timed", re: /(video|bewegt|animiert|\bsekunden\b|\bminuten\b)/ },
  { trait: "attention", value: "interact", re: /(interaktiv|\bklick|antipp|beruhr|bedien|qr code)/ },
  { trait: "attention", value: "immerse", re: /(erlebnis|eintauch|atmosphar|immersiv)/ },
  { trait: "sound", value: "present", re: /(\bton\b|klang|musik|sound|audio|gerausch)/ },
  { trait: "surroundings", value: "competitive", re: /(\bregal|\bfeed\b|konkurrenz|wettbewerb)/ },
  { trait: "text", value: "long", re: /(\bbericht|artikel|ausfuhrlich)/ },
  { trait: "distance", value: "far", re: /(von weitem|aus der ferne|fernwirkung|weithin sichtbar)/ },
];

function meters(text: string) {
  const m = normalize(text).match(/(\d+(?:[.,]\d+)?)\s*(m|meter|metern|cm|km)\b/);
  if (!m) return undefined;
  const n = parseFloat(m[1].replace(",", "."));
  return m[2] === "cm" ? n / 100 : m[2] === "km" ? n * 1000 : n;
}

export function reviewBriefing(b: Briefing) {
  if (b.mode === "free" && (b.brandId || b.productId)) throw new DirectionError("Free arbeitet ohne Marke. brandId und productId weglassen.");
  if (b.explore && b.mode !== "explore") throw new DirectionError("explore.dimensions nur im Modus explore angeben.");
  const assumptions: Assumption[] = [];
  const questions: Question[] = [];
  const d = b.deliverable;
  const label = d.medium ?? d.format?.name;

  let chosen: { module: MediumModule; matchedBy: "briefing" | "keyword" }[];
  if (d.modules?.length) {
    chosen = d.modules.map(id => {
      const module = modules.find(m => m.id === id);
      if (!module) throw new DirectionError("Unbekanntes Medienmodul. Verfügbare IDs liefert list_medium_modules.");
      return { module, matchedBy: "briefing" as const };
    });
  } else if (label) {
    chosen = matchModules([d.medium, d.format?.name].filter(Boolean).join(" ")).map(module => ({ module, matchedBy: "keyword" as const }));
  } else {
    chosen = matchModules([b.brief, b.context?.environment].filter(Boolean).join(" ")).map(module => ({ module, matchedBy: "keyword" as const }));
    if (chosen.length) assumptions.push({ field: "deliverable.medium", value: chosen.map(c => c.module.label).join(" + "),
      why: "Kein Medium angegeben. Aus Stichworten im Briefing abgeleitet.", confidence: "low" });
  }

  const traits = { ...defaultTraits };
  const sources = Object.fromEntries(traitNames.map(k => [k, "default"])) as Record<TraitName, TraitSource>;
  const set = <K extends TraitName>(k: K, v: Traits[K], source: TraitSource) => { traits[k] = v; sources[k] = source; };
  for (const { module } of chosen) {
    for (const k of traitNames) {
      const v = module.traits[k];
      if (!v) continue;
      const order = demanding[k] as string[] | undefined;
      const keep = sources[k] === "module" && (!order || order.indexOf(traits[k]) <= order.indexOf(v));
      if (!keep) set(k, v as never, "module");
    }
  }
  // Angaben zur Nutzungssituation schlagen Moduldaten.
  const ctx = b.context;
  const situation = normalize([d.medium, d.format?.name, ctx?.environment, b.brief].filter(Boolean).join(" "));
  for (const c of cues) if (sources[c.trait] === "default" && c.re.test(situation)) set(c.trait, c.value as never, "context");
  if (traits.space === "environment" && sources.distance === "default") set("distance", "room", "context");
  const distance = meters([ctx?.viewingDistance, ctx?.environment].filter(Boolean).join(" "));
  if (distance !== undefined) set("distance", distance < 0.8 ? "hand" : distance < 2 ? "screen" : distance < 6 ? "room" : "far", "context");
  if (ctx?.dwellSeconds !== undefined) set("attention", ctx.dwellSeconds < 4 ? "glance" : ctx.dwellSeconds < 30 ? "scan" : "read", "context");
  if (d.format?.durationSeconds) set("time", "timed", "context");
  else if ((d.format?.pages ?? 1) > 1 && sources.time !== "module") set("time", "sequential", "context");
  if (d.format?.unit === "px" && sources.output === "default") set("output", "screen", "context");
  if (d.format?.variants?.length && sources.canvas === "default") set("canvas", "adaptive", "context");
  for (const k of traitNames) {
    const v = d.traits?.[k];
    if (v) set(k, v as never, "briefing");
  }

  const known = chosen.length > 0;
  const guessed = traitNames.filter(k => sources[k] === "default");
  if (!label && !known) {
    questions.push({ priority: "blocking", question: "Was soll entstehen und wo begegnet man ihm?",
      why: "Ohne Medium lassen sich nur markenweite Entscheidungen treffen.", assumedMeanwhile: "Ein statisches Motiv für den Bildschirm." });
  } else if (!known && guessed.length >= 3) {
    questions.push({ priority: "improves", question: "Wie wird „" + label + "“ wahrgenommen: aus welcher Entfernung, wie lange, bewegt oder interaktiv?",
      why: "Das Medium ist Langvas nicht bekannt. Die Antwort macht Hinweise zu Hierarchie und Raum genauer.",
      assumedMeanwhile: guessed.map(k => traitLabels[k] + " " + traits[k]).join(", ") });
  }
  if (guessed.length && (!known || guessed.some(k => k === "distance" || k === "attention"))) {
    assumptions.push({ field: "deliverable.traits", value: guessed.map(k => traitLabels[k] + ": " + traits[k]).join(", "),
      why: known ? "Nicht im Briefing und nicht im Modul festgelegt." : "Unbekanntes Medium. Vorsichtige Standardwerte.", confidence: "low" });
  }

  let goal = b.objective?.goal;
  if (!goal) {
    const text = normalize(b.brief);
    goal = goals.find(([, re]) => re.test(text))?.[0];
    if (goal) assumptions.push({ field: "objective.goal", value: goal, why: "Aus Formulierungen im Briefing abgeleitet.", confidence: "medium" });
    else {
      goal = "awareness";
      assumptions.push({ field: "objective.goal", value: goal, why: "Kein Ziel erkennbar. Aufmerksamkeit als vorsichtige Annahme.", confidence: "low" });
      questions.push({ priority: "improves", question: "Was soll die Zielgruppe danach denken, fühlen oder tun?",
        why: "Das Ziel bestimmt, was zuerst gesehen wird.", assumedMeanwhile: goalLabels.awareness });
    }
  }
  if (!b.audience?.who) assumptions.push({ field: "audience.who", value: b.brandId ? "Bestehende Zielgruppe der Marke" : "Allgemeines Publikum",
    why: "Keine Zielgruppe angegeben.", confidence: "low" });
  if (!d.format && known) {
    const need = chosen.flatMap(c => c.module.needs)[0];
    if (need) questions.push({ priority: "beforeProduction", ...need });
  }

  const rank = { blocking: 0, beforeProduction: 1, improves: 2 };
  questions.sort((a, b2) => rank[a.priority] - rank[b2.priority]);
  const medium: MediumProfile = {
    label: label ?? (known ? chosen.map(c => c.module.label).join(" + ") : "unbestimmt"),
    known, modules: chosen.map(c => ({ id: c.module.id, label: c.module.label, matchedBy: c.matchedBy })),
    traits, traitSources: sources,
  };
  return { medium, modules: chosen.map(c => c.module), goal, assumptions, questions: questions.slice(0, 3) };
}
export type BriefingReview = ReturnType<typeof reviewBriefing>;
