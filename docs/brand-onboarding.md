# Intelligentes Brand Onboarding

Ein Agent gibt Langvas über MCP einen ungeordneten Bestand an Markenmaterial. Langvas ordnet die Quellen, erkennt die Markenarchitektur, trennt Häufigkeit von Bedeutung, stellt einem Menschen nur die Fragen, die das Verständnis wirklich verbessern, und legt das bestätigte Wissen im bestehenden Markengedächtnis ab. Von dort nutzt es `get_creative_direction` für jede neue Aufgabe, auch für Medien, die es bei der Marke noch nie gab.

Die Werkzeuge und Datenverträge stehen in [brand-onboarding-api.md](brand-onboarding-api.md).

## Kurz gesagt

- **Eine Onboarding-Akte pro Organisation.** Sie hält Quellen, Beobachtungen, Markenarchitektur und die Antworten der Menschen. Sie ist unterbrechbar, fortsetzbar und korrigierbar, weil sie nur Ereignisse anhängt und den Stand bei jedem Aufruf neu berechnet.
- **Kein zweites Markengedächtnis.** Die Akte ist ein Arbeitsstand. Bestätigtes Wissen geht als offener Vorschlag in das vorhandene `BrandMemory` auf main, inklusive der Bild-Vorbilder (Visual Memory). Freigeben, ablehnen und widerrufen laufen über den vorhandenen Review-Zugang (`confirm_learning`).
- **Langvas ruft kein Modell auf.** Der Agent sieht und deutet. Langvas misst, ordnet, belegt, rechnet die Achsen aus, formuliert Fragen und prüft, dass nur bestätigte Aussagen zu Markenwissen werden.
- **Häufigkeit ist eine von acht Achsen.** Häufigkeit, Rollenkonsistenz, Bedeutung, Kontext, Herkunft, Aktualität, Konfidenz und Freigabe stehen getrennt nebeneinander. Ein seltenes Lime als einzige laute Farbe wird als mögliche Signatur erkannt, ein einmaliges Orange als offene Ausnahme.

## Architekturvorschlag

```
Quellen (Figma, PDF, Web, Bilder, …)
   │  Agent liest und sieht, Langvas misst Vorschauen selbst
   ▼
add_brand_sources ──► Onboarding-Akte (Ereignisse je Organisation)
                         │  bei jedem Aufruf neu berechnet:
                         │  Herkunft je Teil · Dubletten · Designwelten · Zuordnung
                         │  Architektur · Achsen je Element · Beziehungen · Fragen
                         ▼
review_brand_onboarding ──► Fragen mit Bildern ──► Mensch
                         ▲                            │
                         └── record_onboarding_decision (wörtliche Antwort)
                         │
publish_brand_understanding (Vorschau, dann save)
   ▼
BrandMemory (bestehend): offene Vorschläge mit Achsen + archivierte Vorbilder
   │  confirm_learning im Review-Zugang
   ▼
get_creative_direction: Entscheidungen mit Bedeutung, Stärke, Belegen, Vorbildern mit "übernehmen" und "nicht übernehmen"
```

### Wichtigste Entscheidungen und Trade-offs

