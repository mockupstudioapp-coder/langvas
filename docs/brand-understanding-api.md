# Markenverständnis: MCP-Schnittstelle und Datenmodell

Konzept, Kritik und Grenzen stehen in [brand-understanding.md](brand-understanding.md). Hier steht, was ein angeschlossener Agent aufruft und was er zurückbekommt.

Code: `src/understanding/` (Modell, Auswertung, Leser), `src/mcp/understanding.ts` (Werkzeuge). Tests: `tests/brand-understanding.test.ts`, `tests/understanding-adapters.test.ts`.

## Ablauf für einen Agenten

1. `ingest_brand_sources` mit allem, was es gibt. Antwort: Quellen mit Status und Lesetiefe, ehrliche Grenzen je Format, die drei wichtigsten Fragen.
2. `get_brand_understanding` zeigt, was Langvas verstanden hat. Mit `show` Vorschauen ansehen, mit `read` Leitfäden und Gespräche lesen.
3. Was der Agent sieht oder liest, hält er mit `record_brand_knowledge` fest: Beobachtungen als `observed`, Deutungen als `inferred`, Aussagen von Menschen oder Dokumenten als `stated` mit Zitat. Bereiche, Vererbung, Referenzen mit Ausschnitt.
4. Höchstens drei Fragen an die Person stellen. Antworten als `answer` und als Änderung (z. B. `source_status`, `scope.inherits`, `review`) festhalten.
5. Für jeden Auftrag `get_brand_context`, für Bildbeispiele `find_brand_references`.
6. Wenn ein Bereich als Profil taugt, `scope` mit `profile: true` speichern. Dann erscheint er in `list_brands` und `get_creative_direction`.

Der Prompt `get_familiar` führt durch genau diesen Ablauf.

## Werkzeuge

### `ingest_brand_sources`

| Feld | Bedeutung |
| --- | --- |
| `workspace` | Kennung der Marke oder Organisation, z. B. `hafenkaffee`. Wird bei Bedarf angelegt. |
| `name` | Anzeigename beim ersten Einlesen. |
| `paths` | Nur lokal: Dateien oder Ordner (rekursiv). |
| `urls` | Nur lokal: Websites oder Figma-Links (Figma braucht `LANGVAS_FIGMA_TOKEN`). |
| `parts` | Vorab gemessene Motive, z. B. Frames aus dem Figma-Client: `{ source, kind, locator, path[], text, visual?, date?, status?, scopeId? }`. `visual` hat dieselbe Form wie bei `inspect_brand_sources`. Funktioniert auch über HTTP. |
| `scopeId` | Alles diesem Bereich zuordnen. Sonst schätzt Langvas den Bereich aus Namen. |
| `status` | Nur, wenn die Person den Status für alles genannt hat. |

Antwort: `written`, `skipped`, `sources[]` (Status, Grund, Lesetiefe, Datum, Anzahl Befunde, Auszug), `failed[]`, `support` (was je Format gelesen wird und was fehlt), `questions`, `next`.

Wiederholtes Einlesen ist idempotent. Entscheidungen einer Person (Status, Bereich) bleiben beim erneuten Einlesen erhalten.

### `record_brand_knowledge`

`{ workspace, items[] }`, bis zu 100 Einträge pro Aufruf. Einträge nach `type`:

| type | Zweck | Wichtige Felder |
| --- | --- | --- |
| `scope` | Bereich anlegen oder ändern | `id`, `name`, `aliases`, `category`, `parentId`, `inherits`, `profile`, `active` |
| `source` | Quelle ohne Datei registrieren (Gespräch, gelesene Seite) | `id`, `kind`, `title`, `locator`, `status`, `date` |
| `source_status` | Status oder Bereich einer Quelle korrigieren | `sourceId`, `status`, `scopeIds`, `reason` |
| `insight` | Erkenntnis | siehe unten |
| `reference` | Referenz für das visuelle Gedächtnis | siehe unten |
| `review` | Prüfung einer Erkenntnis oder Referenz | `target`, `action` (`confirm`, `reject`, `revoke`, `supersede`), `reason`, `by`, `replacement` |
| `answer` | Antwort auf eine Frage, optional mit Erkenntnis | `question` (Schlüssel), `answer` (möglichst wörtlich), `choice`, `insight` |

Eine Aussage einer Person ohne Beleg bekommt automatisch eine Quelle „Gespräch <Datum>“ mit dem Zitat. Gemischte Rückmeldungen wie „Farben stimmen, Komposition zu konservativ“ gehören in getrennte Einträge.

