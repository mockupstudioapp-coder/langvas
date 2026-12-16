export type ImageMode = "preview" | "mock" | "fal";

export const startHere =
  "Prüfe get_capabilities und deine tatsächlich freigeschalteten Werkzeuge. Hole fehlende Markeninformationen selbst. " +
  "Unterscheide Bildreferenz, Freigabe, Bildauftrag, generiertes Motiv und Ebenenvorschau. " +
  "Wenn eine benötigte Bildquelle fehlt, kläre die Alternative vor dem Layout. Keine halbfertige Komposition als fertiges Design ausgeben.";

export function agentGuide(mode: ImageMode, projects: boolean, free = false) {
  const available = mode === "fal";
  return {
    entry: "plan_creative_job",
    sources: {
      ...(free
        ? {}
        : {
            brand:
              "list_brands → get_creative_direction mit brandId, konkretem brief, view=components und includeImages=true. Nutze die passenden Bausteine und Bilder. Bei einer Vorlage legt der Nutzer fest, welche Aspekte du übernimmst.",
            learning:
              "get_brand_memory ergänzt das Profil. Leere Listen bedeuten kein fehlendes Kit. Nur passende bestätigte Einträge übernehmen.",
            ...(projects
              ? {
                  project:
                    "list_projects → get_project mit brandId und project. Nur save_project mit bestätigter Revision belegt Speicherung.",
                }
              : {}),
            originals:
              "Prüfe freigegebene Originale und Nutzerdateien separat. Vorbilder belegen Gestaltungsmerkmale, keine Produktionsfreigabe. Unbekannte Fakten erst erfragen, wenn sie die nächste Entscheidung ändern.",
          }),
      target:
        "Für Figma zuerst prepare_figma_handoff mit der geprüften Revision und Maßeinheit verwenden. Dann die separat verbundene Figma-App und den Ziellink prüfen. Schriften vorher prüfen, native Ebenen anlegen, Screenshot gegen Ziel und Referenzen prüfen. Erst dann einen tatsächlichen Frame melden.",
    },
    images: {
      mode,
      generationAvailable: available,
      simulated: mode === "mock",
      preparation:
        "prepare_concept liefert nur die Bildanweisung. preview_project rendert vorhandene Ebenen. Beide erzeugen kein neues Motiv.",
      ...(available
        ? {
            provider: "fal",
            steps: [
              "plan_creative_job",
              "run_creative_round",
              "review_creative_round",
              "get_visual",
            ],
            next: "Langvas kann auch ohne Bildwerkzeug im Client selbst über fal generieren. Fehlende Motive als ideas mit Zweck und geeigneten Referenzen planen. Kosten und Übermittlung der konkreten Vorschau ausdrücklich bestätigen lassen. Bei stop anhalten. Ergebnisse per get_visual prüfen, bevor du das Layout festlegst.",
          }
        : {
            next:
              (mode === "mock" ? "Nur simulierte Testbilder. " : "") +
              "Langvas erzeugt hier keine neuen Motive. Prüfe, ob der Client ein freigegebenes Bildwerkzeug anbietet. Wenn ein benötigtes Motiv fehlt, frage gezielt nach Original, Bildwerkzeug oder ausdrücklich gewünschter Skizze. Bei vorhandenen Motiven direkt damit arbeiten.",
          }),
    },
    review:
      "Platzhalter oder fehlende visuelle Prüfung klar melden. Mit fehlendem Hauptmotiv nur eine ausdrücklich gewünschte Layoutskizze liefern. Freigegebene Produkte und Logos nicht nachzeichnen.",
  };
}