| Entscheidung | Warum | Preis |
| --- | --- | --- |
| Akte als Ereignis-Journal, Analyse ohne gespeichertes Ergebnis | Neue Quellen, Korrekturen und Widerrufe wirken sofort. Nichts Berechnetes wird stillschweigend zur Tatsache. | Jeder Aufruf rechnet neu. Bei sehr großen Beständen (mehrere tausend Teile) wird das langsamer. Dann lohnt ein Cache je Revision. |
| Akte getrennt vom Markengedächtnis | Arbeitsstand, Fragen und Hypothesen gehören nicht ins Gedächtnis, das jede Creative Direction liest. Eine Organisation hat mehrere Profile, das Gedächtnis ist je Profil. | Ein zusätzlicher Speicherort. Er enthält aber nur Rohdaten und Antworten, keine zweite Wahrheit über die Marke. |
| Veröffentlichen erzeugt nur Vorschläge | Freigaben bleiben an den vorhandenen Review-Zugang gebunden. Das schließt die Lücke des früheren Branches, in dem ein Agent `by: person` setzen konnte. | Ein Mensch muss jede Aussage einzeln freigeben. Für viele Einträge wäre eine Sammelfreigabe im Review bequemer (offen). |
| Zwei Erweiterungsfelder statt neuer Gedächtnisarten | `insight` an Vorschlägen und `takes`/`notFor` an Vorbildern reichen, damit die Achsen und die Differenzierung erhalten bleiben. Bestehende Einträge bleiben gültig. | `aspect` im Gedächtnis kennt nur sieben Merkmale. Die feinere Dimension steht in `insight.dimension`. |
| Neues Designprofil nur aus bestätigten Werten | Ein Profil aus Farben und Schriften, die ein Mensch oder Leitfaden bestätigt hat. Nichts wird ergänzt, um Lücken zu füllen. | Das Profil ist am Anfang schmal. Bildwelten, Titelbau und Medien kommen über das Gedächtnis oder ein späteres Marken-Modell. |
| Agent als Auge, Langvas als Buchhaltung | Modellunabhängig, keine Kosten, keine Bilddeutung im Code. | Ohne einen Agenten, der Bilder beschreibt, bleiben Bilder Farbflächen und Helligkeitsraster. |

### Was es auf main schon gab und was gefehlt hat

Vorhanden und wiederverwendet: die Benennungsklassifikation (`classify` in `sources.ts`), die Stilgruppen aus Messwerten (`visualGroups`), die Messung von Bildern, PDF-Seiten, Figma-Frames und Websites (`readParts`, `rasterVisual`), das Markengedächtnis mit Vorschlag, Review und Widerruf, das Visual Memory mit archivierten Vorbildern und die universelle Creative Direction.

Gefehlt hat: eine dauerhafte, fortsetzbare Akte (`inspect_brand_sources` vergisst nach jedem Aufruf alles), eine Markenarchitektur mit Vererbung je Dimension (das Produktverzeichnis in `LANGVAS_BRAND_MAP` kennt nur eine Zuordnung pro Produkt), getrennte Achsen pro Element, Beziehungen zwischen Elementen, Generationen ohne Namenshinweis, Widersprüche zwischen Leitfaden und Praxis, Fragen mit Antwortoptionen, die direkt eine Entscheidung erzeugen, und der Weg vom Onboarding ins Gedächtnis.

### Verhältnis zum Branch feat/brand-understanding

Der frühere Branch hatte ein eigenes Journal mit eigener Referenzverwaltung neben dem Markengedächtnis. Genau das sollte nicht wieder entstehen. Übernommen habe ich die Ideen, die sich bewährt haben: Bereiche mit Vererbung je Dimension, Herkunft getrennt nach gemessen, gesagt und gedeutet, Signaturen aus Rollenexklusivität statt Häufigkeit, höchstens drei Fragen auf einmal. Der Code ist neu und auf main gebaut.

## Wie Langvas gewachsene Figma-Archive auseinanderhält

Jeder Teil (Frame, Seite, Zeichenfläche, Bild) bekommt einen Status mit Begründung und Sicherheit:

| Status | Woran erkannt | Zählt als Beleg |
| --- | --- | --- |
| reference | Quelle als Leitfaden gekennzeichnet oder so benannt | ja, Aussagen gelten als „stated“ |
| current | ausdrücklich so benannt („freigegeben“, „live“) oder von einem Menschen bestätigt | ja |
| candidate | keine Hinweise | ja, mit niedriger Sicherheit |
| contextual | Kampagne, Saison, Kooperation | ja, mit Kontext |
| legacy | „Archiv“, „alte CI“ oder als früherer Stand beantwortet | nein, bleibt als Historie sichtbar |
| draft | „Entwurf“, „WIP“, „Idee“ | nein |
| external | Moodboard, Wettbewerb, oder der Agent erkennt eine fremde Marke | nein |
| duplicate | gleiches Bild, gleicher Fingerabdruck oder fast gleicher Export | nur das beste Exemplar zählt |

