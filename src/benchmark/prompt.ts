import type { BenchBriefing, Condition } from "./schema";

export interface MaterialRef { id: string; kind: string }

/**
 * Auftrag an das ausführende Modell. Beide Bedingungen bekommen exakt denselben Teil;
 * „mit“ erhält danach nur den Abschnitt mit der Creative Direction.
 */
export function sharedTask(b: BenchBriefing, brandName: string, materials: MaterialRef[]) {
  const r = b.request;
  const f = r.deliverable.format;
  const lines: unknown[] = [
    "Gestalte einen fertigen Entwurf für die Marke " + brandName + ".",
    "",
    "## Briefing",
    r.brief,
    "- Medium: " + (r.deliverable.medium ?? b.medium),
    f && "- Format: " + [f.name, f.width && (f.width + (f.height ? " × " + f.height : "") + " " + (f.unit ?? "")).trim(), f.aspectRatio && "Seitenverhältnis " + f.aspectRatio,
      f.durationSeconds && f.durationSeconds + " Sekunden", f.pages && f.pages + " Seiten", f.variants?.length && "auch als " + f.variants.join(", ")].filter(Boolean).join(", "),
    r.audience?.who && "- Zielgruppe: " + r.audience.who + (r.audience.knows ? " (" + r.audience.knows + ")" : "") + (r.audience.mindset ? ", " + r.audience.mindset : ""),
    r.objective?.keyMessage && "- Kernbotschaft: " + r.objective.keyMessage,
    r.objective?.action && "- Gewünschte Handlung: " + r.objective.action,
    r.context?.environment && "- Umfeld: " + r.context.environment,
    r.context?.viewingDistance && "- Sichtabstand: " + r.context.viewingDistance,
    ...r.constraints.map(c => "- Vorgabe: " + c.statement),
    r.content?.mandatory.length ? "- Pflichtinhalte: " + r.content.mandatory.join(" · ") : null,
    r.content?.language && "- Sprache: " + r.content.language,
    "",
    "## Freigegebene Materialien",
    materials.length
      ? materials.map((m, i) => "- Bild " + (i + 1) + ": " + m.id + " (" + m.kind + "). Unverändert verwenden, nicht nachzeichnen.").join("\n")
      : "- Keine. Logos und Produkte nicht erfinden, sondern als klar gekennzeichneten Platzhalter lassen.",
    "",
    "## Ausgabe",
    "Ein einzelnes Bild des Entwurfs, so wie er gedruckt, gepostet oder aufgebaut aussehen würde. Bei Videos ein Schlüsselbild mit Untertitel. Bei mehrseitigen Medien die wichtigste Seite oder Doppelseite. Texte lesbar setzen, keine Blindtexte außer gekennzeichneten Platzhaltern.",
  ];
  return lines.filter((l): l is string => typeof l === "string").join("\n");
}

export function promptFor(condition: Condition, task: string, directionMarkdown?: string) {
  if (condition === "ohne") return task;
  if (!directionMarkdown) throw Error("Bedingung „mit“ braucht eine Creative Direction.");
  return task + "\n\n## Creative Direction (Langvas)\nNutze die folgende Richtung nach eigenem Urteil. Die Idee entwickelst du selbst.\n\n" + directionMarkdown;
}
