import { z } from "zod";
import { DirectionError } from "./memory";
import { inspectSources, sourceInput } from "./sources";

const label = z.string().trim().min(1).max(128);
const length = z.number().positive().max(1e6);
const key = (v: string) => v.trim().toLowerCase().normalize("NFC");
const round = (v: number) => Math.round(v * 100) / 100;
const placement = z.strictObject({
  context: label.describe("Vergleichbarer Einsatz, etwa Produktseite mobil oder eine konkrete Kampagne."),
  role: label.describe("Semantische Rolle laut Ebeneninhalt, z. B. Titel, Preis oder CTA. Keine Rangfolge nach Größe."),
  frameWidth: length,
  boxWidth: length.describe("Breite der Textbox, kein Maß für die tatsächlich eingefärbten Pixel."),
  fontSize: length,
  family: label, style: label,
  trackingPct: z.number().min(-100).max(1000).optional(),
  leadingPct: z.number().positive().max(1000).optional(),
  color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
});
const source = { frameId: label, layerId: label };
const observation = placement.extend({
  ...source,
  originId: label.optional().describe("Gemeinsame Quelle für Varianten, z. B. Vorlagen- oder Komponenten-ID."),
});
const declaration = z.strictObject({
  ...source, role: label, family: label, style: label.optional(),
  kind: z.enum(["intended", "stand-in", "provisional"]),
  evidence: z.string().trim().min(1).max(360).describe("Konkrete Aussage aus dem Leitfaden. Keine aus Häufigkeit geschlossene Freigabe."),
  context: label.optional(),
});
export const grammarInput = sourceInput.extend({
  observations: z.array(observation).min(1).max(400),
  declarations: z.array(declaration).max(60).default([]),
  candidate: placement.optional().describe("Separater Testfall. Fließt niemals in die Stichprobe ein."),
});

type Sample = z.infer<typeof observation>;
function metrics(o: z.infer<typeof placement>) {
  return {
    boxWidthPct: round(100 * o.boxWidth / o.frameWidth),
    fontSizePct: round(100 * o.fontSize / o.frameWidth),
    trackingPct: o.trackingPct, leadingPct: o.leadingPct,
  };
}

// Group transitively. A variant can be both a frame copy and an instance of a shared component.
function provenance(rows: Sample[], copies: Map<string, string>) {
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
  return (o: Sample) => representative.get(root("source/" + sourceId(o)))!;
}

function range(values: number[]) {
  return values.length ? { min: Math.min(...values), max: Math.max(...values), measured: values.length } : null;
}

function sourceId(o: Sample) {
  // Instances of one master text layer typically differ only in their instance prefix.
  const instance = /^I[\d:;]+;(\d+:\d+)$/.exec(o.layerId);
  return o.originId ?? instance?.[1] ?? o.layerId;
}

export function analyzeGrammar(input: z.infer<typeof grammarInput>) {
  const index = inspectSources(input);
  const frames = new Map(index.pages.flatMap(p => p.frames.map(f => [f.id, f] as const)));
  const copies = new Map(index.possibleCopies.flatMap(ids => ids.map(id => [id, ids[0]] as const)));
  const seen = new Set<string>();
  const excluded: { layerId: string; reason: string }[] = [];
  const usable = (item: { frameId: string; layerId: string }, guide: boolean) => {
    const frame = frames.get(item.frameId);
    if (!frame) throw new DirectionError("Beleg ohne zugehörigen Frame im Quellenverzeichnis.");
    if (seen.has(item.layerId)) throw new DirectionError("Ebenen-ID mehrfach belegt.");
    seen.add(item.layerId);
    if (guide ? frame.bucket === "guide" : ["unknown", "current", "contextual"].includes(frame.bucket)) return true;
    excluded.push({ layerId: item.layerId, reason: frame.bucket });
    return false;
  };
  const notes = input.declarations.filter(note => usable(note, true));
  const groups = new Map<string, Sample[]>();
  for (const o of input.observations) {
    if (!usable(o, false)) continue;
    const id = JSON.stringify([key(o.context), key(o.role), frames.get(o.frameId)?.bucket]);
    const group = groups.get(id) ?? [];
    group.push(o);
    groups.set(id, group);
  }

  const profiles = [...groups.values()].map(rows => {
    const { role, context, frameId } = rows[0];
    const bucket = frames.get(frameId)!.bucket;
    const applies = (x: { role: string; context?: string }) => key(x.role) === key(role) && (!x.context || key(x.context) === key(context));
    const guidance = notes.filter(applies);
    const candidate = input.candidate && applies(input.candidate) ? metrics(input.candidate) : undefined;
    const representative = provenance(rows, copies);
    const samples = rows.map(o => {
      const origin = sourceId(o);
      const group = representative(o);
      const repeated = group !== o.layerId;
      const relevant = guidance.filter(n => key(n.family) === key(o.family) && (!n.style || key(n.style) === key(o.style)));
      const kinds = new Set(relevant.map(n => n.kind));
      const status = kinds.size > 1 ? "conflict" : relevant[0]?.kind ?? (guidance.some(n => n.kind === "intended") ? "unresolved" : "observed");
      return { frameId: o.frameId, layerId: o.layerId, origin, group, repeated, family: o.family, style: o.style,
        color: o.color?.toUpperCase(), status, ...metrics(o) };
    });
    const independent = samples.filter(s => !s.repeated);
    const consistent = (field: "family" | "style" | "color" | "trackingPct" | "leadingPct") => {
      const first = samples[0][field];
      return independent.length >= 2 && first !== undefined && samples.every(s => s[field] === first)
        ? [{ field, value: first }] : [];
    };
    const shared = (["family", "style", "color", "trackingPct", "leadingPct"] as const).flatMap(consistent);
    const ranges = (["boxWidthPct", "fontSizePct", "trackingPct", "leadingPct"] as const).map(metric => {
      const observed = range(samples.flatMap(s => s[metric] === undefined ? [] : [s[metric]]));
      // Do not pick a convenient measurement when variants disagree within a single source.
      const distinct = range(independent.flatMap(s => {
        const value = s[metric];
        return value !== undefined && samples.every(t => t.group !== s.group || t[metric] === value) ? [value] : [];
      }));
      const value = candidate?.[metric];
      const position = value === undefined || !distinct || distinct.measured < 2 ? undefined
        : value < distinct.min ? "below" : value > distinct.max ? "above" : "within";
      return { metric, observed, distinct, value, position };
    });
    return { role, context, bucket, instances: samples.length, independentSources: independent.length,
      guidance, samples, ranges, shared, needsReview: bucket !== "current" || independent.length < 2 ||
        samples.some(s => s.status !== "intended") };
  });
  return { profiles, excluded, declarations: notes,
    policy: "Messwerte und Aussagen bleiben getrennt. Bereiche sind beschreibend. Keine automatische Freigabe oder Bewertung der Qualität. Fehlende Messungen bleiben offen.",
  };
}