### `get_brand_understanding`

Ohne `workspace`: Liste der Marken. Mit `workspace`:

- `architecture[]`: Bereiche mit Parent, Vererbung je Dimension, Profil, Anzahl Quellen und `inheritanceHints` (was die Belege über die Vererbung nahelegen).
- `sources`: nach Status, Art und Lesetiefe, plus Liste.
- `knowledge[]` je Bereich: Anzahl je Art, Signaturen, Verbindliches, Philosophie (gesagt gegen Hypothesen), Widersprüche, `publish` (ob ein Profil kompilierbar ist und was fehlt).
- `questions`: `ask` (höchstens drei) und `deferred`.
- `references`: Anzahl je Funktion.
- `show`: Vorschaubilder einzelner Quellen oder Seiten. `read`: gelesener Text einer Quelle.

### `get_brand_context`

Eingabe: `workspace`, `scopeId` oder `productId` (sonst aus dem Briefing aufgelöst), `brief`, `medium`, `application`, `campaign`, `audience`, `dimensions`, `functions`, `mode` (`on-brand` oder `explore`), `view` (`json`, `markdown`, `both`), `includeImages`.

Antwort `langvas.brand-context/v1`:

| Feld | Inhalt |
| --- | --- |
| `scope` | aufgelöster Bereich, wie aufgelöst (`given`, `matched`, `ambiguous`, `root`), Kandidaten, Abstammung, Profil |
| `binding.values` | exakte Werte: Hex, CMYK, Pantone, Schriften, Logo-Assets |
| `binding.rules` | ausdrückliche Vorgaben und Verbote |
| `signatures` | woran man die Marke erkennt, mit Begründung |
| `tendencies` | starke Tendenzen |
| `contextual.applies` / `contextual.elsewhere` | gilt für diesen Auftrag / gilt anderswo, mit Bedingungen. Das Medium wird über Medienfamilien erkannt („Plakat“ passt zu „print“). |
| `habits` | häufig, aber in wechselnden Rollen. Dürfen gebrochen werden. |
| `latitude` | Ausnahmen als Präzedenzfälle, Experimente nur in Explore, offene Dimensionen ohne Markenbeleg |
| `philosophy` | `stated` (Person oder Dokument), `observed`, `hypotheses` (gedeutet) |
| `uncertain` | Offenes und Widersprüchliches |
| `inheritance` | Dimensionen, deren Vererbung unklar ist, mit Herkunft |
| `references` | Referenzen nach Funktion, fehlende Funktionen |
| `learnings` | freigegebene Einträge aus dem Markengedächtnis für dieses Profil |
| `history` | frühere Stände. Nicht verwenden, nur zur Abgrenzung. |
| `questions` | offene Fragen für diesen Bereich |

Jeder Eintrag hat `kind`, `basis`, `confidence`, `from` (Bereich und Weg der Vererbung: `self`, `yes`, `partial`, `unknown`), `sources`, gegebenenfalls `frequency` (Beispiele, Anteil, Fläche), `kindReason` und `why`.

### `find_brand_references`

Eingabe wie Kontext plus `functions` (z. B. `packaging`, `typography`, `pattern`, `product-staging`, `photography`, `color-use`, `composition`, `spatial-depth`, `signature-detail`), `limit`, `counterexamples`, `includeDrafts`, `includeImages`. Liefert Referenzen mit Ausschnitt, Begründung, Bereich und Vererbungsweg. Alte und fremde Quellen liefern nie Referenzen, Entwürfe nur auf Wunsch.

## Datenmodell

Ein Journal pro Workspace (`langvas.brand-understanding/v1`). Lokal als Dateien unter `LANGVAS_HOME/understanding/<workspace>/`, über HTTP in der Tabelle `langvas_brand_understanding`. Ereignisse werden nur angehängt, nie geändert. Der Stand ergibt sich aus dem Abspielen.

| Ereignis | Inhalt |
| --- | --- |
| `workspace` | Name |
| `scope` | Bereich. `parentId` ist organisatorisch. `inherits` ist gestalterisch, je Dimension `yes`, `partial`, `no`, `unknown`, mit `*` für alle übrigen. Zyklen werden abgelehnt. |
| `source` | Quelle mit `kind`, `status` (`current`, `legacy`, `draft`, `external`, `reference`, `unknown`), `statusBasis` (`name`, `person`, `document`, `default`), Datum mit Herkunft, Lesetiefe |
| `insight` | Erkenntnis, siehe unten |
| `reference` | Referenz mit `functions`, `notFor`, `region` (0 bis 1), `quality` (`exemplary`, `typical`, `counterexample`), `why`, optional `layers` |
| `review` | Prüfung mit Begründung und Urheber |
| `answer` | Antwort auf eine Frage |

