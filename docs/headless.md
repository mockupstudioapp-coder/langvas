# Langvas als Creative Direction Layer

[Marken einlesen und verstehen](brand-onboarding.md) beschreibt das Brand Onboarding: Quellen sortieren, Markenarchitektur, Fragen an Menschen und bestätigtes Wissen im Markengedächtnis.

[Aufträge klären, Entwürfe entwickeln und prüfen](creative-workflow.md) erklärt den Einstieg mit `plan_creative_job`, die Rückfragen im Gespräch und optionale Bildrunden.

[Creative Direction mit Astra](creative-workflow.md#creative-direction-mit-astra) erklärt den optionalen Modellaufruf aus jedem MCP-Client. Der Client kann die Markenbausteine auch selbst kombinieren.

[Offene Entwürfe und Projektstände](creative-projects.md) beschreibt die Arbeit mit generierten Assets, gemeinsamen Ressourcen und editierbaren Ansichten.

[Universelle Creative Direction für jedes Medium](universal-direction-api.md) beschreibt `get_creative_direction`. Die A4-Werkzeuge unten sind der bisherige Sonderfall.

[Von Messdaten zur Creative Direction](studies.md) zeigt, wie ein Agent Typografie, Farbpaare und Produktanordnung für ein neues Briefing zusammenführt.

[Eine Figma-Datei als Markenquelle prüfen](visual-grammar.md) erklärt, wie der MCP Altstände, Vorlagen und Schriftrollen in einer gemischten Datei unterscheidet.

Langvas gibt einem Agenten die Markenentscheidungen, die für ein bestimmtes Briefing zählen. Der Agent entwickelt daraus Entwürfe. Für die Gestaltung kann er ein separat verbundenes Figma nutzen. Zum Ausprobieren reichen Node und der lokale MCP-Server. Die Markenarbeit und die Vorbereitung von Bildern laufen ohne fal. Für die Bildproduktion kann das Team Nano Banana 3 separat aktivieren.

## In zwei Minuten ausprobieren

Mit Node 24 getestet.

```sh
npm ci
npm run mcp:demo
```

Die Demo startet vier MCP-Sitzungen in einem temporären Verzeichnis. Sie holt zwei Vorbilder für ein A4-Plakat, erkennt eine abweichende Schrift und vergleicht zwei vorbereitete Ebenenstände. Die Dose wächst von 40 auf 60 Prozent der Frame-Breite. Erst nach einer simulierten Freigabe bekommt der nächste Retail-Auftrag die Empfehlung, die Dose im Regal auf Entfernung erkennbar zu machen. Die konkrete Größe bleibt offen. Beim Sommerfest greift die Empfehlung nicht. Zum Schluss simuliert die Demo einen Bildauftrag, holt das Test-PNG in einem neuen Prozess ab und löscht die Testdaten. Die Demo erzwingt die Simulation auch bei vorhandenem API-Schlüssel.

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
| Bildebene vorbereiten | `prepare_visual` | Prompt, Bildauswahl und Einstellungen für ein einzelnes Motiv |
| Bild starten und abholen | `generate_visual`, `get_visual` | Optionaler Bildauftrag mit gespeichertem Status |
| Entwurf prüfen | `evaluate_design` | Abweichungen bei Format, Textabstand, Schrift, Textfarbe, Kontrast bei angegebenem Hintergrund und Asset-Freigabe. Dazu Hinweise für die Sichtprüfung |
| Überarbeitung verstehen | `compare_designs` | Änderungen an Position, Größe, Typografie und Farbe, neue und entfernte Ebenen |
| [Aus Onboarding lernen](brand-architecture.md#von-der-antwort-zur-nächsten-creative-direction) | `propose_brand_learning` | Vorschau für einen belegten Messwert, mit `save: true` als Vorschlag speichern |
| [Varianten bewerten](variant-learning.md) | `record_variant_review`, `get_variant_reviews` | Mehrere Favoriten, Einzelwertungen und offene Punkte als Belege |
| [Aus Bewertungen lernen](variant-learning.md) | `propose_variant_learning` | Tendenz und Prüffrage als Vorschau oder offener Vorschlag |
| Erkenntnis vorschlagen | `record_feedback` | Offener Vorschlag mit Entwurf, Version, Beobachtung, Begründung und Geltungsbereich |
| Entscheidungen nachvollziehen | `get_brand_memory` | Status und Verlauf je Marke, optional nach Status gefiltert |
| Im Review entscheiden | `confirm_learning` | Freigabe, Ablehnung oder Widerruf mit Grund |

Die Auswahl nutzt Einsatzort, Begriffe aus dem Briefing und bestätigte Merkmale der Vorbilder. Das Modell im Client übernimmt die kreative Interpretation. `includeImages` liefert auf Wunsch verkleinerte JPEG-Vorschauen. Fehlende Bilder stehen in `missingImages`. Originaldateien und Schriften müssen im Zielprogramm verfügbar sein.

### Bilder für die gewählte Richtung vorbereiten

> Bereite für kiosk die Hintergrundebene des Retail-Plakats vor. Auf der hellen Theke liegen Pfirsichspalten am Rand. Die Mitte bleibt für die echte Dose frei. Nutze das Vorbild limonade. Zeige mir erst den Bildauftrag.

`prepare_visual` steht auch ohne Schlüssel zur Verfügung. Der Agent kann so schon bei leerem Guthaben den Prompt prüfen und bei Bedarf in einem anderen Bildwerkzeug verwenden.

```json
{
  "assignment": {
    "brandId": "kiosk",
    "application": "Retail",
    "brief": "Pfirsichlimonade am Regal. Aus drei Metern erkennbar."
  },
  "layer": "background",
  "scene": "Harter Nachmittagsschatten auf einer hellen Theke. Pfirsichspalten am Rand, freie Mitte für die echte Dose.",
  "referenceIds": ["limonade"]
}
```

Der Server zeigt den vollständigen Bildprompt, die Einstellungen, die ausgewählten Referenzen und die Auftrags-ID. Für `background` plant er ein deckendes PNG im Verhältnis 2:3 für den A4-Beschnitt, für `cutout` ein einzelnes freigestelltes Dekorelement im Quadrat. Beide Ausgaben sind auf ein PNG mit 2K eingestellt. Markenprodukte, Logo und Texte sollen später als eigene Ebenen hinzukommen. Am echten Ergebnis müssen Ausschnitt, Transparenz und Markenwirkung noch geprüft werden.

#### Wie eng soll sich das Bild an die Marke halten?

`creativeMode` steht neben `assignment` im Aufruf von `prepare_visual`. Er steuert den Bildprompt. Der Server steuert die Ausführung unabhängig davon über `mode`.

| creativeMode | Eingabe | Verhalten |
| --- | --- | --- |
| `free` | Ausdrücklich ohne Profil, Produkt und Markenreferenzen | Nur die Szene und die technischen Vorgaben für die Bildebene |
| `explore` | Mit Marke | Die Palette bleibt Anker. Der Prompt lädt ausdrücklich zu einer neuen Perspektive oder Komposition ein. |
| `on-brand` | Mit Marke | Die vorhandenen Gestaltungshinweise und ausgewählten Vorbilder fließen wie bisher ein. |

Ohne `creativeMode` gilt immer `on-brand`. Die Marke muss angegeben oder eindeutig aus dem [Produktverzeichnis](brand-architecture.md) auflösbar sein. Bei ungeklärtem Profil fragt der Agent nach. Für eine freie Variante kann der Agent so starten.

```json
{
  "creativeMode": "free",
  "assignment": { "application": "Retail", "brief": "Frühling am Regal" },
  "layer": "background",
  "scene": "Helle Theke im Morgenlicht mit grünen Birnen am Rand und freier Mitte."
}
```

Bei freien Aufträgen nur die `jobId` an `get_visual` übergeben. Bei Markenaufträgen zusätzlich die `brandId` übergeben. Kein Modus schreibt automatisch Feedback. Die Modi gelten hier für Bildaufträge. Die Figma-Analyse liefert davon unabhängige Beobachtungen. Ein Wechsel der Bildrichtung erfordert eine neue Vorschau.

#### Ausführung

| Modus | Konfiguration im Serverprozess | Verhalten |
| --- | --- | --- |
| Vorschau | Standard, auch bei vorhandenem `FAL_KEY` | Nur der Bildauftrag wird vorbereitet |
| Simulation | `LANGVAS_MCP_VISUALS=mock` | Zusätzlich stehen Start und Abholung mit einem geometrischen Testbild zur Verfügung |
| Produktion | `LANGVAS_MCP_VISUALS=fal` und `FAL_KEY` | Ein bestätigter Auftrag überträgt Daten an fal und kann Kosten verursachen |

Für die lokale Simulation unter `mcpServers.langvas` neben `command` und `args` den Eintrag `"env": { "LANGVAS_MCP_VISUALS": "mock" }` ergänzen und den Client neu starten. Der stdio-Prozess liest seine Umgebung direkt. Für den privaten HTTP-Server gelten die serverseitigen Variablen. Beide HTTP-Zugänge erlauben im Produktionsmodus den Bildstart. Nur in einem vertrauenswürdigen Team aktivieren. Der Parameter `allowPaid` dokumentiert die Zustimmung im Aufruf. Er authentifiziert keine Person und erzwingt kein Budget.

**Was verlässt Langvas?** Erst beim Start im Produktionsmodus übermittelt der Server den Inhalt von `settings` sowie die ausdrücklich ausgewählten JPEG-Vorschauen. Die Szene, aktive Farbwerte, Bildsprache und relevante bestätigte Hinweise stehen im Prompt. Deshalb auch den Text auf vertrauliche Informationen prüfen. Das vollständige interne Briefing, der Entscheidungsverlauf und lokale Dateipfade werden nicht automatisch mitgeschickt. Ohne Bildauswahl nutzt Langvas die [Textgenerierung](https://fal.ai/models/google/nano-banana-3/api). Bei ausgewählten Vorbildern nutzt es [Edit](https://fal.ai/models/google/nano-banana-3/edit/api). Reine Typografie- oder Tonalitätsbeispiele bleiben beim Agenten.

**Start und Abholung**

1. `generate_visual` bekommt `request` und `jobId` aus der Vorschau. Im Produktionsmodus erst nach ausdrücklicher Freigabe zusätzlich `allowPaid: true` setzen. Wenn sich der Bildauftrag oder die ausgewählten Bilddaten geändert haben, erstellt der Agent eine neue Vorschau.
2. Bei `pending` oder `submitting` nach einigen Sekunden mit `get_visual` und denselben `brandId` und `jobId` nachfragen. Der Agent kann wechseln. Bei `ready` kommt in der Simulation ein markiertes Test-PNG, im Produktionsmodus ein `imageUrl`-Link mit den von fal gemeldeten Maßen und Kosten, soweit vorhanden. Das Original zeitnah sichern.
3. Doppelte Starts für denselben Auftrag teilen sich den gespeicherten Zustand. Bei `uncertain` zuerst die fal-Historie prüfen. Bei `failed` den Grund beim Anbieter klären. Nur für einen bewusst neuen Versuch `variant` ändern und die neue Vorschau prüfen.

Lokal liegen die Zustände unter `visuals/<brandId>/<Modus>/<jobId>/`, auf dem HTTP-Server in der separaten Tabelle `langvas_visual_jobs`. Das Journal enthält gegebenenfalls private Abruflinks. Bildaufträge werden keine Markenentscheidungen. Die Übernahme als Vorbild oder als neuer Hinweis bleibt eine eigene Entscheidung.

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

`POST /api/mcp` ist standardmäßig deaktiviert. Für einen privaten Server mit Neon die Werte aus [.env.example](../.env.example) serverseitig setzen. Die Seite `/mcp` enthält den Anschluss für Claude Code, die HTTP-Konfiguration und eine kostenlose Testanfrage. Dieser Zugang nutzt eigene Daten und synchronisiert sich nicht mit dem lokalen Verzeichnis.

- `DATABASE_URL` für die Langvas-Datenbank. Das Journal legt beim ersten Gebrauch die Tabelle `langvas_brand_memory` an.
- `LANGVAS_MCP_TOKEN` als zufälliges Geheimnis mit mindestens 32 Zeichen. Für das Review optional ein anderes, ebenso starkes `LANGVAS_MCP_REVIEW_TOKEN`. Anfragen über HTTPS mit `Authorization: Bearer <Token>` senden. Der Client muss diese Header unterstützen. Es gibt keinen OAuth-Login.
- `LANGVAS_MCP_BRANDS` als JSON-Objekt wie `{"studio":"ds-abcd1234"}`. Für diese Aliase sind nur zugeordnete und im Design-System-Index veröffentlichte Läufe verfügbar. Die Zuordnung ist optional, wenn private Kits importiert werden. Nach einer neuen Veröffentlichung die Lauf-ID aktualisieren und den Alias für die Marke beibehalten. Alle Nutzer eines Tokens haben Zugriff auf alle zugeordneten Marken.
- Anfragen mit `Origin` akzeptiert der Server nur bei einer exakten Übereinstimmung mit `LANGVAS_MCP_ORIGIN`. Das ist keine allgemeine CORS-Freigabe.

#### Auf Vercel einrichten

1. Für Production zwei verschiedene zufällige Tokens erzeugen, etwa mit je einem Aufruf von `openssl rand -hex 32`. Als sensible Werte für Agent und Review in Vercel hinterlegen. Nur der Agentenzugang gehört in den Client. Keine Tokens in Git, Chat oder NEXT_PUBLIC-Variablen.
2. Für Bildaufträge `LANGVAS_MCP_VISUALS=fal` zusätzlich zum serverseitigen `FAL_KEY` setzen. Ohne Opt-in bleibt der Bildmodus auf Vorschau. Die Visuals-Einstellung autorisiert noch keine individuelle Bestellung.
3. Production neu deployen. Für private Kits ohne Veröffentlichung im Editor kann der Betreiber per `POST /api/mcp/kits` mit dem Review-Token ein JSON-Objekt mit `kit` (BrandKit) und `images` (Dateiname auf Base64 ohne Daten-URL-Präfix) einspielen. Nur Server-Client, kein Browser-Origin. Maximal 3 MiB insgesamt und 16 PNG-, JPEG- oder WebP-Vorbilder mit `focus`. Externe Quellen und Produktionsassets separat verwalten. Gleiches Paket erneut importieren ist sicher. Bei einer bestehenden abweichenden Marke oder Aliasbindung antwortet die Route mit 409. Der Import überschreibt nichts.
4. Über `/mcp` den Client verbinden. In Claude Code `/mcp` öffnen und die Tools prüfen. `get_capabilities` und `list_brands` testen ohne Bildauftrag. `list_projects` findet bestehende Revisionen pro Marke und Produkt. Erst `save_project` schreibt. Das Ergebnis über `preview_project` sichten. Es lädt fertige, markengebundene Bildaufträge und PNG-Ebenen, startet aber keine Jobs. Fehlende oder abgelaufene Bildquellen erscheinen als Platzhalter.
5. Mit `prepare_figma_handoff` die Maßeinheit und die gesichtete Revision übergeben. Die tatsächliche Datei schreibt ein getrennt verbundener Figma-Client. Der Server meldet ausdrücklich `figmaWritten: false`.

Der private Server bildet einen einzigen gemeinsamen Arbeitsraum. Bei Entzug eines Zugangs das jeweilige Geheimnis in Vercel ersetzen, neu deployen und ältere Deployments über Deployment Protection absichern. Bei getrennten Kunden eigene Zugänge und Datenbanken verwenden.

## Nächster Praxistest

Für zwei echte Marken je zehn A4-Briefings mit demselben Modell und denselben Ausgangsdaten bearbeiten, einmal mit und einmal ohne Langvas. Die Varianten in zufälliger Reihenfolge ohne Kennzeichnung beurteilen. Markentreue, gestalterische Qualität und nötige Korrekturen getrennt erfassen. Erst dieser Test zeigt, ob die Empfehlungen die Ergebnisse verbessern.

## Visuelles Gedächtnis und Entwurfsprüfung

Bei einem neuen Auftrag liefert `plan_creative_job` nach Klärung unter `direction.creativeCheck` das Kommunikationsziel, Anker, mögliche Zielkonflikte und konkrete Prüfaufgaben. Gehe in `get_creative_direction` die verfügbaren Bilder durch. Bei Explore gibt `diversityWarnings` Hinweise auf fast identische Formulierungen. Diese Wortüberschneidung misst keine visuelle Ähnlichkeit. Prüfe jede Variante selbst über `get_visual` und übergib sichtbare Befunde an `review_creative_round` unter `observations[].checks`. Bei einem verfehlten Ziel ist eine konkrete Korrektur erforderlich. Eine Prüfung löst keine weitere Bestellung aus.

Ein Beispiel aus einem früheren Auftrag wird in vier Schritten nutzbar.

1. Auf Wunsch des Menschen mit `propose_visual_memory` ein bestimmtes Vorbild aus dem Kit, eine fertig gerenderte Projektansicht mit geprüfter Revisionsnummer oder einen fertigen fal-Auftrag auswählen. Der Server legt sofort eine verkleinerte JPEG-Kopie ab. Dabei Bildrechte und vertrauliche Inhalte prüfen. Projekte mit Platzhaltern, eingebetteten Vorbildern oder Ersatzschriften sind als vollständige Referenz ungeeignet.
2. `proposal` beschreibt genau eine übertragbare Beziehung, `why` die Begründung und `avoid` die Grenzen. Den Geltungsbereich mit `scope` möglichst eng wählen. Das Bild darf standardmäßig im verbundenen Agenten betrachtet werden. Nur bei ausdrücklicher Erlaubnis zur Weitergabe als Bildreferenz an fal zusätzlich `allowModel` setzen. Diese Auswahl betrifft die neue Memory-ID. Davon unabhängig verfügbare Kit-Bilder behalten ihre bisherige Berechtigung.
3. Im separaten Review-Zugang mit `inspect_visual_memory` die archivierte Ansicht prüfen und mit `confirm_learning` die Entscheidung erfassen. Unbestätigte Vorschläge wirken sich nicht auf neue Entwürfe aus. Die Freigabe erteilt keine Produktionsfreigabe und macht aus der Beobachtung keine feste Markenregel.
4. Bei passenden Folgeaufträgen erscheinen bis zu zwei Bilder in `visualMemory`. Die Auswahl berücksichtigt Geltungsbereich, gemeinsame Begriffe und bei Gleichstand Aktualität. Bereits gelieferte identische Bilder werden verlinkt. Nur bei Freigabe für fal kann die ID in `ideas[].references` gewählt werden. Dann gelten weiterhin die normalen Kostenfreigaben. `revoke` sperrt die künftige Verwendung unter dieser ID. Das archivierte Bild und die Historie bleiben gespeichert.

Free überspringt das Markenwissen. Der angeschlossene Agent beurteilt die Pixel. Der Server trifft keine eigene visuelle oder menschliche Freigabeentscheidung.