Weitere Signale stehen am Teil: Datum mit Herkunft, verwendete Styles und Komponenten, die Rolle der Quelle. Ein Datum ist ein Indiz. Zwei Designwelten unter derselben Marke, von denen eine deutlich älter ist, ergeben eine Frage („früherer Stand?“), keine automatische Einordnung. Langvas erfindet keine Zeitstempel: Ohne gelesenes Datum steht keins in der Ausgabe.

Die Zuordnung zu Marken folgt dieser Reihenfolge: Entscheidung eines Menschen, ausdrückliche Zuordnung in der Quelle, Name auf der innersten benannten Ebene (eine Seite „Kinderbande“ in einer Datei „Lichtwerk“ gehört zur Kinderbande), dann visuelle Ähnlichkeit. Die letzte ist als solche gekennzeichnet. Text im Motiv zählt nie, weil eine Erwähnung kein Stilbeweis ist.

## Markenarchitektur

Knoten mit freier Art: Organisation, Identität, Produktfamilie, Variante, Kampagne, Kontext, Generation oder anderes. Organisatorische Zugehörigkeit (`parentId`) und gestalterische Übernahme (`inherits` je Dimension) sind getrennt. Eine eigenständige Teilmarke (`ownIdentity`) trägt nichts zum Bild der Dachmarke bei. Eine Organisation selbst hat kein Aussehen und mittelt nichts.

Vererbung ist selektiv und belegt: Langvas schlägt je Dimension vor, ob ein Kind übernimmt (gemeinsame Elemente) oder ersetzt (keine gemeinsamen Elemente), und fragt nach. Bis zur Antwort erbt ein Kind nichts. Bei Varianten zählt als gemeinsame DNA nur, was die Familie selbst zeigt oder mindestens zwei Varianten teilen. Die Pfirsichfarbe einer Sorte wird so nie zur Farbe der Minzsorte.

## Gestalterisches Verständnis

Der Agent übergibt pro Teil, was er sieht: Elemente mit Dimension, Rolle und Flächenanteil, Beziehungen (wo etwas eingesetzt wird und wo ausdrücklich nicht) und Aussagen aus Leitfäden mit Zitat. Die Dimensionen sind offen. Bekannt sind unter anderem Haltung, Farbe, Typografie, Komposition, Raum und Tiefe, Produktinszenierung, Muster, Gestaltungselemente, Bildwelt und Tonalität.

Beispiel Beziehung: Eine zweifarbige Holzmaserung wird als `applied-to background-surface` beobachtet. Ein Mensch bestätigt `applied-to product` mit `never`. Beides geht getrennt ins Gedächtnis. Die Creative Direction bekommt „Holzmaserung nie auf dem Produkt“ als eigene Entscheidung.

Pro Knoten entsteht ein Profil in Schichten: feste Werte, bestätigte Entscheidungen, Prinzipien, beobachtete Tendenzen, Hypothesen, Ausnahmen, Unklares, Signaturen (bestätigt oder vermutet), Spielräume, Beziehungen, Vorbilder, Vorlieben und Historie.

## Häufigkeit ist nicht Bedeutung

Für jedes Element rechnet Langvas getrennt:

- **Häufigkeit**: in wie vielen gezählten Beispielen, gemessen an allen Beispielen dieser Dimension.
- **Rolle und Konsistenz**: welche Rolle es meistens spielt und wie verlässlich.
- **Exklusivität**: ob es diese Rolle allein besetzt. Ein einmaliger Ausreißer bricht die Exklusivität nicht, er wird selbst zur Frage.
- **Kontexte und Quellen**, **zuletzt gesehen** mit Herkunft des Datums, **Herkunft** (gemessen, gesehen, im Leitfaden, von einem Menschen), **Konfidenz**, **Freigabe**.

Daraus folgen Hinweise, keine Urteile: „mögliche Signatur“ (selten, aber exklusiv und konsistent), „trägt die Rolle“ (häufig und exklusiv), „einmalig“ (Bedeutung unklar). Erst eine Antwort oder ein Leitfaden macht daraus einen festen Wert, ein Markenzeichen, eine bewusste Ausnahme oder etwas zu Vermeidendes.

