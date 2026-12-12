# Marken-Onboarding und Markenverständnis

Branch `feat/brand-understanding` auf Basis von `feat/headless-creative-projects`. Nicht auf `main` gemergt.

Langvas soll eine Marke so gut verstehen, dass ein angeschlossener Agent auch für eine völlig neue Aufgabe eine markentypische Lösung findet. Dieses Dokument beschreibt, was dafür gefehlt hat, wie es jetzt gebaut ist, welche Annahmen ich anders sehe und was noch offen ist. Die Schnittstellen stehen in [brand-understanding-api.md](brand-understanding-api.md).

## Kurz gesagt

- Ein Agent übergibt alles, was es zu einer Marke gibt: Ordner, PDFs, Figma, Website, Schriften, Logos, Präsentationen, Gespräche. Langvas liest, was es selbst lesen kann, und sagt ehrlich, was es nicht kann.
- Alles landet in einem **Markenverständnis** pro Marke oder Organisation. Es trennt, was gemessen wurde, was jemand gesagt hat und was gedeutet ist. Jede Erkenntnis zeigt auf ihre Quelle.
- Langvas ordnet jede Erkenntnis einer Art zu: verbindlich, Signatur, starke Tendenz, kontextabhängig, Gewohnheit, Experiment, einmalige Ausnahme oder offen. Häufigkeit allein entscheidet das nie.
- Alte CI, Entwürfe, Moodboards und Wettbewerber werden nicht zu einer Identität gemittelt. Sie bleiben sichtbar, zählen aber nicht als aktuelle Marke.
- Subbrands erben gestalterisch nur, was belegt oder bestätigt ist, und zwar je Dimension (Farbe, Schrift, Haltung …).
- Langvas stellt höchstens drei Fragen auf einmal, sortiert nach Wert, und sagt dazu, was es bis zur Antwort annimmt.
- Für einen konkreten Auftrag liefert `get_brand_context` genau das Wissen, das für diesen Bereich und dieses Medium gilt, auch für Medien, die Langvas nicht kennt.
- Langvas ruft selbst kein Sprachmodell und kein Bildmodell auf. Deuten und Gestalten bleibt beim Agenten.

## 1. Lücken im bisherigen Stand

1. **Kein dauerhaftes Onboarding.** `inspect_brand_sources` und `prepare_brand_study` messen und sortieren, behalten aber nichts. Jede Sitzung fing bei null an. Ein Markenmodell entstand nur über die Extraktion im Canvas oder als handgeschriebene JSON-Datei.
2. **Zwei getrennte Modelle der Markenarchitektur.** `Identities` (Produkte, Designprofile, über eine Umgebungsvariable) und `subBrands` im Marken-Modell wussten nichts voneinander. Vererbung war ein Entweder-oder pro Produkt, nicht je Dimension.
3. **Gewicht vermischt Häufigkeit und Bedeutung.** `always … never` sagt, wie oft etwas vorkommt. Ob man die Marke daran erkennt, war nur über das spätere Feld `significance` möglich, und das setzt niemand automatisch.
4. **Generationen nur über Namen.** „old CI“ im Seitennamen wurde erkannt, zwei Stände ohne Namenshinweis nicht.
5. **Herkunft zu grob.** `measured / read / inferred / confirmed` unterscheidet nicht, ob eine Person etwas gesagt hat oder ein Dokument. Gedeutete Philosophie war nicht von belegter zu trennen.
6. **Vorbilder ohne Funktion und Ausschnitt.** Exemplare hatten sieben feste Aspekte, keine Region und keine Gegenbeispiele. Für „zeig mir, wie die Marke Produkte inszeniert“ gab es keinen Zugriff.
7. **Viele Quelltypen fehlten:** Schriftdateien, SVG-Logos, InDesign, PowerPoint, Design Tokens, Interviews.
8. **Fragen waren nicht gespeichert und nicht gewichtet.** Offene Fragen standen im Modell, aber nichts hat sie priorisiert oder Antworten zurückgeführt.
9. **Die Creative Direction las nur Kit und Essenz.** Kontextwissen wie „nur in Kampagne X“ oder „nur im Druck“ kam als Freitext an.

## 2. Kritik an der Architektur

