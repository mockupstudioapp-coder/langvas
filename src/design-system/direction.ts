import { WEIGHT_LABEL, WeightSchema } from "@/contract/brand-essence";
import type { BrandKit } from "@/contract/brand-kit";
import { aspects, media, mediumSchema, type Medium, type Exemplar } from "@/contract/exemplars";

type Profile = NonNullable<BrandKit["directionProfile"]>;
export interface Direction {
  medium: Medium;
  world?: string;
  style: string;
  guidance: string[];
  exemplars: Exemplar[];
  inactiveColors?: string[];
}

const normalize = (s: string) => s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, " ").trim();
const formatNames = new Map<string, Medium>([
  ["print", "print"], ["druck", "print"], ["plakat", "print"], ["social", "social"], ["social media", "social"],
  ["instagram", "social"], ["web", "web"], ["website", "web"], ["email", "email"], ["e mail", "email"],
  ["prasentation", "presentation"], ["produktbild", "product"],
]);
const topics = {
  retail: /\b(retail|pos|point of sale|supermarkt|ladenfenster|schaufenster|buchhandel|regal\w*|handel|ladenlokal|kasse)\b/,
  event: /\b(event\w*|konzert\w*|festival\w*|sommerfest|veranstaltung\w*|eroffnung|party|lesung)\b/,
  weihnachten: /\b(weihnacht\w*|advent\w*|christmas|xmas)\b/,
  sommer: /\b(sommer\w*|summer)\b/,
  produkt: /\b(produkt\w*|product\w*|launch|neuheit\w*|sorten\w*)\b/,
};

function matches(scope: string, text: string) {
  const keyword = normalize(scope);
  if (!keyword) return false;
  if ((" " + text + " ").includes(" " + keyword + " ")) return true;
  return Object.entries(topics).some(([label, re]) => label === keyword && re.test(text));
}

export function asExemplars(kit: BrandKit): Exemplar[] {
  return kit.examples.flatMap(e => {
    const m = mediumSchema.safeParse(e.format);
    if (!m.success || !e.src || !e.focus?.length || !e.why.trim()) return [];
    return [{ ...e, medium: m.data, scope: e.scope ?? "", src: e.src, focus: e.focus }];
  });
}

const share = { dominant: "dominant", supporting: "ergänzend", accent: "Akzent", rare: "wenig Fläche" };
function colorHint(c: Profile["colors"][number]) {
  const uses = c.uses.map(u => WEIGHT_LABEL[u.weight] + " als " + u.as);
  return [c.name, c.role, share[c.share], ...uses, c.context, c.confidence === "low" && "unsicher"].filter(Boolean).join(" · ");
}

/** Deterministische Auswahl. Das Zielformat steht fest, der Freitext ergänzt den Einsatzort. */
export function selectDirection(profile: Profile | undefined, examples: Exemplar[], medium: Medium, brief: string, application?: string): Direction {
  const preferred = normalize(application ?? "");
  const text = normalize([application, brief].join(" "));
  // Ein im Text erwähntes anderes Medium soll das gewählte Zielformat nicht überschreiben.
  const relevant = (k: string) => {
    const key = normalize(k);
    const target = formatNames.get(key);
    return target ? target === medium : matches(key, text);
  };
  const score = (e: Exemplar) => (e.scope && matches(e.scope, preferred) ? 4 : e.scope ? 2 : 0) + Number(e.medium === medium);
  const exemplars = examples.filter(e => (e.medium === "any" || e.medium === medium) && (!e.scope || matches(e.scope, text)))
    .sort((a,b) => score(b) - score(a)).slice(0, 3);

  const relevance = (w: Profile["worlds"][number]) => {
    const direct = preferred && w.when.some(k => matches(k, preferred));
    const hit = w.when.some(relevant);
    const broad = w.when.some(k => /^(immer|alle|allgemein|uberall|always|standard)$/.test(normalize(k)));
    return (direct ? 15 : hit ? 10 : broad ? 5 : 0) - WeightSchema.options.indexOf(w.weight);
  };
  const world = profile?.worlds.filter(w => w.weight !== "never" && relevance(w) > 0).sort((a,b) => relevance(b)-relevance(a))[0];
  const mediumInfo = profile?.media.find(m => m.id === medium);
  const colors = profile?.colors.filter(c => !c.context || relevant(c.context) ||
    c.context.split(",").some(part => relevant(part.trim().replace(/^(?:nur für |nur |für )/i, ""))));
  // Eine Farbe mit einer weiteren, allgemeinen Rolle bleibt Teil der Palette.
  const active = new Set(colors?.map(c => c.color));
  const inactiveColors = profile?.colors.filter(c => !active.has(c.color)).map(c => c.color);
  const guidance = [
    mediumInfo?.status === "source" ? media[medium] + " · belegt" : media[medium] + " · Übertragung aus der Marke",
    ...(mediumInfo?.status === "missing" ? [] : mediumInfo?.differences ?? []),
    ...(colors?.map(colorHint) ?? []),
  ];
  return {
    medium, exemplars, guidance, inactiveColors, world: world?.name,
    style: world ? [world.name, WEIGHT_LABEL[world.weight], world.look, world.never.length ? "Vermeiden · " + world.never.join(", ") : ""].filter(Boolean).join(" · ") : "",
  };
}

export function directionFor(kit: BrandKit, format: "story-9x16" | "poster-a4", brief: string) {
  if (!kit.directionProfile) return undefined;
  return selectDirection(kit.directionProfile, asExemplars(kit), format === "story-9x16" ? "social" : "print", brief);
}

export function withDirection(kit: BrandKit, direction?: Direction): BrandKit {
  if (!direction) return kit;
  const inactive = new Set(direction.inactiveColors);
  const colors = Object.fromEntries(Object.entries(kit.colors).filter(([k]) => !inactive.has(k)));
  const pairings = kit.pairings.filter(p => !inactive.has(p.background))
    .map(p => ({ ...p, foreground: p.foreground.filter(k => !inactive.has(k)) })).filter(p => p.foreground.length);
  return { ...kit, colors, pairings, imageStyle: direction.style, essence: [kit.essence, ...direction.guidance].join("\n") };
}

export function describeExample(e: Exemplar) {
  return e.focus.map(a => aspects[a]).join(", ") + " — " + e.why;
}