Widersprüche zwischen Leitfaden und Praxis werden zur Frage. Bis zur Antwort bleibt keiner der Werte verbindlich.

## Visuelle Evidenz

Vorschauen speichert die Akte nach Inhalt (gleiches Bild, gleiche Datei). Ein Vorbild ist eine Entscheidung mit `take` (welche Qualitäten), `notFor` (wofür es ausdrücklich kein Vorbild ist), einer Formulierung, was zu übernehmen ist, und was nicht verallgemeinert werden darf. Beim Veröffentlichen archiviert Langvas das Bild im Visual Memory der Marke. `get_creative_direction` liefert es mit `takes` und `notFor` aus. So bleibt „gutes Vorbild für Typografie, schlechtes für Komposition“ erhalten.

## Interaktives Onboarding

`review_brand_onboarding` liefert höchstens so viele Fragen wie angefragt, sortiert nach Wirkung (wie viele Beispiele betroffen sind) und Art (Zuordnung und Generation vor Widerspruch, Signatur, Ausnahme, Vererbung, Kampagne, Vorliebe, Vorbild). Jede Frage hat Bilder, eine Begründung, was bis zur Antwort gilt, und Optionen. Eine Option erzeugt direkt die passende Entscheidung. Eine Frage verschwindet, sobald sie beantwortet ist oder sich ihre Grundlage erledigt hat, und kehrt nach einem Widerruf zurück.

Fragearten heute: Zuordnung einer Designwelt, gleiche Marke oder nicht, früherer Stand, widersprüchliche Benennung, Leitfaden gegen Praxis, mögliche Signatur, bewusste Ausnahme, Vererbung je Dimension, laufende Kampagne, welche Arbeit die Marke besser zeigt und welche Qualität eines Designs künftig gelten soll.

## Änderungen an gemeinsamen Kernmodulen

Klein und rückwärtskompatibel:

- `src/headless/memory.ts`: optionales Feld `insight` an Vorschlägen (Schema in `src/headless/insight-schema.ts`). `rememberedImage` kennt die Quelle `onboarding` und optional `takes` und `notFor`.
- `src/direction/brand.ts` (`applicableLearnings`): Einträge mit `insight` behalten Dimension, Stärke und Bedeutung. Die Häufigkeit erscheint als eigene Angabe. Ausnahmen gelten nur lokal.
- `src/direction/recall.ts` und `get_creative_direction`: Vorbilder tragen `takes` und `notFor` weiter.
- `src/headless/creative.ts`: optionales `Catalog.install` und ein optionaler fünfter Konstruktorparameter `onboarding`. Umgesetzt für den lokalen Katalog (schreibt `kits/<id>.json` einmalig) und die privaten Kits auf dem HTTP-Server.
- `src/mcp/server.ts`: registriert die Onboarding-Werkzeuge und einen Hinweis in den Server-Anweisungen.

Für die parallelen Stränge heißt das: Creative Reasoning und Visual Memory lesen weiter nur das Markengedächtnis. Wer dort `insight` findet, kann die Achsen nutzen, muss aber nicht.

## Annahmen, die ich anders sehe

1. **„Das System soll die Marke selbstständig verstehen.“** Langvas selbst sieht keine Bilder. Das ist Absicht: Modellunabhängigkeit und keine Kosten. Das Verständnis entsteht im Zusammenspiel. Der Agent deutet, Langvas zwingt diese Deutungen in Belege, Achsen und Fragen, und nur ein Mensch macht sie verbindlich.
2. **„Aktuelle Dateien sind die richtigen.“** Nur ein Indiz. Ein freigegebener Leitfaden von 2022 kann über einer Spielerei von gestern stehen. Deshalb fragt Langvas bei konkurrierenden Welten, statt nach Datum zu sortieren.
3. **„Alles einlesen, dann ist das Profil fertig.“** Ein Onboarding wird nie fertig. Die Akte ist dafür gebaut, dass neue Quellen jederzeit dazukommen und alte Antworten widerrufen werden können.
4. **„Je mehr Fragen, desto genauer.“** Jede Frage kostet Aufmerksamkeit. Langvas fragt nur dort, wo eine Antwort viele Beispiele betrifft oder ein Risiko klärt, und sagt, was bis dahin gilt.
5. **„Muster und Regeln programmieren.“** Es gibt keinen Katalog von Designregeln. Langvas kennt nur allgemeine Signale (Benennung, Datum, Exklusivität, Gemeinsamkeit). Was eine Marke ausmacht, kommt aus ihren Belegen und Antworten.

