# Schnittstelle: universelle Creative Direction

Warum es so gebaut ist, steht in [universal-direction.md](universal-direction.md). Hier steht, wie man es benutzt.

## Ausprobieren

```sh
npm ci
npm run direction:demo          # Kurzfassung für sechs Medien einer fiktiven Marke
npm run direction:demo -- --full # vollständige Richtungen als Text
```

Die Demo nutzt die fiktive Marke [Hafenkaffee](../examples/hafenkaffee.essence.json) in einem temporären Verzeichnis. Sie macht keinen Modellaufruf und kostet nichts.

## MCP-Werkzeuge

| Werkzeug | Zweck | Schreibt? |
| --- | --- | --- |
| `review_briefing` | Briefing prüfen: Eigenschaften, Module, Annahmen, höchstens drei Fragen. Liest keine Marke. | nein |
| `get_creative_direction` | Universelle Richtung für jedes Medium und jeden Modus | nein |
| `prepare_astra_direction` | Vorschau für die optionale Creative Direction mit Astra | nein |
| `run_astra_direction` | Ein freigegebener, kostenpflichtiger Gestaltungsvorschlag | Prüfsumme der verwendeten Freigabe |
| `list_medium_modules` | Module, Eigenschaften-Vokabular, Dimensionen | nein |
| Prompt `direct_creative` | Führt einen Agenten vom Briefing zur Gestaltung | nein |
| `record_feedback` | jetzt optional mit `scope.medium` und `mode` | Vorschlag |

Mit `plan_creative_job` beginnen und nur entscheidende Fragen klären. Dann Markenmaterial über `get_creative_direction` abrufen und die Richtung selbst oder mit Astra entwickeln. Zur Umsetzung die passenden Werkzeuge wählen und auf Wunsch Feedback erfassen.

## Eingabe: das Briefing

Nur `brief` ist Pflicht. Alles andere verbessert das Ergebnis.

```json
{
  "brandId": "hafenkaffee",
  "mode": "on-brand",
  "brief": "Winterröstung auf einer Gastro-Messe vorstellen.",
  "deliverable": {
    "medium": "Messestand",
    "traits": { "distance": "far" },
    "format": { "width": 6, "height": 4, "unit": "m" }
  },
  "audience": { "who": "Inhaber von Cafés", "knows": "Kennen die Marke kaum" },
  "objective": { "goal": "consideration", "keyMessage": "Röstung mit Hafenwetter", "action": "Probe am Stand" },
  "context": { "application": "Messe", "viewingDistance": "aus 20 m sichtbar" },
  "constraints": [{ "kind": "production", "statement": "Stoffbanner, keine Klebefolie" }],
  "content": { "mandatory": ["Halle 3, Stand B12"] }
}
```

| Feld | Bedeutung |
| --- | --- |
| `mode` | `on-brand` (Standard), `explore`, `free`. Free nur ohne `brandId`. |
| `deliverable.medium` | freie Bezeichnung. Auch unbekannte Medien sind erlaubt. |
| `deliverable.modules` | Module ausdrücklich wählen, statt sie über Stichworte finden zu lassen |
| `deliverable.traits` | Eigenschaften direkt angeben. Werte siehe unten. Schlagen alles andere. |
| `deliverable.format` | Maße, Seitenverhältnis, Dauer, Seiten, weitere Ausspielungen |
| `audience`, `objective` | Zielgruppe und Kommunikationsziel getrennt |
| `context` | Einsatzort (`application`, wie im Gedächtnis), Kampagne, Anlass, Umgebung, Sichtabstand, Verweildauer |
| `constraints` | technische, rechtliche, Zugänglichkeits- und Produktionsvorgaben. Werden als `fixed` übernommen. |
| `explore.dimensions` | nur bei `explore`: welche Dimensionen bewusst neu interpretiert werden |

### Eigenschaften

| Eigenschaft | Werte |
| --- | --- |
| `attention` | `glance`, `scan`, `read`, `interact`, `watch`, `immerse` |
| `time` | `static`, `sequential`, `timed`, `live` |
| `space` | `flat`, `object`, `environment` |
| `distance` | `hand`, `screen`, `room`, `far` |
| `output` | `print`, `screen`, `physical`, `projection`, `mixed` |
| `canvas` | `fixed`, `adaptive` |
| `text` | `minimal`, `short`, `long` |
| `sound` | `none`, `present` |
| `surroundings` | `own`, `competitive` |

Reihenfolge: Angabe im Briefing > Hinweise aus Kontext und Format (z. B. „aus 20 m“, Dauer, „Foyer“, „Projektion“) > Modul > Standardwert. Die Herkunft jedes Werts steht in `medium.traitSources`.

