# Welche Designsprache gehört zu welchem Produkt?

Produktstruktur und visuelle Identität sind zwei getrennte Zuordnungen. Eine Serie kann sich ein Profil mit dem Verlag teilen. Eine andere Sendung desselben Verlags kann eine eigene Designsprache haben. Eine neue Kategorie darf zunächst offenbleiben. Format, Kampagne und Zielgruppe allein belegen keine neue Marke.

## Mit gemischten Quellen beginnen

Nutze mit einem verbundenen Agenten den MCP-Prompt `onboard_brand`. Übergib in `sources` Links und Hinweise auf die zugänglichen Dateien. Der Agent liest mit seinen Clients, prüft sichtbare Gestaltungsmerkmale und schlägt eine Zuordnung vor. Über `inspect_brand_sources` kann er einen vorläufigen Strukturvorschlag mit einzelnen Quellenausschnitten prüfen. Die Vorschau verändert weder die aktive Konfiguration noch das Markengedächtnis.

Für den lokalen Import kann auch der folgende Befehl genutzt werden.

```sh
npm run --silent brand:inspect -- ./Material Handbuch.pdf Motiv.ai https://example.com https://www.figma.com/design/FILEKEY/demo
```

Der Befehl liest die angegebenen Dateien und Links und gibt JSON mit Auszügen auf der Konsole aus. Die Auszüge können vertraulich sein. Er startet keine Bildgenerierung. Fehlende Zugriffe sind pro Eingabe sichtbar. Bei einem Fehler bleiben die übrigen Ergebnisse erhalten.

| Quelle | Lokaler Import | Offene Prüfung |
| --- | --- | --- |
| PDF | Text pro Seite, optional lokales Rendering mit `pdftoppm` (Poppler) | Scans, in Pfade umgewandelte Inhalte und gekürzte Texte visuell prüfen |
| Illustrator | Wie PDF, aus der PDF-kompatiblen Ansicht einer AI-Datei | Ohne diese Ansicht ist eine Vorschau erforderlich. Keine nativen Illustrator-Ebenen |
| Website | Überschriften, gemessene Schriftwerte und Farbrollen | Navigation, eingebettete Produkte und Abschnitte mit gemischten Inhalten am Original prüfen |
| Figma | Mit lokalem `LANGVAS_FIGMA_TOKEN` Verzeichnis bis Tiefe 3, bis zu 30 verteilte Frames in höchstens drei weiteren Anfragen bis Tiefe 4 | Detaillierte Ebenen und visuelle Messungen über den verbundenen Figma-Client lesen |
| PNG, JPEG, WebP | Häufige Farben und Helligkeitsverteilung | Transparenz wird auf Weiß gelegt. Kleine Akzente, Text und Logos am Original prüfen |
| Figma-Studie | Messungen aus einer Langvas-Studie als JSON | Größte gemessene Schrift als vorläufige Überschrift prüfen |

Für Dateien gilt im lokalen Import eine Obergrenze von 64 MiB pro Datei. Für Websites wird der vorhandene Browser der Website-Analyse benötigt. Das CLI verarbeitet höchstens 2.000 Teile pro Gruppe. Die HTTP-Werkzeuge öffnen keine lokalen Dateipfade. Sie akzeptieren vorab gelesene Abschnitte im Feld `parts`. Beachte das HTTP-Limit von 256 KiB pro Anfrage.

## Stile ohne bekannte Produktnamen finden

Ordner werden rekursiv gelesen. Versteckte Einträge und symbolische Links werden übersprungen. In Ordnern werden Studien mit der Endung `.study.json` erkannt, einzeln angegebene Studien auch mit `.json`. Das CLI behält die Einzelvorschauen in `sections`. Die quellenübergreifenden Ergebnisse stehen in `comparisons`, jeweils für bis zu 2.000 eindeutige Abschnitte. Indizes beziehen sich auf `parts` desselben Ergebnisses. Zwischen diesen Blöcken wird nicht verglichen.

Ein MCP-Client kann Messungen auch direkt an `inspect_brand_sources` übergeben.

```json
{
  "parts": [
    {"source":"A","locator":"1","kind":"figma","visual":{"family":"Alpha","ground":"#821188"}},
    {"source":"B","locator":"2","kind":"website","visual":{"family":"Alpha","ground":"#841188"}}
  ]
}
```

