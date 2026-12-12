# Vom Briefing zum Arbeitsstand

Der verbundene Agent entwickelt die Idee, sichtet Bilder, fragt bei Bedarf nach und übergibt das Ergebnis an ein Zielprogramm. Der MCP stellt die Marke, konkrete Belege, optionale Bildaufträge und ein versioniertes Arbeitsdokument bereit. Das Medium ist Freitext. Ein Konzept kann zunächst nur aus einer Absicht, Entscheidungen und offenen Punkten bestehen.

## Ein Projekt beginnen

1. Bestehende Stände mit `get_project` lesen. Marke, optionale Produkt-ID und Projektkennung zusammen beibehalten. Bei einem neuen Projekt ist die Revision 0.
2. `review_briefing` und `get_creative_direction` mit demselben Briefing verwenden. Bei neuen Formaten Eigenschaften beschreiben. Die Bewertungskriterien für die spätere Sichtprüfung behalten. Mit `list_brand_assets` abgleichen, welche Originale vorliegen.
3. Je nach Aufgabe direkt mit vorhandenen Assets arbeiten oder mit `prepare_concept` eine Bildidee ausprobieren. Eine Textkorrektur braucht keine neue Bildgenerierung. Für neue Motive dürfen die ersten Bildstudien das Konzept verändern.
4. Eine Bildstudie anhand ihrer Wirkung und der Marke prüfen. Bei ähnlichen Ergebnissen die Bildidee, den Ausschnitt oder das Vorbild wechseln. Ein neues Projektkürzel erzeugt keine neue Idee. Vorläufige Produkte und fehlende Fakten als solche kennzeichnen.
5. Mit `prepare_handoff` das Arbeitsdokument prüfen. Mit `save_project` den vollständigen Snapshot und die zuletzt gelesene `expectedRevision` übergeben. Bei Konflikten den neuesten Stand lesen und zusammenführen. Ein Projektentscheid erzeugt keinen Lerneintrag. Der bestehende Review- und Freigabeweg bleibt getrennt.

## Beispiel für prepare_concept

```json
{
  "project": "night",
  "briefing": {
    "brandId": "kiosk",
    "brief": "Eine Lichtinstallation im Schaufenster",
    "context": { "application": "Retail" },
    "deliverable": { "medium": "Leuchtobjekt" },
    "mode": "explore",
    "explore": { "dimensions": ["composition"] }
  },
  "idea": "Wie könnte die Silhouette eines kalten Getränks nur durch Licht entstehen?",
  "purpose": "study",
  "ratio": "16:9",
  "references": [
    { "id": "limonade", "take": "Silhouette", "crop": { "x": 0.1, "y": 0, "width": 0.8, "height": 1 } }
  ],
  "parts": [
    { "name": "Lichtbrechung", "treatment": "invent" },
    { "name": "Eröffnungstermin", "treatment": "fact" }
  ]
}
```

Der Agent übersetzt die Markenrichtung in die öffentlich verwendbare Bildidee. An fal gehen die angezeigten Einstellungen einschließlich der Idee, kreative Teile mit `interpret` oder `invent` und ausgewählte Bildausschnitte. Interne Angaben aus dem Briefing, Original- und Faktenfelder werden nicht automatisch in den Prompt kopiert. Bei `free` entfallen Markenbezug, Markenreferenzen und Projektzugriffe. Der Bildausschnitt bezieht sich auf das ausgerichtete Vorbild. Die Bildproportionen gelten nur für das Modell.

Standardmäßig ist ausschließlich eine Vorschau verfügbar. Lokal mit `LANGVAS_MCP_VISUALS=mock npm run mcp` den Ablauf ohne Kosten prüfen. Für fal sind `LANGVAS_MCP_VISUALS=fal`, ein serverseitiger `FAL_KEY` und ausdrückliche Kostenfreigabe erforderlich. `generate_concept` erhält exakt `request` und `jobId` aus der Vorschau sowie für fal `allowPaid: true`. Der Server prüft den Hash erneut und verwendet die bestehende Queue. Über `get_visual` mit jobId und gegebenenfalls brandId abholen. Pro Auftrag wird ein Bild angefordert. Es gibt keine automatische Budgetverwaltung über mehrere Aufträge.

## Austauschformat

`prepare_handoff` erwartet beispielsweise

```json
{
  "brandId": "kiosk",
  "project": "night",
  "snapshot": {
    "intent": "Passanten neugierig machen",
    "resources": [{ "id": "light", "source": "pending", "name": "Lichtstudie" }],
    "views": [{
      "id": "window", "medium": "Schaufenster", "width": 900, "height": 400,
      "layers": [
        { "kind": "image", "resource": "light", "id": "scene", "x": 0, "y": 0, "width": 900, "height": 400, "fit": "cover" },
        { "kind": "text", "id": "title", "text": "Nachts.", "font": "Inter", "style": "Bold", "color": "#FFFFFF", "size": 64, "x": 32, "y": 40, "width": 500, "height": 100 }
      ]
    }]
  }
}
```

Ressourcen werden einmal definiert und über ihre ID in beliebig vielen Ansichten verwendet. Originale verlangen eine freigegebene `assetId`. Für Entwürfe eine `jobId` oder einen dauerhaften `locator` hinterlegen. Bilddateien selbst im Zielsystem sichern. Die Prüfung kontrolliert Verweise, deklarierte Schriftfamilien und Farbwerte, Grenzen sowie Pflichttexte. Bildinhalte, Textüberlauf und Lesbarkeit im Zielsystem prüfen. Der Stand bleibt ein Entwurf. Lokal liegen Revisionen unter LANGVAS_HOME/projects, in der HTTP-Variante in langvas_projects innerhalb des privaten Workspaces.

[Der optionale Figma-Adapter](../adapters/figma.js) wird im Figma-Plugin-Kontext ausgeführt. `await placeProject(figma, handoff, hashes)` erhält die geprüfte Antwort und eine Zuordnung von Ressourcen-IDs zu Bild-Hashes in der Datei. Ohne Hash gibt der Adapter die zu befüllenden Node-IDs zurück. Er legt pro Aufruf eine neue Seite mit echten Textebenen an und meldet Überlauf. Keine externe URL wird automatisch geladen. Es gibt keine automatische Rücksynchronisation und keine Zerlegung eines bereits flachen Bildes.
