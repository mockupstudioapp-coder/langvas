# Langvas als Creative Direction Layer

Langvas gibt einem Agenten die Markenentscheidungen, die für ein bestimmtes Briefing zählen. Der Agent entwickelt daraus Entwürfe. Für die Gestaltung kann er ein separat verbundenes Figma nutzen. Zum Ausprobieren reichen Node und der lokale MCP-Server. Es gibt keinen Modellaufruf in Langvas, keinen neuen Editor und keine Abhängigkeit von fal.

## In zwei Minuten ausprobieren

Im ausgecheckten Branch `feat/headless-mcp` mit Node 24 getestet.

```sh
npm ci
npm run mcp:demo
```

Die Demo startet drei MCP-Sitzungen in einem temporären Verzeichnis. Sie holt zwei Vorbilder für ein A4-Plakat, erkennt eine abweichende Schrift und vergleicht zwei vorbereitete Ebenenstände. Die Dose wächst von 40 auf 60 Prozent der Frame-Breite. Erst nach einer simulierten Freigabe bekommt der nächste Retail-Auftrag die Empfehlung, die Dose im Regal auf Entfernung erkennbar zu machen. Die konkrete Größe bleibt offen. Beim Sommerfest greift die Empfehlung nicht. Die Demo löscht ihre Testdaten beim Beenden.

## Einen lokalen Agenten verbinden

In einem Client mit lokalen MCP-Servern über stdio den absoluten Pfad zum Repository einsetzen. Bei vorhandener Konfiguration nur den Eintrag `langvas` ergänzen. Der Client muss `npm` finden können.

```json
{
  "mcpServers": {
    "langvas": {
      "command": "npm",
      "args": ["--prefix", "/absoluter/pfad/langvas", "run", "--silent", "mcp"]
    }
  }
}
```

Der Client startet den Server. Beim manuellen Start mit `npm run --silent mcp` wartet er auf Protokollnachrichten. Der Webserver muss dafür nicht laufen.

**Erster Auftrag im Chat**

> Nutze Langvas für die Marke kiosk. Wir bringen eine neue Pfirsichlimonade ins Regal. Das A4-Plakat soll aus drei Metern funktionieren. Verwende Retail als Einsatzort. Hol mit get_art_direction auch die Bilder. Gib mir zwei Richtungen, eine vertraute und eine experimentelle. Welche Entscheidung würdest du je Richtung aus welchem Vorbild übernehmen und was lässt du bewusst offen?

Der MCP-Prompt `direct_poster` bereitet diesen Ablauf für ein eigenes Briefing vor. Die Argumente heißen `brandId`, `application`, `brief` und optional `campaign`. Alternativ kann der Agent direkt `get_art_direction` aufrufen.

```json
{
  "brandId": "kiosk",
  "application": "Retail",
  "brief": "Pfirsichlimonade am Regal. Aus drei Metern erkennbar.",
  "includeImages": true
}
```

Ändere anschließend den Einsatzort auf `Event` und das Briefing auf „Sommerfest im Hinterhof“. Die Blickfolge und das erste Vorbild wechseln. Die gemeinsame Referenz für Typografie bleibt.

## Wer macht was?

| Aufgabe | Werkzeug | Ergebnis |
| --- | --- | --- |
| Marke wählen | `list_brands` | Verfügbare Namen und IDs |
| Auftrag vorbereiten | `get_art_direction` | Markenwerte, freigegebene Assets als Metadaten, bis zu drei Vorbilder mit Begründung, bestätigte Hinweise, vorgeschlagene Blickfolge und Ebenen für A4 hoch |
| Entwurf prüfen | `evaluate_design` | Abweichungen bei Format, Textabstand, Schrift, Textfarbe, Kontrast bei angegebenem Hintergrund und Asset-Freigabe. Dazu Hinweise für die Sichtprüfung |
| Überarbeitung verstehen | `compare_designs` | Änderungen an Position, Größe, Typografie und Farbe, neue und entfernte Ebenen |
| Erkenntnis vorschlagen | `record_feedback` | Offener Vorschlag mit Entwurf, Version, Beobachtung, Begründung und Geltungsbereich |
| Entscheidungen nachvollziehen | `get_brand_memory` | Status und Verlauf je Marke, optional nach Status gefiltert |
| Im Review entscheiden | `confirm_learning` | Freigabe, Ablehnung oder Widerruf mit Grund |

Die Auswahl nutzt Einsatzort, Begriffe aus dem Briefing und bestätigte Merkmale der Vorbilder. Das Modell im Client übernimmt die kreative Interpretation. `includeImages` liefert auf Wunsch verkleinerte JPEG-Vorschauen. Fehlende Bilder stehen in `missingImages`. Originaldateien und Schriften müssen im Zielprogramm verfügbar sein.

### Mit Figma arbeiten

Nach Auswahl einer Richtung kann ein Agent mit separatem Figma-Zugriff einen neuen Frame in der gewünschten Datei anlegen. Langvas liefert dafür Maße in Punkten, 5 mm Sicherheitsabstand, 3 mm Beschnitt und einen Ebenenvorschlag. Die Texte bleiben editierbar, wenn der Agent sie als Textebenen anlegt. Fehlende Originale als Platzhalter kennzeichnen.

Der Agent übergibt die Frame-Daten für die Prüfung und bei Bedarf zwei Versionsstände für den Vergleich. Die Koordinaten zählen ab der linken oberen Ecke des jeweiligen Frames. Alle Größen innerhalb einer Fassung verwenden dieselbe Einheit. Beide Fassungen brauchen unterschiedliche Versionsnamen und gemeinsame logische Ebenen-IDs. Ein Beispiel mit konkreten Aufrufen steht in [scripts/mcp-demo.ts](../scripts/mcp-demo.ts).