- **Gut und übernommen:** das Event-Journal mit Vorschlag, Prüfung und Widerruf (`memory.ts`), die Quellen-Klassifikation über Namen (`sources.ts`), die gemeinsame Messung pro Motiv (`visual-groups.ts`), die Identitätsauflösung aus Briefings (`identity.ts`) und der Grundsatz, dass Langvas kein Modell aufruft.
- **Zu starr:** `BrandEssence` ist ein gutes Ausgabeformat, aber ein schlechtes Arbeitsformat. Es verlangt Vollständigkeit (Titelbau, Ton, Medien) und hat keinen Platz für Widersprüche, Generationen oder Belege je Aussage. Deshalb arbeitet das Onboarding auf einem eigenen Journal und **kompiliert** erst am Ende in `BrandEssence`, wenn das Minimum belegt ist.
- **Zu viele Werkzeuge:** Der MCP-Server hat schon rund 30 Werkzeuge. Ich habe fünf ergänzt und keine weiteren Varianten gebaut. Die bestehenden Werkzeuge bleiben unverändert.
- **Parallele Modelle vermieden:** Das Onboarding nutzt `classify`, `Identities`, `deltaE`, `measureSite`, `readParts`, `essenceToKit` und `BrandMemory` weiter. Neu ist nur, was es vorher nicht gab: ein dauerhaftes, belegtes Verständnis mit Bereichen.

## 3. Plan und Priorität

| Priorität | Inhalt | Stand |
| --- | --- | --- |
| 1 | Datenmodell: Bereiche mit Vererbung je Dimension, Quellen mit Status, Erkenntnisse mit Herkunft und Art, Referenzen, Prüfungen | gebaut |
| 2 | Auswertung: Häufigkeit gegen Bedeutung, Widersprüche, Generationen, Vererbungshinweise | gebaut |
| 3 | Wenige, gewichtete Fragen mit Annahme bis zur Antwort | gebaut |
| 4 | Kontext für einen Auftrag inklusive unbekannter Medien | gebaut |
| 5 | Leser für die Formate, die ohne Modell lesbar sind | gebaut, siehe Tabelle |
| 6 | Brücke zum bestehenden Marken-Modell und zur Creative Direction | gebaut |
| 7 | Visuelles Gedächtnis nach Funktion, mit Ausschnitten | gebaut, Ausschnitte setzt der Agent |
| 8 | Ebenen-Zerlegung und Segmentierung | vorbereitet (`layers` an Referenzen), nicht gebaut |
| 9 | Freigaben an Review-Zugang binden, Projektebene im Gedächtnis | offen |

## 4. Annahmen, die ich anders sehe

1. **„Langvas soll die Marke verstehen.“** Langvas kann messen und ordnen, aber keine Bilder deuten. Wer versteht, ist der angeschlossene Agent. Langvas sorgt dafür, dass dessen Deutungen als Deutungen markiert bleiben, mit Belegen gespeichert werden und widerrufbar sind. Das ist ehrlicher als ein eingebautes Modell und hält Langvas modellunabhängig.
2. **„Wichtiges erkennt man an der Häufigkeit.“** Das Gegenteil passiert oft: Weiß ist überall und bedeutet nichts. Langvas schließt deshalb neutrale Farben und Systemschriften von Signaturen aus und schaut auf die **Rolle**: Füllt eine Farbe in acht von acht Fällen die Rolle „Handlungsaufforderung“, obwohl sie nur 2 % der Fläche hat, ist das eine wahrscheinliche Signatur. Auch das bleibt eine Deutung, bis jemand sie bestätigt.
3. **„Neu ist richtig.“** Ein Datum entscheidet nichts. Langvas nimmt Datum, Name, Ordner, Rolle und gemeinsames Vorkommen als Signale. Wenn zwei Stände dieselbe Rolle füllen und nie zusammen auftreten, fragt Langvas nach, statt zu raten.
4. **„Die Marke hat eine Philosophie.“** Viele Marken haben keine ausgesprochene. Ohne Aussage einer Person oder eines Dokuments gibt es keine Philosophie, nur markierte Hypothesen. Langvas fragt danach, wenn genug Material da ist.
5. **„Organisatorisch gehört X zu Y, also erbt X von Y.“** Nicht unbedingt. Eine Kindersendung einer Stiftung kann Haltung und Ton übernehmen, aber Farben und Schrift nicht. Vererbung ist deshalb je Dimension einstellbar und bleibt „unklar“, bis es Belege oder eine Antwort gibt.
6. **„Ein vollständiges Profil ist Voraussetzung.“** Nein. Ein halbes Verständnis ist nutzbar, solange es sagt, was es nicht weiß. Der Kontext nennt offene Dimensionen ausdrücklich als Spielraum.
7. **„Alle Formate sollen voll unterstützt werden.“** InDesign (.indd), Keynote und native Illustrator-Ebenen sind proprietär. Ehrlicher ist: lesen, was geht, und für den Rest sagen, in welches Format man exportieren soll.

