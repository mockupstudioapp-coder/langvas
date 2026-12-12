import type { UniversalDirection } from "@/direction/compose";
import { dimensions } from "@/direction/schema";

export function creativeCheck(
  d: UniversalDirection,
  task: "create" | "adapt" | "correct" | "advice",
  originals: string[],
) {
  const b = d.briefing.given,
    t = d.medium.traits;
  const fleeting =
    t.attention === "glance" || t.distance === "far" || (b.context?.dwellSeconds ?? Infinity) <= 3;
  const message = d.intent.keyMessage,
    action = d.intent.action;
  const goalTest = {
    awareness: "Was bleibt nach dem ersten Blick in Erinnerung?",
    consideration: "Welcher sichtbare Beleg macht das Angebot für diese Menschen interessant?",
    conversion: "Ist der nächste Schritt sichtbar und ohne Erklärung verständlich?",
    inform: "Welche Information lässt sich anschließend korrekt wiedergeben?",
    engage: "Was lädt zum Mitmachen ein und wie reagiert das Medium darauf?",
    retain: "Welches vertraute Detail stellt die Verbindung zur bisherigen Erfahrung her?",
  }[d.intent.goal];
  const tests = [
    {
      id: "purpose",
      question: goalTest,
      expected: b.objective?.success ?? message ?? action ?? d.intent.goalLabel,
    },
    ...(action
      ? [
          {
            id: "action",
            question: "Ist diese Handlung tatsächlich möglich und erkennbar?",
            expected: action,
          },
        ]
      : []),
    ...(fleeting
      ? [
          {
            id: "exposure",
            question: "Was erkennt man ohne Detailtext aus der vorgesehenen Entfernung?",
            expected: message ?? d.intent.firstImpression,
          },
        ]
      : []),
    ...(t.time === "timed" || t.time === "sequential"
      ? [
          {
            id: "sequence",
            question: "Was ändert sich zwischen Anfang und Schluss?",
            expected: message ?? d.intent.goalLabel,
          },
        ]
      : []),
    ...d.visualMemory.map((v) => ({
      id: v.id,
      question: "Welche sichtbare Beziehung wurde übertragen? Ausklammern · " + v.avoid,
      expected: v.take,
    })),
  ];
  const anchors = d.decisions
    .filter((a) => a.significance === "signature" && a.strength !== "avoid")
    .map((a) => ({ id: a.id, keep: a.statement }));
  const missing = (b.content?.assets ?? []).filter((id) => !originals.includes(id));
  const explore = d.mode === "explore" && task !== "correct" && task !== "advice";
  const axes = d.freedom.explore.map((k) => dimensions[k]);
  return {
    audience: d.intent.audience,
    situation: b.audience?.mindset ?? b.context?.environment,
    priority:
      task === "correct"
        ? "Nur den beauftragten Unterschied prüfen. Ausgangsstand erhalten."
        : (message ?? (d.intent.goal === "conversion" && action ? action : d.intent.firstImpression)),
    tension:
      fleeting && (t.text === "long" || (b.content?.mandatory.length ?? 0) > 2)
        ? "Kurze Betrachtung und viel Pflichtinhalt konkurrieren. Kernaussage zuerst, Details in einer zweiten Lesestufe vollständig erhalten."
        : t.surroundings === "competitive"
          ? "Im direkten Umfeld testen, welches Merkmal den Blick gewinnt und die Marke erkennbar macht."
          : undefined,
    anchors,
    missingOriginals: missing,
    tests,
    ...(explore
      ? {
          explore: {
            axes,
            opportunities: d.concept.opportunities,
            challenge:
              "Formuliere pro Richtung eine andere Annahme über die Wirkung. Was bliebe von der zweiten Idee übrig, wenn beide dieselben Farben und Schriften hätten? Vergleiche die Ergebnisse mit den Tests.",
          },
        }
      : {}),
  };
}

// This compares the wording of ideas, not pixels. It cannot certify creative diversity.
export function similarIdeas(
  ideas: { idea: string; purpose: string; exploration?: { translation: string } }[],
) {
  const sets = ideas.map(
    (i) =>
      new Set(
        (i.idea + " " + (i.exploration?.translation ?? ""))
          .normalize("NFC")
          .toLowerCase()
          .match(/[\p{L}\p{N}]+/gu),
      ),
  );
  const warnings = [];
  for (const [i, a] of sets.entries())
    for (let j = i + 1; j < sets.length; j++) {
      const b = sets[j];
      if (ideas[i].purpose !== ideas[j].purpose || !a.size || !b.size) continue;
      const shared = [...a].filter((word) => b.has(word)).length;
      if ((2 * shared) / (a.size + b.size) >= 0.8)
        warnings.push({
          variants: [i + 1, j + 1],
          reason:
            "Sehr ähnliche Bildbeschreibungen. Prüfe, ob die Bildidee oder nur die Ausführung wechselt.",
        });
    }
  return warnings;
}
