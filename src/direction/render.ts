import type { UniversalDirection } from "./compose";
import { dimensions, type Decision, type Strength } from "./schema";
import { traitLabels, traitNames } from "./traits";

const strengthLabel: Record<Strength, string> = {
  fixed: "fest", strong: "stark", lean: "Tendenz", option: "Möglichkeit", open: "offen", avoid: "vermeiden",
};
const layerLabel = { universal: "universal", brand: "Marke", context: "Kontext", medium: "Medium", production: "Produktion", freedom: "Spielraum" };
const transferLabel = { portable: "überall", translate: "übersetzen", local: "nur hier belegt" };

function line(d: Decision) {
  const tags = [strengthLabel[d.strength], layerLabel[d.layer], d.significance === "signature" ? "Signatur" : d.significance === "core" ? "prägend" : null,
    d.frequency ? "Häufigkeit: " + d.frequency : null, d.transfer ? transferLabel[d.transfer] : null].filter(Boolean).join(" · ");
  return "- **" + d.statement + "** (" + tags + ", `" + d.id + "`)\n  " + d.rationale + (d.latitude ? " Spielraum: " + d.latitude : "");
}

/** Dieselbe Richtung als Text, für Modelle und Werkzeuge ohne JSON-Verständnis. */
export function renderDirection(x: UniversalDirection) {
  const out: string[] = [];
  out.push("# Creative Direction" + (x.brand ? ": " + x.brand.name : "") + " · " + x.medium.label);
  out.push("Modus: " + x.mode + (x.experimental ? " (experimentell)" : "") + ". Format: " + x.schema + ".");
  out.push("## Absicht\n- Ziel: " + x.intent.goalLabel + "\n- Erster Eindruck: " + x.intent.firstImpression +
    (x.intent.keyMessage ? "\n- Kernbotschaft: " + x.intent.keyMessage : "") + (x.intent.action ? "\n- Handlung: " + x.intent.action : "") +
    (x.intent.audience ? "\n- Zielgruppe: " + x.intent.audience : ""));
  out.push("## Medium\n" + traitNames.map(k => "- " + traitLabels[k] + ": " + x.medium.traits[k] + (x.medium.traitSources[k] === "default" ? " (angenommen)" : "")).join("\n") +
    (x.medium.modules.length ? "\n- Module: " + x.medium.modules.map(m => m.label).join(", ") : "\n- Kein Modul, das Medium läuft über seine Eigenschaften.") +
    (x.medium.nearestEvidence ? "\n- Verwandtestes belegtes Medium: " + x.medium.nearestEvidence.medium : ""));
  out.push("## Idee\n" + x.concept.task + (x.concept.mustCarry.length ? "\n\nPflichtinhalte\n" + x.concept.mustCarry.map(s => "- " + s).join("\n") : "") +
    (x.concept.anchors.length ? "\n\nAnregungen für die Wiedererkennung\n" + x.concept.anchors.map(s => "- " + s).join("\n") : "") +
    (x.concept.opportunities.length ? "\n\nChancen:\n" + x.concept.opportunities.map(s => "- " + s).join("\n") : ""));
  const groups = new Map<string, Decision[]>();
  for (const d of x.decisions) groups.set(d.dimension, [...(groups.get(d.dimension) ?? []), d]);
  out.push("## Entscheidungen\n" + [...groups].map(([dim, ds]) => "### " + dimensions[dim as keyof typeof dimensions] + "\n" + ds.map(line).join("\n")).join("\n"));
  out.push("## Spielraum\n" + x.freedom.summary);
  if (x.visualMemory.length) out.push("## Gesehene Beispiele aus früheren Aufträgen\n"+x.visualMemory.map(r=>"- "+r.id+" · "+r.take+" ("+r.why+"). Ausklammern · "+r.avoid).join("\n"));
  if (x.references.length) out.push("## Vorbilder\n" + x.references.map(r => "- " + r.title + " (`" + r.id + "`): übernehmen " +
    (r.borrow.join(", ") || "nichts direkt") + (r.translate.length ? ", sinngemäß " + r.translate.join(", ") : "") + ". " + r.why).join("\n"));
  if (x.briefing.assumptions.length) out.push("## Annahmen\n" + x.briefing.assumptions.map(a => "- " + a.field + ": " + a.value + " (" + a.why + ")").join("\n"));
  if (x.questions.length) out.push("## Offene Fragen\n" + x.questions.map(q => "- " + q.question + " [" + q.priority + "] " + q.why +
    (q.assumedMeanwhile ? " Bis dahin: " + q.assumedMeanwhile : "")).join("\n"));
  out.push("## Prüfen\n" + x.evaluation.map(e => "- " + e.criterion + " " + e.how).join("\n"));
  out.push("## Für den ausführenden Agenten\nVorrang: " + x.handoff.precedence.join(" > ") + ".\n" + x.handoff.instructions.map(s => "- " + s).join("\n"));
  return out.join("\n\n");
}
