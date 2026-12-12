# Eine ungeordnete Figma-Datei als Markenquelle prüfen

[Von Messdaten zur Creative Direction](studies.md) zeigt, wie ein Agent Typografie, Farbpaare und Produktanordnung für ein neues Briefing zusammenführt.

Wenn dein Agent Langvas und Figma lesen kann, gib ihm den Link zur Design-Datei. Nutze in Clients mit MCP-Prompts `onboard_figma` mit dem Argument `url`. Alternativ kannst du dem Agenten diesen Auftrag geben.

> Lies die Figma-Datei inklusive Seitentrennern. Ordne die Quellen mit inspect_figma_sources ein. Vergleiche Titel, Preise und Handlungsaufforderungen je Format mit analyze_visual_grammar. Zeig mir Belege, Widersprüche und offene Entscheidungen mit Links. Ändere nichts in Figma.

Der Agent holt die Daten aus Figma, liest Anmerkungen und bestimmt die Rolle der Texte. Langvas prüft die übergebenen Werte und stellt Quellen und Messungen gegenüber. Der Prompt allein kann keine Datei auslesen. Für den Test reichen ein lokaler [Langvas-MCP](headless.md) und ein Figma-Zugang im selben Client. Bildgenerierung und Canvas sind optional.

## Ablauf

1. Übergebe an `inspect_figma_sources` die Seiten in Originalreihenfolge. Behalte leere Trenner wie `--- Research ---` bei. Übergebe bei den ausgewählten sichtbaren Frames die umgebenden Sections. Namen liefern Hinweise. Prüfe widersprüchliche, neutrale und übersetzte Bezeichnungen am tatsächlichen Inhalt.
2. Vergleiche einen Leitfaden mit mehreren Anwendungen und einem Gegenbeispiel. Trenne Kontexte wie Desktop, Mobilgerät, Regal und saisonale Sonderaktionen. Prüfe, ob eine oft gemessene Schrift explizit als Ersatz genannt wird. Vektorisierte Titel und gemischte Stile erfordern eine gesonderte Prüfung.
3. Übergebe an `analyze_visual_grammar` erneut die **rohen** Seiten- und Frame-Daten samt Trennseiten. Ergänze Messwerte und konkrete Aussagen aus dem Leitfaden. Die Zuordnung von Ebenen zu Frames und der Wortlaut der Belege müssen aus Figma stammen. Langvas validiert IDs innerhalb der Eingabe. Es verifiziert die Aussagen nicht eigenständig bei Figma.
4. Berichte den Stichprobenumfang, getrennte Profile und die wichtigsten Konflikte mit Links. Die Analyse speichert keine Entscheidungen. Verwende den [Feedbackprozess](headless.md) erst nach Rückmeldung.

## Minimales Beispiel für analyze_visual_grammar

```json
{
  "pages": [
    {"id":"1:1","name":"Brandguide","frames":[{"id":"1:2","name":"Typografie"}]},
    {"id":"2:1","name":"Shop live","frames":[{"id":"2:2","name":"Home"},{"id":"2:3","name":"Produkt"}]}
  ],
  "observations": [
    {"frameId":"2:2","layerId":"2:4","context":"Desktop","role":"Titel","frameWidth":1200,"boxWidth":720,"fontSize":72,"family":"Demo","style":"Bold","leadingPct":100},
    {"frameId":"2:3","layerId":"2:5","context":"Desktop","role":"Titel","frameWidth":1440,"boxWidth":792,"fontSize":80,"family":"Demo","style":"Bold","leadingPct":100}
  ],
  "declarations": [
    {"frameId":"1:2","layerId":"1:3","role":"Titel","family":"Demo","style":"Bold","kind":"intended","evidence":"Unsere Titel verwenden Demo Bold."}
  ],
  "candidate":{"context":"Desktop","role":"Titel","frameWidth":1200,"boxWidth":600,"fontSize":80,"family":"Demo","style":"Bold"}
}
```

Die beobachteten Textboxen belegen 55 bis 60 Prozent der Frame-Breite. Der Testentwurf liegt mit 50 Prozent darunter. Das ist eine Abweichung, kein Qualitätsurteil. Der Kandidat beeinflusst die Messung nicht. Bei fehlenden Werten entfällt der jeweilige Vergleich.

## Aussagekraft und Grenzen