### Erkenntnis (`insight`)

| Feld | Bedeutung |
| --- | --- |
| `dimension` | offen, bekannte Werte z. B. `philosophy`, `principle`, `voice`, `color`, `typography`, `logo`, `imagery`, `photography`, `illustration`, `pattern`, `graphic-elements`, `composition`, `layout`, `hierarchy`, `product`, `packaging`, `space`, `motion`, `people`, `production` |
| `subject` | Worauf sie sich bezieht, z. B. `color:#c8f000`, `font:hafen sans`. Gleiche Subjekte werden zu einem Muster zusammengeführt. |
| `role` | Rolle, z. B. Handlungsaufforderung, Grundfläche, Titel |
| `statement`, `why` | Aussage und Begründung |
| `basis` | `observed` (sichtbar oder gemessen), `stated` (gesagt oder geschrieben), `inferred` (gedeutet) |
| `by` | `person`, `document`, `agent`, `langvas` |
| `kind` | nur bei ausdrücklicher Aussage. Sonst leitet Langvas die Art ab. |
| `context` | Bedingung: Kampagne, Medium, Einsatz, Zielgruppe, Notiz |
| `value` | `hex`, `cmyk`, `pantone`, `family`, `weights`, `style`, `area`, `number`, `unit`, `assetId` |
| `evidence[]` | `sourceId`, `locator`, `region`, `quote`, `example` |
| `options` | nur bei offenen Fragen: mögliche Antworten |

Status einer Erkenntnis: `active`, `confirmed`, `rejected`, `superseded`. Nichts wird gelöscht. `revoke` macht die letzte Entscheidung rückgängig, die Geschichte bleibt sichtbar.

### Arten

| Art | Wann |
| --- | --- |
| `binding` | ausdrücklich verbindlich |
| `signature` | daran erkennt man die Marke. Gedeutet, wenn eine nicht neutrale Farbe oder Schrift eine Rolle in mindestens 80 % von mindestens drei Beispielen füllt. |
| `tendency` | in mindestens 25 % der Beispiele (ab 60 % in gleicher Rolle mit höherer Sicherheit) oder ausdrücklich „immer“ oder „meist“ |
| `contextual` | nur in einem Kontext |
| `habit` | häufig, aber in wechselnden Rollen |
| `experiment` | nur in Entwürfen |
| `exception` | einmalig bei mindestens vier Beispielen |
| `open` | zu wenig Belege, nur alt oder fremd, oder ausdrücklich offen |

Eine ausdrückliche Art aus einer Quelle oder von einer Person gewinnt immer gegen die Ableitung.

### Fragen

Jede Frage hat `key`, `question`, `why` (was sich mit der Antwort ändert), `options`, `assumedMeanwhile` (was bis dahin gilt), `evidence`, `items` und `score`. Gewichtet nach Wert, grob in dieser Reihenfolge: Generationen, widersprüchliche Aussagen, Vererbung bei klarer Abweichung, mögliche Signaturen (auch kleine, aber feste Farben), offene Fragen aus Quellen, fehlende Haltung, Ausnahmen, „Warum“. Höchstens eine „Warum“- und eine Signatur-Frage pro Dimension. Beantwortete Schlüssel kommen nicht wieder.

## Brücke zum bestehenden System

- `compileEssence(state, scopeId)` baut ein `BrandEssence`, wenn mindestens eine Farbe mit Hexwert, eine Schrift, ein Prinzip oder eine Haltung und eine Bildwelt belegt sind. Sonst nennt es, was fehlt. Unbelegte Pflichtfelder sind als „nicht belegt“ markiert, nichts wird erfunden.
- `understandingCatalog(base, u)` legt Bereiche mit `profile: true` zusätzlich in den bestehenden Katalog. Bestehende Kits mit gleicher ID gewinnen. Referenzen werden als Vorbilder mit `src: "u:<id>"` durchgereicht.
- `get_creative_direction`, `prepare_concept` und die übrigen Werkzeuge sehen veröffentlichte Profile wie jede andere Marke.