## Kompakte Ansicht für den Entwurf

`get_creative_direction` mit `view: "components"` liefert `langvas.creative-components/v1`. Der Agent wählt die Kombination für den Auftrag selbst.

- `task` enthält Briefing, Pflichtinhalte und Nutzerreferenzen. `references[].use` kann `template` oder `inspiration` sein. `note` hält fest, was übernommen werden soll. Langvas lädt externe URLs nicht automatisch und reicht sie nicht an Bildmodelle weiter.
- `brand` enthält die Haltung, Stimme, Identität, bis zu sechs Muster und vier passende freigegebene Hinweise. `more` zählt weitere Treffer. `insight` erhält bei Onboarding-Wissen die beobachtete Rolle, den Kontext und die ursprüngliche Sicherheit. Eine Freigabe erhöht diese Sicherheit nicht. Bei `free` ist `brand` leer (`null`).
- `brand.originals` listet registrierte Originale für Logos und angeforderte Assets mit Freigabe und Dateiverweis. `brand.references` und `brand.visualMemory` sind davon getrennt. `includeImages` liefert die verfügbaren Vorbilder. `brand.brandCues` bietet Textbausteine für die [optionale Bildrunde](creative-workflow.md#gestaltung-nach-einer-vorlage).
- Für alle Belege und Hinweise die vollständige Ausgabe mit `view: "json"` abrufen.

## Auswahl über die Empfehlung hinaus

`get_creative_direction` mit `view: "repertoire"` und `includeImages: false` gibt alle im aktuellen Markenkontext verfügbaren Muster, bestätigten Hinweise und Vorbild-IDs zurück. Die Ansicht zeigt auch frühere Verwendungen von Bildwelten, Farbrollen und Medien. Sie dienen als Vergleich. Der Agent entscheidet anhand von Zweck, Publikum, Umgebung und gewünschter Wirkung, welche Merkmale passen.

- Die kompakte Empfehlung umfasst höchstens drei Beispiele aus dem Kit und zwei aus dem Gedächtnis. In `repertoire` bleibt die Zahl der mitgelieferten Bilder standardmäßig genauso klein. Mit `previewIds` und `includeImages: true` gezielt bis zu drei andere Bilder je Abruf sichten. Der Agent kann diese IDs auch in `ideas[].references` auswählen. Die Zuordnung zu Marke, Produkt, Kampagne und Anwendungsbereich gilt weiter. Interne Gedächtnisbilder mit `allowModel: false` bleiben im Client.
- `brand.identity.additionalFonts` enthält weitere Schriften, Rollen und belegte Schnitte. `brand.brandCues` liefert die zugehörigen IDs. Die Rolle beschreibt den bisherigen Einsatz. Die Verfügbarkeit eines konkreten Schnitts im Zielwerkzeug wird separat geprüft. Ältere Kits ohne diese Angaben können aus der vollständigen Quelle neu erzeugt werden. Der Import überschreibt keine installierten Profile.
- `brand.worlds` zeigt auch Bildwelten mit anderen typischen Einsatzorten. Nur für den aktuellen Kontext passende vorformulierte Bildanweisungen erscheinen unter `brandCues`. Der Agent kann eine gestalterische Idee in eigenen Worten übertragen.

## Ausgabe

Bisher gemeinsam ausgegebene Hinweise sind getrennt. `concept.mustCarry` enthält die Pflichtinhalte des Briefings. Markensignaturen und prägende Kontexthinweise stehen unter `concept.anchors`. Exakte Markenwerte gelten bei Verwendung.

`structuredContent` enthält das JSON. Mit `view: "both"` (Standard) kommt dazu dasselbe als JSON-Text und als Markdown.

```text
schema         "langvas.creative-direction/v1"
mode           on-brand | explore | free
experimental   true bei explore
brand          { id, name, palette[], fonts } oder null bei free
briefing       { given, assumptions[] }
medium         { label, known, modules[], traits, traitSources, nearestEvidence? }
intent         { goal, goalLabel, keyMessage, action, audience, firstImpression }
concept        { task, mustCarry[], anchors[], opportunities[], avoid[] }
decisions[]    siehe unten
freedom        { fixed[], strong[], flexible[], explore[], summary }
references[]   { id, title, medium, why, borrow[], translate[], note }
questions[]    { question, why, priority: blocking | beforeProduction | improves, assumedMeanwhile? }
evaluation[]   { criterion, how, from }
memory         { revision, applied[], skipped[], notApplied[], policy }
handoff        { precedence[], instructions[] }
```

### Eine Entscheidung

```json
{
  "id": "b-element-kupferlinie",
  "dimension": "graphic-elements",
  "statement": "Kupferlinie: Eine dünne, gerade Linie in Kupfer.",
  "rationale": "Kommt selten vor und trägt trotzdem die Marke.",
  "layer": "brand",
  "strength": "option",
  "frequency": "selten",
  "significance": "signature",
  "significanceReason": "Mehrfach als prägend belegt: Titelakzent, Prinzip „Ein Glanzpunkt“, bestätigtes Vorbild „Winterröstung“.",
  "transfer": "portable",
  "confidence": "medium",
  "evidence": [{ "kind": "essence", "ref": "elements.kupferlinie", "note": "Fiktives Beispiel" }],
  "latitude": "Form erhalten, Größe und Platzierung frei."
}
```

| Feld | Werte | Bedeutung |
| --- | --- | --- |
| `dimension` | `intent`, `philosophy`, `hierarchy`, `composition`, `typography`, `color`, `imagery`, `graphic-elements`, `product`, `voice`, `motion`, `space`, `sound`, `interaction`, `accessibility`, `production` | Nur Dimensionen, die das Medium braucht |
| `layer` | `universal`, `brand`, `context`, `medium`, `production`, `freedom` | Woher die Entscheidung kommt |
| `strength` | `fixed`, `strong`, `lean`, `option`, `open`, `avoid` | Wie verbindlich sie hier ist |
| `frequency` | immer … nie | Wie oft es in den Quellen vorkommt |
| `significance` | `signature`, `core`, `supporting` | Wie wichtig für die Wiedererkennung. Nie aus der Häufigkeit abgeleitet. |
| `transfer` | `portable`, `translate`, `local` | Ob die Entscheidung in dieses Medium übertragbar ist |
| `evidence[].kind` | `essence`, `kit`, `exemplar`, `memory`, `briefing`, `module`, `trait`, `mode` | Beleg |

ID-Präfixe: `u-` universal, `md-` Medienmodul, `pd-` Produktion aus Modul, `pb-` Produktion aus Briefing, `b-` Marke, `m-` freigegebenes Gedächtnis, `f-` Spielraum.

Vorrang bei Konflikten: Produktionsvorgaben aus dem Briefing > feste Markenwerte > freigegebene Hinweise für Kampagne oder Einsatzort > starke Markenentscheidungen > Tendenzen.

## Wie Bedeutung entsteht

1. `significance` im Marken-Modell, falls gesetzt (neues optionales Feld, siehe [Schnittstellen-Änderungen](schnittstellen-aenderungen.md)).
2. Sonst aus Belegen: Prinzipien, die das Element nennen, von der Marke erklärte Sätze, bestätigte Vorbilder, freigegebenes Feedback, Haltung, Titelakzent. Zwei unabhängige Belege ergeben `signature`, einer `core`, keiner `supporting`.
3. Im Umfeld `competitive` wird ein `signature`- oder `core`-Merkmal mit Stärke `option` oder `lean` zu `strong`.

## Creative Modes

| Modus | Marke | Gedächtnis | Verhalten |
| --- | --- | --- | --- |
| `on-brand` | ja | liest freigegebene Hinweise | Stärken wie hinterlegt |
| `explore` | ja | liest, schreibt nicht | 1–3 Dimensionen `open`. Feste Werte, Vermeiden-Liste und Signaturen bleiben. Ohne Angabe wählt Langvas zwei Dimensionen mit der dünnsten Belegung. |
| `free` | nein | wird nicht gelesen | Nur universelle, Medien- und Produktionsschicht |

Feedback zu einem explorativen Entwurf mit `mode: "explore"` erfassen. Es wirkt erst nach `confirm_learning` und bleibt in der Richtung als experimentell erkennbar.

## Neues Medienmodul hinzufügen

Ein Objekt in `src/direction/modules.ts` ergänzen: `id`, `label`, `keywords`, optional `family`, `traits`, `considerations`, `production`, `evaluation`, `needs`. Keine Markenregeln. Kein anderer Code muss sich ändern. Ohne Modul funktioniert das Medium trotzdem über seine Eigenschaften.

## Grenzen

- Stichworte für Module und Hinweise sind deutsch und englisch und erkennen nicht jede Umschreibung. Agenten sollten `traits` oder `modules` angeben.
- Markenwissen und Vorschau bleiben ohne Modellaufruf verfügbar. Für die [Ausarbeitung mit Astra](creative-workflow.md#creative-direction-mit-astra) gelten eigene Voraussetzungen.
- `prepare_visual` und `evaluate_design` sind noch auf A4 zugeschnitten.