Langvas beobachtet keine Figma-Dateien im Hintergrund. Die Prüfung verwendet die übermittelten Daten. Ein größeres Rechteck belegt weder eine stärkere Bildwirkung noch eine bewusste Gestaltungsentscheidung.

### Was Langvas behält

Ein Vorschlag entsteht auf Wunsch des Teams. Frage getrennt, welche Fassung besser zur Marke passt und welche gestalterisch überzeugt. Speichere pro Merkmal eine Beobachtung und die Begründung für eine mögliche Übertragung. Ein einmaliger Korrekturwunsch kann einfach im Entwurf bleiben.

Für das Review ein eigenes, vertrauenswürdiges Client-Profil mit demselben Datenverzeichnis nutzen. Das letzte Argument in der Konfiguration lautet dort `mcp:review`. Vor einer Entscheidung mit `get_brand_memory` den Vorschlag prüfen. Nur nach ausdrücklicher Entscheidung `confirm_learning` mit `brandId`, `id`, `action` und `reason` verwenden. Der Review-Zugang verleiht die Berechtigung. Er überprüft die Identität des Menschen nicht. Wer lokale Prozesse starten und das Datenverzeichnis beschreiben kann, hat lokal dieselben Rechte.

- `pending` erlaubt `approve` oder `reject`. Nur `approved` fließt in weitere Aufträge ein. `revoke` beendet diese Wirkung und bewahrt die Historie.
- Bei konkurrierenden Aussagen pro Merkmal gilt zuerst die Kampagne, dann der Einsatzort, dann die Marke. Innerhalb derselben Ebene steht die jüngste Freigabe vorne. Für Einsatzort und Kampagne dieselben Bezeichnungen wiederverwenden.
- Das Lernen besteht aus gespeicherten Entscheidungen. Modellgewichte bleiben unverändert.

### Eigene Marken laden

Die lokalen Beispiele heißen `kiosk` und `nordlicht`. Für eigene Marken ist das Datenverzeichnis standardmäßig `~/.langvas`. Optional `LANGVAS_HOME` in beiden Profilen auf denselben absoluten Pfad setzen. Private Daten außerhalb des Repositories halten.

1. Pro Marke eine JSON-Datei unter `kits/` ablegen. Unterstützt werden [Brand Kit](../src/contract/brand-kit.ts) und [Brand Essence](../src/contract/brand-essence.ts). [Kiosk](../examples/kiosk.json) zeigt das Kit-Format. Eindeutige, dauerhafte IDs aus Kleinbuchstaben, Ziffern, Bindestrich und Unterstrich vergeben.
2. Im Kit nur bewusst ausgewählte Vorbilder mit `focus`, `why` und passendem `format` wie `print` oder `any` kennzeichnen. Bei Brand Essence muss das Vorbild zusätzlich als `confirmed` markiert sein. In `src` einen Dateinamen wie `regal-01.jpg` eintragen. Das Bild liegt unter `references/<brandId>/regal-01.jpg`. Zulässig sind PNG, JPEG und WebP mit einfachen Dateinamen. Die SVGs im Kiosk-Beispiel sind eingebaut.
3. Server im Client neu starten und `list_brands` prüfen. Entscheidungen liegen je Marke in `memory/<brandId>/`. Die nummerierten Dateien bilden zusammen die Historie.

### Optionaler HTTP-Zugang für ein einzelnes Team

`POST /api/mcp` ist standardmäßig deaktiviert. Für einen privaten Server mit Neon die Werte aus [.env.example](../.env.example) serverseitig setzen. Dieser Zugang nutzt eigene Daten und synchronisiert sich nicht mit dem lokalen Verzeichnis.

- `DATABASE_URL` für die Langvas-Datenbank. Das Journal legt beim ersten Gebrauch die Tabelle `langvas_brand_memory` an.
- `LANGVAS_MCP_TOKEN` als zufälliges Geheimnis mit mindestens 32 Zeichen. Für das Review optional ein anderes, ebenso starkes `LANGVAS_MCP_REVIEW_TOKEN`. Anfragen über HTTPS mit `Authorization: Bearer <Token>` senden. Der Client muss diese Header unterstützen. Es gibt keinen OAuth-Login.
- `LANGVAS_MCP_BRANDS` als JSON-Objekt wie `{"studio":"ds-abcd1234"}`. Nur zugeordnete und im Design-System-Index veröffentlichte Läufe sind verfügbar. Nach einer neuen Veröffentlichung die Lauf-ID aktualisieren und den Alias für die Marke beibehalten. Alle Nutzer eines Tokens haben Zugriff auf alle zugeordneten Marken.
- Anfragen mit `Origin` akzeptiert der Server nur bei einer exakten Übereinstimmung mit `LANGVAS_MCP_ORIGIN`. Das ist keine allgemeine CORS-Freigabe.

## Nächster Praxistest

Für zwei echte Marken je zehn A4-Briefings mit demselben Modell und denselben Ausgangsdaten bearbeiten, einmal mit und einmal ohne Langvas. Die Varianten in zufälliger Reihenfolge ohne Kennzeichnung beurteilen. Markentreue, gestalterische Qualität und nötige Korrekturen getrennt erfassen. Erst dieser Test zeigt, ob die Empfehlungen die Ergebnisse verbessern.