- `visualGroups.groups` nennt pro Vorschlag die Indizes, gemeinsame Merkmale in `evidence` und Hinweise in `flags`. `missing` enthält Abschnitte ohne Messwerte, `isolated` solche ohne ausreichende Übereinstimmung. Archiv, Entwurf, Fremdmaterial und widersprüchliche Statusangaben bleiben ausgeschlossen, soweit die Beschriftung sie erkennen lässt.
- Die Gruppierung ist eine Heuristik. Für alle Paare einer Gruppe müssen mindestens zwei Merkmale übereinstimmen. Verglichen werden Schriftfamilie, Kontur, Schriftsatz aus Gewicht, Zeilenhöhe und Laufweite, Farbe und grobe Helligkeitsverteilung im 4×4-Raster. Bekannte Farbrollen werden miteinander verglichen. Rasterbilder liefern eine unbeschriftete Palette. Unterschiedliche bekannte Schriftfamilien oder widersprüchliche Konturen trennen Gruppen. Namen und Produktstruktur fließen erst in die anschließende Einordnung ein.
- `sources` zählt Quellen. `examples` schätzt die Anzahl unterschiedlicher Beispiele anhand von Vorlagen, Fingerabdrücken und fast identischen Rastern mit ähnlichen Hauptfarben. Kopien können unentdeckt bleiben, ähnliche Varianten zusammenfallen. `possible-copies` markiert Gruppen mit nur einem geschätzten Beispiel.
- `multiple-products` und `multiple-profiles` weisen auf geteilte Stile hin. `product-has-other-styles` und `profile-has-other-styles` markieren weitere Gruppen zum selben Produkt oder Profil. Prüfe bei `campaign-context` die zeitliche oder kampagnenbezogene Gültigkeit. Ein Stilwechsel allein begründet kein eigenes Designprofil.
- Fehlt Poppler oder schlägt das Rendern fehl, bleibt PDF-Text verfügbar. Fehlende Figma-Messungen bleiben im Verzeichnis. Die visuelle Vorschau ändert keine Zuordnungen, Vorbilder oder Feedbackdaten.

## Zuordnungen im Betrieb

Als optionale Serverkonfiguration enthält `LANGVAS_BRAND_MAP` eine JSON-Liste. Die Produkte dürfen beliebig tief verschachtelt sein. Die Liste enthält höchstens 250 Einträge.

```json
[
  { "id": "verlag", "name": "Verlag am Fluss", "brandId": "verlag" },
  { "id": "journal", "name": "Flussjournal", "parentId": "verlag", "brandId": "verlag" },
  { "id": "serie", "name": "Hafen Radio", "aliases": ["Hafenfunk"], "parentId": "verlag", "brandId": "radio" },
  { "id": "fest", "name": "Sommerbühne", "parentId": "serie" }
]
```

- `id` und `parentId` beschreiben die Zugehörigkeit. Die optionale `brandId` verweist auf das Designprofil. Diese Zuordnung legt kein Kit an. Ein eigenes Profil verwendet eigene Vorbilder, Studien und Feedback. Produkte mit derselben ID des Designprofils teilen dessen Markenwissen.
- `resolve_brand_identity` sucht bekannte Bezeichnungen und Aliasse im Briefing. Ein Produkt ist spezifischer als seine ebenfalls erwähnte Dachmarke. Bei mehreren passenden Profilen oder einer offenen Zuordnung bleibt die Auswahl offen. Ein explizites `productId` legt bei Kooperationen das gestalterisch führende Produkt fest.
- `prepare_visual` verwendet standardmäßig On Brand. Ohne Profil-ID kann ein eindeutiger Treffer aus der konfigurierten Liste die ID liefern. Bei einer offenen Zuordnung muss der Agent das Ziel klären. Der freie Modus erfordert ausdrücklich `creativeMode: "free"` ohne Produkt, Profil und Referenzbilder.
- `get_art_direction`, `evaluate_design` und `synthesize_direction` prüfen das angegebene Profil gegen die Produktzuordnung. Eine Kombination aus fremdem Profil und eindeutig zugeordnetem Produkt wird abgewiesen.
- Bei `inspect_brand_sources` sind die Indizes in `groups`, `review` und `excluded` nullbasiert. Bezeichnungen sind Hinweise für eine Vorauswahl. Ein Name im Footer kann täuschen. Gehe die Vorschläge vor der [Studie](studies.md) visuell durch und trenne Quellen verschiedener Profile. Ohne bekannte Namen ist die Zuordnung Aufgabe des Agenten und der Markenverantwortlichen.