## 5. Was Langvas selbst lesen kann

| Quelle | Stufe | Was gelesen wird | Was fehlt |
| --- | --- | --- | --- |
| PDF | teilweise | Text je Seite, eingebettete Schriften, Farbflächen je gerenderter Seite, genannte Hex-, CMYK- und Pantone-Werte, Datum | Rollen der Farben, Bildinhalte, in Pfade umgewandelte Schrift |
| Illustrator (.ai) | teilweise | wie PDF, wenn mit PDF-Kompatibilität gespeichert | native Ebenen |
| InDesign | teilweise | IDML: Farbfelder (CMYK und RGB), Schriften, Text | .indd wird nicht gelesen |
| Figma | teilweise | mit `LANGVAS_FIGMA_TOKEN`: Seiten, Frames, Abschnitte, Status, Schrift und Farben je Frame; sonst über den Figma-Client als `parts` | Versionsverlauf, alte Frames werden nicht gemessen |
| Website | teilweise | Startseite: Farben mit Rollen, Schriften mit Rollen | Unterseiten, Bildinhalte; braucht lokalen Browser |
| Bilder | teilweise | Farbflächen mit Anteil, Vorschau, Ausschnitte | Inhalt und Stil sieht der Agent |
| SVG, Logos | voll | Farben, Schriften, Datei als Original-Asset | in Pfade umgewandelte Schrift |
| Schriften | voll | TTF, OTF, WOFF: Familie, Schnitt, Gewicht, Lizenz | WOFF2 nur über den Dateinamen |
| PowerPoint | teilweise | Theme-Farben und -Schriften, Text und Farben je Folie | Bilder und Layout; Keynote nicht |
| Word, Text, Markdown, Gespräche | teilweise | Text und darin genannte Farbwerte | Aussagen trennt der Agent |
| Design Tokens | voll | W3C, Style Dictionary, Figma-Variablen, flache Tabellen | Bedeutung nur, wenn beschrieben |
| Langvas-Modelle und Brand Kits | voll | alles, inklusive Teilmarken und offener Fragen | |
| Video | nur Metadaten | Dateiname | Standbilder als Bilder einlesen |

Alles Gelesene ist eine Beobachtung, keine Regel. Vorschauen, Text und Ausschnitte liegen neben dem Journal in `LANGVAS_HOME` (lokal) und nie im Repository.

## 6. Szenarien, die getestet sind

Alle Tests laufen mit erfundenen Marken, ohne Netz und ohne Modellaufrufe.

- **Häufigkeit gegen Bedeutung:** Ein Lime auf 2 % der Fläche, das in allen acht Kampagnenseiten die Handlungsaufforderung trägt, wird als wahrscheinliche Signatur erkannt. Weiß, das überall ist, nicht. Ein einmaliges Orange wird zur Ausnahme mit Rückfrage.
- **Generationen:** Ein Jahresbericht von 2015 mit eigener Serifenschrift und eine Kampagne von 2024 füllen dieselbe Rolle und treten nie zusammen auf. Langvas fragt, welcher Stand gilt. Nach der Antwort wandert der alte Stand in „Frühere Stände (nicht verwenden)“.
- **Entwürfe und Wettbewerber:** Ein Pink aus dem Ordner „Entwürfe“ erscheint nur im Modus Explore als Spielraum. Ein Moodboard „Wettbewerb“ liefert nie Referenzen.
- **Subbrand:** Eine Kindersendung mit eigener Schrift und Palette bekommt ihre eigene Sprache. Haltung und Ton kommen von der Dachmarke, sobald das bestätigt ist. Vorher sind geerbte Farben als „Vererbung unklar“ markiert.
- **Hypothesen:** Eine gedeutete Haltung bleibt Hypothese. Ablehnen, Widerrufen und Ersetzen sind nachvollziehbar, nichts wird gelöscht.
- **Veröffentlichung:** Ein Bereich mit `profile: true` erscheint in `list_brands`, und `get_creative_direction` nutzt seine Farben und Schriften.
- **Lokaler Ordner:** SVG-Logo, Tokens, Interview, Schrift, PPTX, IDML, PDF, `.indd` und Bilder in „Archiv“ und „Entwürfe“. Status kommt aus den Ordnernamen, `.indd` wird ehrlich als nicht lesbar gemeldet, ein zweiter Import ändert nichts.

