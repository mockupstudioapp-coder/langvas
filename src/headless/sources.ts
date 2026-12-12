import { z } from "zod";
import { DirectionError } from "./memory";

const id = z.string().trim().min(1).max(128);
const name = z.string().max(512);
const named = z.strictObject({ id, name });
export const sourceFrame = named.extend({
  sections: z.array(name).max(20).default([]),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional()
    .describe("Optionaler Hash der sichtbaren Anordnung und Stile ohne Frame-ID. Bei gleicher Messung Kopien prüfen."),
});
export const sourcePage = named.extend({
  frames: z.array(sourceFrame).max(1000).default([]),
});
export const sourceInput = z.strictObject({
  pages: z.array(sourcePage).min(1).max(500).describe("Seiten in Dateireihenfolge, einschließlich Abschnittstrennern. Frame-Pfade enthalten die umgebenden Sections."),
});

function normalize(text: string) {
  return text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, " ").trim();
}

// Only explicit provenance markers. A year, a higher V-number, "final" or a large
// number of copies cannot establish an active identity. No style rules per customer.
const markers = {
  external: /\b(research|competitors?|wettbewerb|mood ?boards?|inspiration|references?|referenzen|competitive analysis)\b/,
  legacy: /\b(archiv(e|ed)?|legacy|deprecated|outdated|old|veraltet|alte[rs]? ci|altbestand|obsolete|previous ci|pre launch|not built|not current|nicht aktuell|nicht mehr aktuell)\b/,
  draft: /\b(drafts?|wip|explorations?|alternatives?|entwurf|entwurfe|experiments?|do not print|work in progress|working|ideen|unreleased|awaiting approval|not approved|nicht freigegeben)\b/,
  current: /\b(current|live|approved|production|aktuell(e|er|es)?|freigegeben|released|published)\b/,
  guide: /\b(brand ?guides?|brand ?guidelines?|style ?guides?|design systems?|brand manuals?|foundations|markenhandbuch)\b/,
  contextual: /\b(collabs?|partnerships?|partners?|kooperation(en)?|campaigns?|kampagne[n]?|co branding|seasonal|saisonal)\b/,
};
type Signal = keyof typeof markers;
const labels = Object.keys(markers) as Signal[];

export function classify(path: string[]) {
  const values = path.map(normalize);
  const signals = labels.filter(key => values.some(value => markers[key].test(value)));
  const has = (key: Signal) => signals.includes(key);
  const stale = has("legacy") || has("draft");
  const bucket = has("external") ? "external"
    : has("current") && stale ? "conflict"
    : has("legacy") ? "legacy" : has("draft") ? "draft"
    : has("contextual") ? "contextual" : has("guide") ? "guide"
    : has("current") ? "current" : "unknown";
  return { bucket, signals };
}

export function inspectSources(input: z.infer<typeof sourceInput>) {
  const ids = new Set<string>();
  const byHash = new Map<string, string[]>();
  const register = (key: string) => {
    if (ids.has(key)) throw new DirectionError("Seiten- und Frame-IDs müssen eindeutig sein.");
    ids.add(key);
  };
  let section = "";
  const pages = input.pages.map(page => {
    register(page.id);
    // Figma has no native page hierarchy. Only treat empty, explicitly
    // delimited headings as a group, not every page named "Archive".
    if (!page.frames.length && /^\s*[-—–=]{2,}\s*.+?\s*[-—–=]{2,}\s*$/u.test(page.name)) {
      section = page.name;
      return { id: page.id, name: page.name, bucket: "divider", signals: [], frames: [] };
    }
    const root = [section, page.name];
    const frames = page.frames.map(f => {
      register(f.id);
      if (f.fingerprint) {
        const list = byHash.get(f.fingerprint) ?? [];
        list.push(f.id);
        byHash.set(f.fingerprint, list);
      }
      return { id: f.id, name: f.name, sections: f.sections, ...classify([...root, ...f.sections, f.name]) };
    });
    return { id: page.id, name: page.name, section, ...classify(root), frames };
  });
  const count = (rows: { bucket: string }[]) => {
    const totals: Record<string, number> = {};
    for (const row of rows) totals[row.bucket] = (totals[row.bucket] ?? 0) + 1;
    return totals;
  };
  return {
    counts: { pages: count(pages), frames: count(pages.flatMap(p => p.frames)) },
    possibleCopies: [...byHash.values()].filter(list => list.length > 1),
    pages,
    policy: "Vorauswahl anhand von Beschriftungen. Aktuell gilt nur als Kandidat. Leitfäden gegen Anwendungen prüfen, Kampagnen und Kooperationen getrennt auswerten. Kein automatischer Eintrag ins Markengedächtnis.",
  };
}

type Trace = { frameId: string; layerId: string; originId?: string };
// Group transitively. A variant can be both a frame copy and an instance of a shared component.
export function provenance(rows: Trace[], copies: Map<string, string>) {
  const parent = new Map<string, string>();
  function root(s: string): string {
    const next = parent.get(s);
    return next === undefined ? s : root(next);
  }
  for (const o of rows) {
    const a = root("frame/" + (copies.get(o.frameId) ?? o.frameId));
    const b = root("source/" + sourceId(o));
    if (a !== b) parent.set(b, a);
  }
  const representative = new Map<string, string>();
  for (const o of [...rows].sort((a,b) => a.layerId.localeCompare(b.layerId))) {
    const group = root("source/" + sourceId(o));
    if (!representative.has(group)) representative.set(group, o.layerId);
  }
  return (o: Trace) => representative.get(root("source/" + sourceId(o)))!;
}

export function sourceId(o: Trace) {
  // Instances of one master layer typically differ only in their instance prefix.
  const instance = /^I[\d:;]+;(\d+:\d+)$/.exec(o.layerId);
  return o.originId ?? instance?.[1] ?? o.layerId;
}