Ein geteilter Grundstil mit einzelnen Ausnahmen lässt sich innerhalb eines Profils über kontextbezogene Hinweise beschreiben. Die automatische Vererbung einzelner Farben, Schriften oder Assets zwischen getrennten Profilen ist nicht implementiert.

## Brand Discovery und Creative Direction

`inspect_brand_sources` liefert unter `discovery` eine Vorschau. Die gleiche Auswertung steht im lokalen Import unter `comparisons[].discovery`. Der Prompt `onboard_brand` führt durch die Rückfragen.

1. Lies `questions` mit bis zu drei priorisierten Fragen. Zeige die zugehörigen Motive über `indices` aus `parts`. Kläre widersprüchliche Angaben und mehrdeutige Produktnamen zuerst. Weitere Fragen stehen in `deferred`.
2. Unterscheide in `scopes` die visuelle Gruppe (`groupIndex` in `visualGroups.groups`), Produkt, vorläufiges Profil und Kampagne. Ein Produkt kann mehrere Stile haben. Ähnliche Motive unterschiedlicher Produkte behalten getrennte Befunde. Wenn mehrere Aktionen vorkommen, gib ihre belegten Namen als `parts[].campaign` mit. Ohne Namen lassen sich verschiedene Aktionen innerhalb desselben Stils nicht zuverlässig unterscheiden.
3. Übernimm in `parts[].meanings` nur Aussagen einer Person oder eines Leitfadens zur gemessenen Rolle. Stelle die Frage nach dem Warum. Wiederhole die Vorschau mit den ergänzten Angaben. Beispiel für einen einzelnen Abschnitt:

```json
{
  "source": "Frühjahr.pdf",
  "locator": "3",
  "kind": "pdf",
  "campaign": "Frühjahr",
  "visual": { "family": "Alpha", "ground": "#224488", "accent": "#AAFF22" },
  "meanings": [{
    "role": "accent",
    "significance": "signature",
    "strength": "option",
    "origin": "person",
    "reason": "Der helle Akzent lenkt den Blick direkt zur Aktion. Ohne Aktion bleibt er weg."
  }]
}
```

`frequency.observed` zählt unterschiedliche Beispiele mit dem Wert, `frequency.measured` alle Beispiele mit Messung der Rolle im selben Bereich. Vorlagen zählen einmal, fehlende Werte bleiben außen vor. Mehrere Varianten derselben Vorlage können unterschiedliche Werte zeigen. Die Anteile müssen sich daher nicht auf 100 Prozent summieren. Die Häufigkeit innerhalb einer Stilgruppe sagt nichts über die Häufigkeit in der gesamten Marke aus.

`significance` beschreibt die Bedeutung für die Wiedererkennung, `strength` die ausdrücklich genannte Verbindlichkeit. Beide dürfen fehlen. `observed` bedeutet gemessen, `declared` kennzeichnet eine mitgelieferte Aussage, `conflict` widersprüchliche Belege. Einzelbelege ohne Stilgruppe bleiben unter `discovery.isolated`. Rohdaten und Aussagen des Clients sind ungeprüft.

Die Vorschau verändert kein Profil. `get_creative_direction` nutzt weiterhin das hinterlegte Markenmodell und zum Auftrag passende, freigegebene Hinweise. Die Geltungsprüfung gilt auch für die Ableitung der Bedeutung. Bei Medienfreigaben vergleicht Langvas die normalisierte Bezeichnung, eine Modulkennung, einen Modulnamen oder eine Medienfamilie. Für mehrere Formate desselben Kanals kann gezielt die gemeinsame Modulkennung gewählt werden, etwa `social`.

## Von der Antwort zur nächsten Creative Direction

Für ein eingerichtetes Designprofil kann der MCP eine Aussage aus der Vorschau ins Markengedächtnis übertragen. Das veröffentlichte Kit und die Rohdateien bleiben unverändert. Die wirksamen Entscheidungen entstehen pro Auftrag aus dem Profil und den passenden Freigaben. So lässt sich eine Entscheidung zurücknehmen, ohne die ursprüngliche Palette oder Schriftdatei zu überschreiben.

### Vorschau