## 7. Probelauf mit echtem Material

Lokal, außerhalb des Repositorys, ohne kostenpflichtige Aufrufe.

**Heukelbach** (Marken-Modell aus `langvas-ds/heukelbach-essenz.json`):

- Die vier Teilmarken werden zu Bereichen: LebenPlus erbt nichts (eigene CD), grow und „Für Suchende“ erben alles, DarumOstern erbt Haltung und Ton.
- Ein Auftrag „Newsletter von LebenPlus an Senioren“ bekommt Brucher Blau, Quincy CF und das Siezen, aber kein Neon Lime und kein Green Velvet.
- Ein Auftrag „Plakat für das Grow-Jugendcamp“ landet bei grow, erbt die Dachmarke und bekommt die Druckvorgaben (8 mm Rand, CMYK-Aufbau). Ein Instagram-Post bekommt stattdessen die Social-Vorgaben.
- Die drei ersten Fragen sind: Ist Neon Lime (etwa 5 % Fläche, aber immer Button) eine Signatur? Lime als Sonderfarbe drucken? Das Orange auf dem Spendenflyer: Marke oder Ausnahme? Das sind genau die bekannten Konfliktfälle.
- Gefunden und behoben: Fragen nannten interne Schlüssel statt Farbnamen, jede verbindliche Farbe erzeugte eine „Warum“-Frage, offene Fragen aus dem Modell tauchten als Philosophie auf, „Plakat“ passte nicht zu einer Druckvorgabe, Bildwelten mit „Standard für alle Medien“ galten als kontextabhängig.

**pick'em Figma:** Die Seitennamen der Datei sind ein guter Härtetest. „Packs V2 (current)“, „Packs V3 (draft)“, „Package Final (old CI)“, Brandguides und die Wettbewerber unter „Research“ werden richtig eingeordnet, sobald der Abschnittstrenner zum Pfad gehört (das tut der Figma-Leser bereits). Unklar bleiben Seiten wie „Displays“ oder „Pitch Deck“; dort fragt Langvas oder behandelt sie als unbekannt. Ein vollständiger Import braucht `LANGVAS_FIGMA_TOKEN` oder den Figma-Client.

Nicht möglich aus der Cloud: `heukelbach-design-system.vercel.app` und `heukelbach.org` sind vom Container aus gesperrt. Lokal liest `npm run brand:onboard -- heukelbach https://…` die Startseite.

## 8. Grenzen und nächste Schritte

1. **Freigaben:** `record_brand_knowledge` nimmt `by: "person"` vom Agenten entgegen. Das ist nachvollziehbar und widerrufbar, aber keine echte Freigabe. Für die HTTP-Schnittstelle sollten Bestätigungen an den Review-Zugang gebunden werden, wie bei `confirm_learning`.
2. **Bildinhalte:** Rollen, Bildstil, Komposition und Tiefe hält der Agent fest. Ohne seinen Blick bleiben Bilder Farbflächen.
3. **Figma-Altstände:** `readParts` misst Frames mit Status alt, Entwurf oder fremd nicht. Generationen in Figma erkennt Langvas dann nur über Namen.
4. **Website:** nur die Startseite.
5. **Routing:** `get_creative_direction` nutzt für die Zuordnung eines Briefings zu einer Teilmarke noch `LANGVAS_BRAND_MAP`. `get_brand_context` löst Bereiche selbst auf. Zusammenführen, sobald die Markenarchitektur aus dem Onboarding die Umgebungsvariable ersetzen soll.
6. **Projektwissen:** Lernen aus Varianten läuft weiter über das bestehende Markengedächtnis (`propose_learning`, Review). `get_brand_context` zeigt bestätigte Einträge unter `learnings`. Eine eigene Projektebene im Markenverständnis gibt es nicht, damit Projektentscheidungen nicht ins Markenbild sickern.
7. **Ebenen und Segmente:** Referenzen haben ein Feld `layers` für spätere Zerlegung. Die Zerlegung selbst gehört zum anderen Strang.

## Lokal ausprobieren

```bash
npm run brand:onboard -- meine-marke ~/Marke/ --name "Meine Marke" --brief "Plakat für die Sommerkampagne"
```

Daten landen in `~/.langvas/understanding/` (oder `LANGVAS_HOME`). Mit `--json` kommt die volle Antwort.
