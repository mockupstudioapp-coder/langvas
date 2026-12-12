import type { Decision, Dimension } from "./schema";
import type { Traits } from "./traits";
import { goalLabels } from "./briefing";

type Rule = { when: (t: Traits) => boolean; dimension: Dimension; statement: string; why: string; ref: string };

/**
 * Universelle Gestaltungsprinzipien, ausgelöst durch Wahrnehmungseigenschaften.
 * Sie gelten für jede Marke und jedes Medium mit diesen Eigenschaften. Stärke: lean.
 */
const rules: Rule[] = [
  { ref: "attention=glance", when: t => t.attention === "glance", dimension: "hierarchy",
    statement: "Eine Idee, ein Fokuspunkt. Die Kernbotschaft in wenigen Wörtern.", why: "Bei einem kurzen Blick bleibt nur das stärkste Element hängen." },
  { ref: "attention=scan", when: t => t.attention === "scan", dimension: "hierarchy",
    statement: "Klare Einstiegspunkte und Zwischenüberschriften, die allein schon die Geschichte erzählen.", why: "Beim Überfliegen liest man Anker, nicht Fließtext." },
  { ref: "attention=read", when: t => t.attention === "read", dimension: "typography",
    statement: "Lesbarkeit vor Ausdruck im Fließtext. Ausdruck in Titeln und Auftakten.", why: "Wer liest, braucht Ruhe im Satz." },
  { ref: "attention=interact", when: t => t.attention === "interact", dimension: "interaction",
    statement: "Was bedienbar ist, muss so aussehen. Marke zeigt sich in Rückmeldungen, Zuständen und Ton.", why: "Bei Bedienung geht Verständlichkeit vor Inszenierung." },
  { ref: "attention=watch", when: t => t.attention === "watch", dimension: "hierarchy",
    statement: "Eine Aussage pro Moment. Das Auge folgt einer Sache zur Zeit.", why: "Zuschauer können nicht zurückblättern." },
  { ref: "attention=immerse", when: t => t.attention === "immerse", dimension: "space",
    statement: "Atmosphäre zuerst, Information an den Stellen, wo Menschen anhalten.", why: "In Räumen erleben Menschen erst die Stimmung, dann Details." },
  { ref: "distance=far", when: t => t.distance === "far", dimension: "composition",
    statement: "Große Formen, starker Kontrast, wenig Elemente. Kleintext nur für den Nahbereich.", why: "Auf Distanz verschwinden Details." },
  { ref: "distance=room", when: t => t.distance === "room", dimension: "typography",
    statement: "Titel und Kernelemente aus einigen Metern lesbar halten.", why: "Das Medium wird aus Raumdistanz gesehen." },
  { ref: "time=sequential", when: t => t.time === "sequential", dimension: "composition",
    statement: "Wiederkehrende Struktur mit gezielten Abweichungen für Höhepunkte.", why: "In Abfolgen schafft Wiederholung Orientierung und Abweichung Spannung." },
  { ref: "time=timed", when: t => t.time === "timed", dimension: "motion",
    statement: "Marke und Kernbotschaft früh zeigen. Tempo und Übergänge aus dem Charakter der Marke ableiten.", why: "Viele sehen nur die ersten Sekunden." },
  { ref: "time=live", when: t => t.time === "live", dimension: "interaction",
    statement: "Die Gestaltung muss in vielen Zuständen und mit echten, wechselnden Inhalten funktionieren.", why: "Live-Medien zeigen nie nur den Idealfall." },
  { ref: "space=object", when: t => t.space === "object", dimension: "space",
    statement: "Als Objekt denken: Vorderseite, Seiten, Rückseite und wie es in der Hand oder im Regal liegt.", why: "Objekte werden gedreht und von mehreren Seiten gesehen." },
  { ref: "space=environment", when: t => t.space === "environment", dimension: "space",
    statement: "Hierarchie in Zonen planen: Fernwirkung, Annäherung, Nahbereich.", why: "Menschen bewegen sich durch Räume und sehen sie aus wechselnder Entfernung." },
  { ref: "canvas=adaptive", when: t => t.canvas === "adaptive", dimension: "composition",
    statement: "Ein System aus Bausteinen entwerfen, das sich neu anordnet. Die kleinste Ausprägung zuerst lösen.", why: "Dieselbe Gestaltung erscheint in vielen Größen." },
  { ref: "text=minimal", when: t => t.text === "minimal", dimension: "voice",
    statement: "Jedes Wort muss arbeiten. Bild und Form tragen die Botschaft mit.", why: "Es ist kaum Platz oder Zeit für Text." },
  { ref: "sound=present", when: t => t.sound === "present", dimension: "sound",
    statement: "Klang als Teil der Marke behandeln und das Medium trotzdem ohne Ton verständlich halten.", why: "Ton wird oft abgeschaltet." },
  { ref: "surroundings=competitive", when: t => t.surroundings === "competitive", dimension: "graphic-elements",
    statement: "Unverwechselbare Markenmerkmale stärker einsetzen als sonst, auch wenn sie im Alltag selten vorkommen.", why: "Im Umfeld der Konkurrenz entscheidet Zuordnung, nicht nur Auffallen." },
  { ref: "output=screen", when: t => t.output === "screen", dimension: "accessibility",
    statement: "Kontraste für Text nach WCAG AA, Text nicht nur im Bild.", why: "Bildschirme, Lichtverhältnisse und Menschen sind verschieden." },
  { ref: "output=physical", when: t => t.output === "physical", dimension: "production",
    statement: "Material, Licht und Verarbeitung als Gestaltungsmittel mitdenken.", why: "Physische Medien wirken über Oberfläche und Haptik." },
];

export function universalDecisions(traits: Traits, goal: keyof typeof goalLabels): Decision[] {
  const out: Decision[] = [{
    id: "u-goal", dimension: "intent", layer: "universal", strength: "strong", confidence: "medium",
    statement: "Alles ordnet sich dem Ziel unter: " + goalLabels[goal] + ".",
    rationale: "Das Ziel entscheidet, was zuerst gesehen wird und was weggelassen werden kann.",
    evidence: [{ kind: "briefing", ref: "objective.goal", note: goal }],
  }];
  for (const r of rules) if (r.when(traits)) out.push({
    id: "u-" + r.ref.replace("=", "-"), dimension: r.dimension, statement: r.statement, rationale: r.why,
    layer: "universal", strength: "lean", confidence: "high", evidence: [{ kind: "trait", ref: r.ref }],
  });
  return out;
}

/** Dimensionen, die ein Medium mit diesen Eigenschaften überhaupt braucht. */
export function relevantDimensions(t: Traits): Set<Dimension> {
  const set = new Set<Dimension>(["intent", "philosophy", "hierarchy", "composition", "typography", "color", "imagery", "graphic-elements", "voice", "production"]);
  if (t.time === "timed" || t.time === "live") set.add("motion");
  if (t.space !== "flat" || t.attention === "immerse") set.add("space");
  if (t.sound === "present") set.add("sound");
  if (t.attention === "interact" || t.time === "live") set.add("interaction");
  if (t.output === "screen" || t.output === "mixed") set.add("accessibility");
  return set;
}
