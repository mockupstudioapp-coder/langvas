# Von einer Auswahl zur nächsten Creative Direction

Eine Bewertung beschreibt eine Runde. Ein Vorschlag formuliert eine mögliche Konsequenz für die Gestaltung. Erst mit separater Freigabe wird sie bei passenden Aufträgen als Tendenz und Prüffrage sichtbar. Alle Schritte funktionieren über MCP ohne Canvas und ohne Bildanbieter.

## Bewertung festhalten

Bei einem ausdrücklichen Auftrag zum Speichern nimmt `record_variant_review` zwei bis zwölf Varianten entgegen. Ein Beispiel für eine direkte Rückmeldung bietet die folgende Eingabe.

```json
{
  "brandId": "kiosk",
  "designId": "sommer-plakat",
  "version": "2",
  "scope": {"level":"campaign","campaign":"Sommer","application":"Retail","medium":"Plakat"},
  "evidence": {
    "source": "direct",
    "variants": [
      {"id":"D","verdict":"favorite"},
      {"id":"E","verdict":"favorite"},
      {"id":"F","verdict":"mixed","note":"Farben passen, Wirkung noch unklar."}
    ],
    "reason": "Die beiden Favoriten wirken trotz unterschiedlicher Muster einheitlich."
  }
}
```

- `favorite`, `mixed` und `rejected` nur bei entsprechender Rückmeldung vergeben. Ohne Urteil bleibt `unrated` erhalten. Ein expliziter Gleichstand nutzt `tie: true` ohne Sieger.
- Optionale `scores` pro Variante enthalten nur tatsächlich vergebene Werte von 1 bis 5. Die Felder heißen `brandFit`, `designQuality`, `originality`, `mediumFit`, `colorConsistency`, `patternUsage` und `composition`. Die Wahl bleibt von den Punkten unabhängig.
- Der MCP liefert eine stabile `review.id` sowie bei fehlenden Angaben Rückfragen. Gleiche Daten in anderer Variantenreihenfolge zählen als Wiederholung. Eine spätere Ergänzung mit geändertem Inhalt erzeugt einen neuen Beleg. Für die Ableitung die begründete Fassung wählen.
- `get_variant_reviews` liest die Belege per `brandId` und optionaler `reviewId` oder `offset`. Das Journal zählt auch Bewertungen für die Revision. Die Liste der freigabefähigen Vorschläge bleibt davon getrennt.

## Eine Konsequenz zur Freigabe vorlegen

Der ausführende Agent trennt Aussage und Interpretation. Für jedes Merkmal formuliert er einen möglichen Hinweis mit Prüffrage. Die folgende Eingabe an `propose_variant_learning` ersetzt die Beispiel-ID durch die tatsächliche `review.id`.

```json
{
  "brandId":"kiosk",
  "reviewId":"0123456789abcdef01234567",
  "aspect":"composition",
  "proposal":"Großflächige Muster im Hintergrund oder Konturen am Motiv als Alternativen einsetzen.",
  "why":"Beide Varianten halten den Fokus auf dem Produkt.",
  "check":"Bleibt die Produktsilhouette bei verkleinerter Ansicht erkennbar?"
}
```

1. Standardmäßig gibt es eine Vorschau. Die Bewertung muss einen Kommentar oder eine Begründung enthalten. Der MCP prüft deren Vorhandensein. Die inhaltliche Ableitung beurteilt ein Mensch.
2. Nur auf Wunsch denselben Aufruf mit `save: true` wiederholen. Marke, Entwurf, Version, Modus und Reichweite stammen aus dem Beleg. Die Antwort enthält die **Vorschlags-ID** in `entry.id`.
3. Vor der Entscheidung den Vorschlag über `get_brand_memory` und den Originalbeleg über `get_variant_reviews` nachlesen. Nur die Vorschlags-ID kann im getrennten Review mit `confirm_learning` freigegeben, abgelehnt oder nach Freigabe widerrufen werden.
4. `get_creative_direction` liefert die freigegebene Tendenz unter `decisions` und die Prüffrage unter `evaluation`. Die Angabe `from` verweist auf die Entscheidung. Produkt, Kampagne, Einsatzort und Medium müssen zum gespeicherten Geltungsbereich passen. Free liest keine Markendaten.

Die Originalkommentare und Einzelwertungen bleiben im Journal. Die Felder `proposal`, `why` und `check` sind für die spätere Verwendung durch andere Modelle bestimmt. Private Angaben dort weglassen.

## Bewertungen aus einem Blindvergleich

```sh
npm run --silent bench -- feedback --out .benchmarks/lauf --runde runde-1
```

Der Befehl erzeugt ausschließlich eine JSON-Vorschau. Die Einträge in `drafts` sind mögliche Eingaben für `record_variant_review`. Erst die Auswahl und Freigabe zur Speicherung durch den Nutzer erlaubt eine Übernahme. Der Benchmark selbst ruft kein schreibendes Werkzeug auf.

- Der Export arbeitet mit den Lauf-IDs der bewerteten Runde. Er lässt den Zuordnungsschlüssel und das Namensfeld weg. Freitext vorher auf personenbezogene Angaben prüfen.
- Pro Person und Paar gilt die letzte menschliche Bewertung in Dateireihenfolge. Ausgeschlossene bzw. unlesbare Daten werden unter `skipped` gezählt. Als simuliert markierte Bewertungen, Testbilder, reine Medienvergleiche und unaufgelöste Produktsprachen entfallen.
- Der Geltungsbereich stammt aus `direction.reviewContext`. Frühere Protokolle ohne diese Angabe entfallen ebenfalls. Ohne benannte Kampagne bleibt die Reichweite auf `bench/<Briefing-ID>` begrenzt.
- Vor der ersten Speicherung alle Leser desselben Journals aktualisieren. Ältere Server kennen den zusätzlichen Ereignistyp `review` nicht.