Rufe `propose_brand_learning` mit denselben `parts` wie bei `inspect_brand_sources` auf. Gib zusätzlich das Zielprofil, die Version des Motivs, den Geltungsbereich und die ausgewählte Quelle samt Rolle an. Als Beispiel dient das lokale Kit `kiosk`.

```json
{
  "brandId": "kiosk",
  "version": "1",
  "scope": { "level": "campaign", "campaign": "Herbst", "medium": "E-Mail" },
  "source": "Versand.pdf",
  "locator": "3",
  "role": "accent",
  "parts": [{
    "source": "Versand.pdf",
    "locator": "3",
    "kind": "pdf",
    "campaign": "Herbst",
    "visual": { "accent": "#D9FF4F" },
    "meanings": [{
      "role": "accent",
      "origin": "person",
      "significance": "signature",
      "strength": "option",
      "reason": "Der helle Akzent zeigt den einzigen aktiven Knopf."
    }]
  }]
}
```

Der Server berechnet die Häufigkeit aus den übergebenen Beispielen neu. Er prüft die konfigurierte Produktzuordnung. Eine vorläufige Portfolio-Liste aus der Vorschau kann diese Prüfung nicht ersetzen. Eine Aussage ohne Messwert, ein ungeprüftes Motiv mit `needsPreview`, widersprüchliche Zuordnungen oder eine ausgeschlossene Quelle lassen sich so nicht übernehmen. Für positive Farb- und Schriftaussagen muss der jeweilige Wert bereits im Kit oder Markenmodell stehen.

Die Rollen sind `family`, `weight`, `outline`, `ground`, `foreground` und `accent`. Eine explizite Bedeutung aus Leitfaden oder Gespräch braucht einen Grund. Ohne Angabe der Verbindlichkeit bleibt der Einsatz eine Möglichkeit. Weitere Aspekte wie Bildsprache, Komposition und Ton können über `record_feedback` als freie Beobachtungen eingereicht werden.

### Speichern und prüfen

1. Zeige den Inhalt von `preview`. Die Vorschau schreibt nichts. Nur bei entsprechendem Nutzerauftrag denselben Aufruf mit `save: true` wiederholen. Das erzeugt einen offenen Vorschlag mit stabiler ID. Der Server speichert den Befund, den Grund und die Quellenkennungen. Bilder, Dokumenttexte und die restlichen Abschnitte werden nicht mitgespeichert. Verwende neutrale Quellenkennungen ohne Zugangsdaten.
2. Prüfe `get_brand_memory` über einen getrennten Review-Zugang. Erst nach ausdrücklicher Entscheidung für die angezeigte ID `confirm_learning` mit `brandId`, `id`, `reason` und `action` aufrufen. Zur Wahl stehen `approve` und `reject`.
3. Prüfe mit `get_creative_direction`, ob die Freigabe beim passenden Auftrag in `memory.applied` erscheint. Die Entscheidung enthält Beleg, Begründung, Stärke, Bedeutung und die gemessene Häufigkeit. Zum Gegencheck die Kampagne oder das Medium wechseln. Bei `free` bleibt das Gedächtnis unberührt.
4. Eine Korrektur erhält eine neue Version und verweist mit `supersedes` auf die aktuelle ID derselben Rolle und Reichweite. Erst die Freigabe setzt `replacedBy` beim Vorgänger. Gleichzeitige Korrekturen können dieselbe aktive Version nur einmal ersetzen. `revoke` widerruft die aktuelle Freigabe und reaktiviert gegebenenfalls den Vorgänger. Der Verlauf bleibt einsehbar.

Für produktspezifische Hinweise setzt du `scope.productId` zusätzlich zu Marke, Einsatzort oder Kampagne. Produkte können sich ein Profil teilen. Wenn das Motiv bereits einem Produkt zugeordnet ist, muss diese ID passen. Bei mehreren Produktnennungen im Briefing braucht es eine eindeutige Auswahl, damit produktspezifische Hinweise wirken. Eine erkannte Kampagne braucht die passende explizite Kennung in Motiv und Geltungsbereich. Für HTTP gilt die Größenbegrenzung des MCP. Messungen deshalb auf den relevanten Vergleichssatz begrenzen.

Das System kann die Vollständigkeit des Vergleichssatzes und den Wahrheitsgehalt einer mitgelieferten Erklärung nicht selbst prüfen. Der Review bleibt die Entscheidung über die Gültigkeit. Ein Blindtest zur tatsächlichen Gestaltungsqualität ist ein eigener Schritt.