## Grenzen

- Langvas liest selbst PDF, Illustrator mit PDF-Kompatibilität, PNG, JPEG, WebP, Websites (Startseite, lokal) und Figma (mit Token, lokal). InDesign, Keynote, Sketch, Photoshop, EPS, TIFF, HEIC, Video und ZIP brauchen einen Export. Unbekannte Formate werden ehrlich als nicht gelesen gemeldet. Die vollständige Tabelle liefert `start_brand_onboarding`.
- Bildinhalte, Stil, Komposition, Tiefe und Tonalität liefert der Agent. Langvas kontrolliert die Struktur, nicht die Qualität seiner Beobachtung.
- `by: "person"` in `record_onboarding_decision` bestätigt der Agent. Das ist nachvollziehbar, aber keine Authentifizierung. Verbindlich wird Wissen erst durch die Freigabe im Review-Zugang.
- Über HTTP sind Anfragen auf 256 KB begrenzt. Vorschauen deshalb klein halten (etwa 768 px JPEG) und in mehreren Aufrufen senden.
- Alle Akten eines HTTP-Servers teilen sich einen Zugang. Getrennte Kunden brauchen getrennte Server und Datenbanken, wie beim Markengedächtnis.
- Die Analyse läuft bei jedem Aufruf neu. Bis etwa 2000 Teile ist das unkritisch. Darüber ist ein Cache je Revision der nächste Schritt.
- Generationen erkennt Langvas über Datum, Benennung und Antworten. Zwei undatierte, unbenannte Stände derselben Marke mit gleicher Schrift erscheinen als eine Welt.

## Offene Fragen

1. Sammelfreigabe im Review für alle Vorschläge eines Veröffentlichungsvorgangs?
2. Soll eine bestätigte Vorliebe („Arbeit A zeigt die Marke besser als B“) als eigener Gedächtniseintrag erscheinen, ähnlich wie Variantenbewertungen?
3. Wie weit soll Langvas Vorschauen selbst erzeugen (PDF-Seiten, Figma-Exporte) statt sie vom Agenten zu bekommen? Das wäre bequemer, bindet aber lokale Werkzeuge oder Zugangsdaten.
5. Ab wann reicht das Wissen für ein vollständiges Marken-Modell (`BrandEssence`) mit Titelbau, Bildwelten und Medien? Heute entsteht nur ein schmales Profil plus Gedächtniseinträge.

## Lokal ausprobieren

```sh
npm run brand:onboard -- meine-marke "Meine Marke" ~/Marke/ https://example.org
```

Liest Ordner rekursiv, meldet nicht lesbare Formate, übernimmt Dateidaten als „file-metadata“ und zeigt Architektur und die ersten Fragen. Die Akte liegt in `~/.langvas/onboarding/` (oder `LANGVAS_HOME`). Danach im Agenten mit `start_brand_onboarding` fortsetzen.

## Zuordnung im laufenden Betrieb

Mit `publish_brand_architecture` kann der Review-Zugang aktive Knoten mit installierten Profilen verbinden. Diese Zuordnung ergänzt `LANGVAS_BRAND_MAP`. Eine Änderung der Akte ist noch keine Änderung der veröffentlichten Zuordnung. Nach einem Widerruf auch die Zuordnung prüfen und bei Bedarf neu veröffentlichen. [Ablauf und Beispiel](brand-onboarding-api.md#publish_brand_architecture).