- Seiten- und Abschnittsnamen werden anhand deutscher und englischer Begriffe vorsortiert. Archive, Entwürfe, Fremdreferenzen und Statuskonflikte werden ausgeschlossen. Leitfäden liefern Aussagen. Unklare, aktuelle und kontextspezifische Anwendungen bleiben in getrennten Profilen. Auch aktuelle Kandidaten brauchen vor jeder Übernahme eine Freigabe.
- [Dateizeit](https://developers.figma.com/docs/rest-api/file-endpoints/) und [Versionszeit](https://developers.figma.com/docs/rest-api/version-history-types/) sagen nichts über die Freigabe eines Frames aus. Die Analyse lädt keinen Versionsverlauf.
- Nur Messwerte derselben Rolle im gleichen Kontext und Quellenstatus werden gemeinsam ausgewertet. Textbox- und Schriftgrößen beziehen sich auf die Frame-Breite, Laufweite und Zeilenhöhe auf die Schriftgröße. Textfarbe ist optional. Aus Textboxen lässt sich die tatsächliche Farbfläche nicht ablesen.
- Eine gemeinsame `originId`, dieselbe Master-Ebene in Instanz-IDs oder identische übergebene SHA-256-Werte in `fingerprint` verbinden Varianten. Mehrere Messungen aus demselben Frame zählen im Profil als eine Quelle. Teilvergleiche können unterschiedliche Entwürfe zusammenfassen. Undokumentierte Kopien können unentdeckt bleiben. Mindestens zwei getrennte Quellen mit je intern konsistentem Messwert sind für die Einordnung eines Kandidaten nötig.
- Pro Aufruf gelten bis zu 500 Seiten, 1.000 Frames je Seite, 400 Messungen und 60 Leitfadenaussagen. Bei großen Dateien zuerst Seiten sichten und danach je Kontext gezielt messen. Beim Aufteilen die übergeordneten Trenner mitliefern und Zähler über Teilmengen hinweg nicht ungeprüft addieren.

## Optionales lokales Verzeichnis

Nur der lokale stdio-Prozess bietet mit der Umgebungsvariable `LANGVAS_FIGMA_TOKEN` zusätzlich `read_figma_index` an. Verwende dazu einen persönlichen Figma-Token mit minimalem Lesezugriff (`file_content:read`) in einem vertrauenswürdigen lokalen Client. Jeder Client dieses Prozesses kann Dateien im Berechtigungsumfang des Tokens abfragen. Keine Zugangsdaten in den Prompt oder ins Repo schreiben.

Der Adapter liest die Dateimetadaten und sichtbaren Container bis Tiefe 3. Tiefer verschachtelte Sections können fehlen. Für Ebenen und inhaltliche Belege bleibt ein verbundener Figma-Client erforderlich. Der HTTP-Server stellt den persönlichen Adapter nicht bereit.

## Farbrollen und Bildaufbau

Rufe `analyze_composition` mit demselben rohen Quellenverzeichnis auf. Der Agent liest in Figma die tatsächlichen Füllungen und Konturen, prüft die Bedeutung der Objekte und ordnet sie von hinten nach vorn. Ein Komponentenname ist kein Farbbeleg. Für einen Ausschnitt wie den Kopf einer E-Mail müssen alle Koordinaten und Abmessungen relativ zu genau diesem Bereich angegeben werden.

```json
{
  "pages": [{"id":"p","name":"Campaign","frames":[{"id":"f","name":"Mail"}]}],
  "layouts": [{
    "frameId":"f","context":"Sommeraktion Mail","width":600,"height":480,"groundId":"bg",
    "layers":[
      {"layerId":"bg","role":"Grundfläche","x":0,"y":0,"width":600,"height":480,"fill":"#F9F4ED"},
      {"layerId":"a","role":"Dose","variant":"Birne","x":90,"y":30,"width":160,"height":320},
      {"layerId":"b","role":"Dose","variant":"Birne","x":170,"y":30,"width":160,"height":320},
      {"layerId":"btn","role":"Button","originId":"primary","x":210,"y":390,"width":180,"height":50,"fill":"#223322","on":"bg"},
      {"layerId":"txt","role":"Label","x":230,"y":400,"width":140,"height":30,"fill":"#FFFFFF","on":"btn"}
    ]
  }]
}
```

Die beiden Produktboxen überschneiden sich auf 50 % der hinteren Box. Weiß wird als Beschriftung auf Dunkelgrün erfasst, obwohl seine Box nur rund 1,46 % der Fläche einnimmt. Das sind zwei Anhaltspunkte für den nächsten Entwurf. Das Team entscheidet, ob sie beabsichtigt sind.

- `profiles` trennt Rollen, Kontexte und Quellenstatus. Die Paarungen führen zurück zu den Ebenen. `colors` listet Füll- und Konturrollen getrennt auf. Verwandte Hexwerte bleiben unterscheidbar. Verläufe, Transparenz, Fotos und fehlende Messungen liefern keine einzelne Vollfarbe.
- `on` belegt eine direkte Unterlage im selben Ausschnitt. Die umschließende Box muss dahinter liegen. Die Unterlagenkette und die optionale erste Ebene `groundId` zählen bei Überlappungen nicht mit.
- `layouts` enthält auf die Ausschnittgrenze beschnittene, achsenparallele Rechtecke. `rotation` ist der gemessene absolute Winkel in Grad. Masken, Aussparungen, abgerundete Ecken und Transparenz können die sichtbaren Flächen verändern. Boxanteile dürfen nicht als Pixelanteile addiert werden.
- `relations` vergleicht Paare derselben Rolle mit bekannten Varianten je Layout. Nur sich schneidende Paare bestimmen den Prozentbereich, alle vergleichbaren Paare den Nenner. Bei dichten Motiven bleiben die ersten 80 Überlappungen im Detail sichtbar. `truncated` weist auf gekürzte Listen hin. Die Zähler umfassen alle Paare. Viele Paare in einem Layout sind weiterhin eine Gestaltungsquelle.
- Verweise mit `originId` auf gemeinsame Komponenten und mit `fingerprint` auf mögliche Kopien. Die Quellenzahl bezieht sich auf ein Rollenprofil. Provisorische Leitfadenaussagen separat als `notes` mit `frameId`, `layerId`, `kind: "provisional"` und `evidence` führen. Der Agent stellt sie den Beobachtungen gegenüber.
- Pro Anfrage maximal 60 Layouts mit je 80 Elementen. Für HTTP zusätzlich das Limit von 256 KiB beachten. Bei Bedarf je Kontext aufteilen.

## Später prüfen

Bildsprache und Maskottchen bleiben eigene Themen. Für Fotografie zunächst Motiv und Inszenierung trennen, dann Licht, Perspektive, Schärfeverlauf, Textur und Farblook mit Referenzen belegen. Ein Test mit neuem Motiv soll zeigen, ob die Bildsprache im generierten Ergebnis wiedererkennbar bleibt. Technische Kameradaten nur mit einer belastbaren Quelle übernehmen.
