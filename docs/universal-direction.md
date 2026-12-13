# Universelle Creative Direction

Stand 12.12.2026, Branch `feat/universal-direction` (aufgebaut auf `feat/brand-architecture`).

Nachtrag vom 13.12.2026. Die Auswertung der Marke bleibt deterministisch. Für die kreative Ausarbeitung kann der Agent inzwischen [GPT-6.3 Astra hinzuziehen](creative-workflow.md#creative-direction-mit-astra). Das folgende Dokument hält den ursprünglichen Vorschlag fest.

Dieses Dokument hat drei Teile: was heute da ist, was wir bauen und warum, und wo der Vorschlag Schwächen hat. Die technische Beschreibung der Schnittstelle steht in [universal-direction-api.md](universal-direction-api.md). Änderungen an Schnittstellen, die auch der parallele Strang (Onboarding, Extraktion, Markenarchitektur) nutzt, stehen getrennt in [schnittstellen-aenderungen.md](schnittstellen-aenderungen.md).

## 1. Bestandsaufnahme

Langvas weiß heute schon viel über eine Marke, aber es fragt dieses Wissen fast nur für ein Medium ab.

**Was medienunabhängig ist und bleibt**

- Das Marken-Modell (`src/contract/brand-essence.ts`): Haltung, Prinzipien, feste Werte (Farben, Schriften, Logos), Farbrollen mit Gewichten von „immer“ bis „nie“, Titelbau, Bildwelten, Elemente, Ton, Vorbilder, Widersprüche. Das ist bereits eine gute, medienneutrale Grundlage.
- Das Markengedächtnis (`src/headless/memory.ts`): Vorschläge werden erst nach menschlicher Freigabe wirksam, mit Verlauf und Widerruf. Geltungsbereich Marke, Einsatzort oder Kampagne.
- Produktstruktur und Designprofile (`src/headless/identity.ts`), Quellen- und Studienanalyse (`sources`, `grammar`, `composition`, `synthesis`). Das gehört zum parallelen Strang und bleibt unangetastet.

**Wo A4 fest eingebaut ist**

| Stelle | Was festgelegt ist |
| --- | --- |
| `assignment` in `memory.ts` | `format` kann nur `poster-a4` sein |
| `CreativeDirection.direct` in `creative.ts` | Medium immer `print`, Übergabe immer 210 × 297 mm mit 5 mm Rand und 3 mm Beschnitt, Ebenen „Hintergrund, Motiv, Headline, Details, Logo“ |
| `evaluate_design` | prüft nur das A4-Verhältnis und Textabstände in mm |
| `synthesize_direction` | sucht freigegebene Hinweise mit `format: "poster-a4"` |
| `prepare_visual` | Bildebenen im Verhältnis 2:3 für den A4-Beschnitt |
| Medienkataloge | `MediumSchema.id` (6 feste Werte), `mediumSchema` bei Vorbildern, `formatNames` und Stichwortlisten in `direction.ts`, `BrandRuleSchema.scope.format` |
| Creative Modes | gibt es nur für Bildaufträge, nicht für die Richtung selbst |
| Feedback | kennt kein Medium als Geltungsbereich und keinen Modus |

**Was fehlt**

1. Ein Briefing, das Medium, Format, Zielgruppe, Ziel, Nutzungssituation und Technik getrennt beschreibt.
2. Ein Weg, ein unbekanntes Medium zu verstehen, ohne dass es vorher jemand in einer Liste eingetragen hat.
3. Eine Unterscheidung zwischen „wie oft kommt etwas vor“ und „wie wichtig ist es für die Marke“. Heute steckt beides im Gewicht.
4. Eine Aussage, welche Markenentscheidung in ein neues Medium übertragbar ist und welche nur dort gilt, wo sie beobachtet wurde.
5. Ein Ergebnis, das jede Entscheidung mit ihrem Beleg, ihrer Stärke und dem erlaubten Spielraum ausgibt.

## 2. Vorschlag

### Kernidee: Eigenschaften statt Medienkatalog

Ein guter Creative Director fragt bei einem neuen Medium nicht „Welche Vorlage gilt?“, sondern: Wie lange schaut jemand hin? Aus welcher Entfernung? Ist es flach, ein Objekt oder ein Raum? Bewegt es sich? Kann man damit interagieren? Steht es zwischen Konkurrenz?

Genau das modelliert Langvas jetzt. Jedes Medium, auch ein heute unbekanntes, wird durch **neun Wahrnehmungseigenschaften** beschrieben:

| Eigenschaft | Werte |
| --- | --- |
| Aufmerksamkeit | Blick, Überfliegen, Lesen, Bedienen, Zuschauen, Eintauchen |
| Zeit | statisch, Abfolge (Seiten, Slides), zeitbasiert (Video), live |
| Raum | flach, Objekt (Verpackung), Umgebung (Messestand, Laden, Fahrzeug) |
| Entfernung | Hand, Bildschirm, Raum, Ferne |
| Ausgabe | Druck, Bildschirm, physisch, Projektion, gemischt |
| Fläche | fest oder anpassbar |
| Textmenge | minimal, kurz, lang |
| Ton | ja oder nein |
| Umfeld | eigene Fläche oder Konkurrenz um Aufmerksamkeit |

Aus diesen Eigenschaften leitet Langvas **universelle Gestaltungsprinzipien** ab. Beispiel: Bei „Blick“ und „Ferne“ gilt „eine Idee, ein Fokus, Kontrast vor Detail“. Bei „zeitbasiert“ gilt „Marke und Botschaft in den ersten Sekunden“. Bei „Umgebung“ gilt „Hierarchie in Zonen: Fernwirkung, Annäherung, Nahbereich“.

Die Eigenschaften kommen in dieser Reihenfolge zustande:

1. Der aufrufende Agent gibt sie an. Ein Sprachmodell weiß, wie ein Messestand wahrgenommen wird. Langvas muss das nicht selbst wissen.
2. Ein passendes **Medienmodul** liefert sie. Module sind optional und reine Daten.
3. Angaben aus dem Nutzungskontext (z. B. „aus 10 Metern sichtbar“).
4. Vorsichtige Standardwerte, als Annahme gekennzeichnet, mit Rückfrage.

### Medienmodule als Zusatzwissen, nicht als Voraussetzung

Ein Modul ist ein kleines Datenpaket mit Handwerkswissen für ein bekanntes Medium: typische Eigenschaften, Hinweise („E-Mail: Bilder können blockiert sein, die Botschaft muss im Text stehen“), Produktionsbedingungen und Prüffragen. Mehrere Module können gleichzeitig greifen („Instagram-Anzeige“ = Social + Advertising). Ein neues Medium braucht kein Modul. Ein Modul verbessert nur das Ergebnis. Neue Module sind eine Datei ohne Umbau.

Startumfang: Print, Editorial, Verpackung, Retail/POS, Website, Product UI, Social, E-Mail, Präsentation, Werbung, Fotografie/Bildgenerierung, Motion/Video, Illustration/3D, Raum (Messe, Installation, Beschilderung, Fahrzeug).

### Sechs Schichten pro Entscheidung

Jede Entscheidung im Ergebnis trägt ihre Schicht, so wie Du es beschrieben hast:

| Schicht | Beispiel | Woher |
| --- | --- | --- |
| universal | „Bei einem Blick: eine Idee“ | Eigenschaften des Mediums |
| brand | „Kupferlinie als Signatur“ | Marken-Modell, Brand Kit, Vorbilder |
| context | „Im Handel: Produkt aus drei Metern erkennbar“ | freigegebene Hinweise für Einsatzort oder Kampagne |
| medium | „E-Mail: Botschaft im Text, nicht nur im Bild“ | Medienmodul |
| production | „3 mm Beschnitt“, „RGB, 1080 × 1350“ | Briefing und Modul |
| freedom | „Komposition frei“ | Creative Mode und Belegdichte |

### Stärke, Häufigkeit und Bedeutung getrennt

Jede Markenentscheidung hat drei getrennte Angaben:

- **Stärke** (`fixed`, `strong`, `lean`, `option`, `avoid`): wie verbindlich sie für diesen Auftrag ist.
- **Häufigkeit** (immer … nie): wie oft sie in den Quellen vorkommt. Das ist das bisherige Gewicht.
- **Bedeutung** (`signature`, `core`, `supporting`): wie wichtig sie für die Wiedererkennung ist.

Die Bedeutung wird nie aus der Häufigkeit abgeleitet. Sie kommt aus ausdrücklichen Angaben im Marken-Modell, aus bestätigten Vorbildern, aus Prinzipien, die das Element nennen, aus von der Marke erklärten Sätzen und aus freigegebenem Feedback. Ein selten eingesetztes Element mit hoher Bedeutung bleibt so im Ergebnis sichtbar und wird im Umfeld „Konkurrenz“ sogar stärker gewichtet.

### Übertragbarkeit

Jede Markenentscheidung wird einer von drei Klassen zugeordnet:

- **portabel**: gilt überall. Haltung, Prinzipien, Ton, feste Werte, Signaturen.
- **übersetzen**: die Absicht gilt, die Umsetzung muss neu gedacht werden. Titelgröße im Verhältnis zur Fläche, Bildwelten, Komposition.
- **lokal**: nur dort belegt, wo sie beobachtet wurde. Zum Beispiel die Medien-Unterschiede „Print“ aus dem Marken-Modell.

Für ein unbekanntes Medium sucht Langvas das **verwandteste belegte Medium** über die Eigenschaften. Ein Messestand ist dem Plakat aus der Ferne näher als der Website. Lokale Belege aus dem verwandten Medium kommen dann als „übersetzen“ mit Hinweis.

### Creative Modes für die ganze Richtung

- **On Brand** (Standard): alle Markenschichten mit ihrer Stärke.
- **Explore**: feste Werte und Signaturen bleiben Anker. Eine bis zwei Dimensionen werden ausdrücklich geöffnet. Entweder wählt der Nutzer sie, oder Langvas wählt die Dimensionen mit der dünnsten Belegung, nie eine Signatur. Das Ergebnis ist als experimentell markiert.
- **Free**: ohne Marke, nur wenn ausdrücklich gewählt. Es werden weder Markenwissen noch Vorbilder noch Gedächtnis gelesen.

Feedback aus Explore wird mit `mode: "explore"` erfasst. Es bleibt wie alles andere ein offener Vorschlag, bis ein Mensch es freigibt. Die Freigabe zeigt den Modus an.

### Unvollständige Briefings

Langvas füllt Lücken mit begründeten Annahmen und stellt höchstens drei Fragen. Eine Frage ist nur dann **blockierend**, wenn ohne Antwort keine sinnvolle Richtung entsteht (zum Beispiel: Es ist gar nicht erkennbar, was entstehen soll). Andere Fragen sind „vor der Produktion klären“ (Stanzkontur, genaue Maße) oder „verbessert das Ergebnis“ (Zielgruppe). Jede Annahme nennt ihren Grund.

### Das Ergebnis

Ein JSON-Objekt mit stabiler Versionskennung (`langvas.creative-direction/v1`) und dieselbe Richtung als lesbarer Markdown-Text. Jedes Sprachmodell und jedes Tool kann das eine oder das andere lesen.

| Teil | Inhalt |
| --- | --- |
| `briefing` | das bereinigte Briefing, getrennt nach gegeben und angenommen |
| `medium` | Bezeichnung, Eigenschaften mit Herkunft, angewandte Module, verwandtestes belegtes Medium |
| `intent` | Ziel, Kernbotschaft, gewünschte Handlung, Zielgruppe, erster Eindruck |
| `concept` | Ausgangspunkte für die Idee und was die Idee tragen muss. Die Idee selbst entwickelt der Agent |
| `decisions` | Liste aller Entscheidungen mit Dimension, Aussage, Begründung, Schicht, Stärke, Häufigkeit, Bedeutung, Übertragbarkeit, Belegen und Spielraum |
| `freedom` | was fest ist, was flexibel ist, was ausdrücklich erkundet werden soll |
| `references` | Vorbilder mit dem, was man übernehmen darf, und dem, was nicht |
| `constraints` | technische Produktionsbedingungen |
| `evaluation` | Prüffragen mit Herkunft |
| `assumptions`, `questions` | siehe oben |
| `memory` | welche freigegebenen Hinweise gelten, welche bewusst nicht |
| `handoff` | Arbeitsanweisungen für den ausführenden Agenten |

Bewusst **nicht** im Ergebnis: eine fertige Idee, Pixelmaße für Layouts, Prompts für ein bestimmtes Bildmodell. Langvas liefert die Entscheidungsgrundlage. Bildmodelle bekommen einen modellneutralen Bildauftrag (`imagery`), den ein Adapter wie der bestehende für Nano Banana übersetzt.

### Neue MCP-Werkzeuge

- `review_briefing`: Briefing prüfen, Eigenschaften ableiten, Annahmen und Fragen zeigen. Liest keine Marke. Gut als erster Schritt.
- `get_creative_direction`: die universelle Richtung für jedes Medium und jeden Modus.
- `list_medium_modules`: welche Module es gibt und welche Eigenschaften Langvas versteht.
- Prompt `direct_creative`: führt einen Agenten durch Briefing prüfen, Richtung holen, zwei Ansätze entwickeln.
- `record_feedback` bekommt optional `scope.medium` und `mode`.

`get_art_direction`, `evaluate_design` und `prepare_visual` bleiben vorerst als A4-Sonderfall bestehen, weil die Bildaufträge und die Demo darauf aufbauen. Sie sind in der Beschreibung als Altbestand markiert.

## 3. Kritische Prüfung

**Skalierbarkeit.** Neue Medien kosten kein Code-Update, Module sind optional. Engpass ist die Stichwortsuche für Module: Sie erkennt „Instagram“, aber nicht jede Umschreibung. Deshalb dürfen Agenten Eigenschaften und Module direkt angeben. Die Stichwortsuche ist nur das Netz darunter.

**Gestalterische Qualität.** Das größte Risiko: Langvas liefert eine lange, korrekte Liste und trotzdem keine gute Idee. Eine Liste ist kein Creative Director. Gegenmaßnahmen: Die Entscheidungen sind nach Wirkung sortiert und auf das Nötige begrenzt (Dimensionen ohne Bezug zum Medium entfallen, z. B. Ton bei einem Plakat). `concept` nennt die Spannung zwischen Marke und Briefing, aus der eine Idee entstehen kann. Ob das in der Praxis bessere Ergebnisse bringt, zeigt erst ein Blindvergleich mit echten Modellen (siehe unten). Ohne diesen Test ist der Gewinn eine begründete Vermutung.

**Flexibilität.** Die neun Eigenschaften sind ein Modell und damit eine Vereinfachung. Ein Duft- oder Klangbranding passt nur teilweise. Für solche Fälle liefert Langvas die markenbezogenen, portablen Schichten (Haltung, Prinzipien, Ton) zuverlässig und sagt offen, dass visuelle Hinweise nur bedingt gelten.

**Komplexität.** Drei getrennte Angaben (Stärke, Häufigkeit, Bedeutung) plus Schicht und Übertragbarkeit sind viel. Ich halte sie trotzdem für nötig. Ohne die Trennung ist der Wunsch „selten, aber wichtig“ nicht abbildbar. Für Menschen gibt es den Markdown-Text, der nur das Wesentliche zeigt.

**Deterministisch statt Sprachmodell im Server.** Langvas selbst ruft kein Sprachmodell auf. Das hält es modellunabhängig, billig, prüfbar und testbar. Der Preis: Langvas versteht Briefings nur über Stichworte. Die Deutung übernimmt der Agent, der Langvas nutzt. Das passt zu „Headless first“. Später kann ein optionaler Deutungsschritt dazukommen, ohne die Schnittstelle zu ändern.

**Wo ich Deinen Vorschlag anders umsetze**

- „Creative Concept“ liefert Langvas nicht als fertige Idee, sondern als Ausgangspunkte. Eine erfundene Idee ohne Beleg würde der Grundidee „nachvollziehbare Entscheidungen“ widersprechen, und das ausführende Modell kann das besser.
- „Medium-specific Considerations“ sind keine eigene Rubrik, sondern Entscheidungen mit der Schicht „medium“. So bleibt eine einzige Liste, die man nach Dimension oder Schicht filtern kann.
- „Spatial Depth“, „Product Presentation“, „Motion“ und „Sound“ erscheinen nur, wenn die Eigenschaften des Mediums sie brauchen.
- Die Medienkennungen im Marken-Modell (`print`, `email` …) bleiben vorerst eine feste Liste, weil der parallele Strang sie nutzt. Ich empfehle, sie später zu öffnen (siehe Schnittstellen-Dokument).

**Was noch fehlt (bewusst nicht in diesem Schritt)**

- Der Bildauftrag `prepare_visual` ist noch auf A4 zugeschnitten. Nächster Schritt: Seitenverhältnis und Ebenen aus dem universellen Briefing übernehmen.
- `evaluate_design` prüft nur A4-Metadaten. Eine allgemeine Prüfung braucht ein Sichturteil (Modell) und gehört in den Kalibrierungsstrang.
- Der eigentliche Qualitätsbeweis: pro Marke zehn Briefings in fünf Medien, mit und ohne Langvas, blind bewertet.
