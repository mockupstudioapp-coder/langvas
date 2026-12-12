# Änderungen an gemeinsam genutzten Schnittstellen

Branch `feat/universal-direction`. Für den parallelen Strang (Onboarding, Extraktion, Clustering, Markenarchitektur). Alle Änderungen sind additiv und optional. Bestehende Daten bleiben gültig, bestehende IDs im Markengedächtnis ändern sich nicht. Alle 280 bisherigen Tests laufen unverändert.

## Geändert

| Datei | Änderung | Wirkung auf euren Strang |
| --- | --- | --- |
| `src/contract/brand-essence.ts` | Neues `SignificanceSchema` (`signature`, `core`, `supporting`). Optionales Feld `significance` bei `PrincipleSchema`, `ColorUseSchema`, `ImageWorldSchema`, `ElementSchema`. | Die Extraktion darf es setzen, muss aber nicht. Ohne Wert leitet die Creative Direction die Bedeutung aus Belegen ab. Wichtig: Bitte nie aus Häufigkeit oder Flächenanteil ableiten. Gute Quellen: Guideline nennt etwas „Markenzeichen“, Mensch bestätigt im Training. |
| `src/headless/creative.ts` | `Catalog` hat eine optionale Methode `essence(brandId)`, die das vollständige Marken-Modell liefert. | Kataloge ohne diese Methode funktionieren weiter (nur Brand-Kit-Daten). |
| `src/headless/brands.ts` | `publishedCatalog` implementiert `essence` über `run.essence` des veröffentlichten Laufs. | Keine |
| `src/mcp/local.ts` | Lokale Marken-Modelle unter `kits/` bleiben zusätzlich als Essenz verfügbar. | Keine |
| `src/headless/memory.ts` | `scope.medium` (optional, freie Bezeichnung) auf allen drei Ebenen. `feedback.mode` (optional, `on-brand` oder `explore`). `relevant()` lässt Hinweise mit einem anderen Medium als Print im A4-Pfad weg. `Entry` ist exportiert. | Vorschlags-IDs bleiben gleich, weil die Felder ohne Standardwert sind. |
| `src/mcp/server.ts` | Neue Werkzeuge `review_briefing`, `get_creative_direction`, `list_medium_modules`, Prompt `direct_creative`. Beschreibungen von `get_art_direction` und `direct_poster` als A4-Sonderfall markiert. Server-Instructions um den neuen Ablauf ergänzt. | Konflikt möglich, wenn ihr in derselben Datei Werkzeuge ergänzt. Die neuen Einträge stehen als Block vor `resolve_brand_identity`. |

## Empfohlen, aber nicht umgesetzt

1. **Medienkennungen öffnen.** `MediumSchema.id` im Marken-Modell und `mediumSchema` bei Vorbildern sind feste Listen mit sechs Werten. Für neue Medien (Messe, Verpackung als eigene Klasse, Video) wäre eine freie Bezeichnung plus optionale Eigenschaften besser, z. B. `{ label: "Messestand", traits: { space: "environment" } }`. Das betrifft `selectDirection`, `essenceToKit` und die Extraktion, deshalb nicht in diesem Branch.
2. **Bedeutung in der Extraktion erfassen.** Bei der Frage „Was ist typisch?“ im Training getrennt fragen: „Wie oft?“ und „Würde die Marke ohne das noch erkannt?“.
3. **Kontext statt Medium bei Farben.** `ColorUseSchema.context` ist Freitext („nur Shop“). Die Creative Direction prüft ihn per Stichwort gegen Briefing und Einsatzort. Ein strukturierter Kontext (Einsatzort, Kampagne, Medium) wäre zuverlässiger.
4. **`BrandRuleSchema.scope.format`** kennt nur `poster-a4` und `story-9x16`. Für neue Medien öffnen oder durch Eigenschaften ersetzen.

# Branch `feat/brand-understanding`

Onboarding und Markenverständnis, auf `feat/headless-creative-projects`. Für den Strang Creative Research, Exploration, Judgment, Bild und Figma-Ausgabe. Alles additiv. Bestehende Werkzeuge, Daten und IDs ändern sich nicht. Details: [brand-understanding.md](brand-understanding.md), [brand-understanding-api.md](brand-understanding-api.md).

## Geändert

| Datei | Änderung | Wirkung auf euren Strang |
| --- | --- | --- |
| `src/headless/creative.ts` | `CreativeDirection` hat einen optionalen fünften Konstruktor-Parameter `understanding`. | Bestehende Aufrufe ohne ihn funktionieren weiter. Ohne ihn werden die neuen Werkzeuge nicht registriert. |
| `src/mcp/local.ts` | Lokaler Kern legt `Understanding` unter `LANGVAS_HOME/understanding/` an und legt veröffentlichte Profile über `understandingCatalog` in den Katalog. | Kits unter `kits/` gewinnen bei gleicher ID. |
| `src/app/api/mcp/route.ts` | HTTP nutzt dasselbe über SQL (Tabelle `langvas_brand_understanding`, wird bei Bedarf angelegt). Dateien und URLs liest nur der lokale Zugang, über HTTP gehen nur gemessene `parts`. | Neue Tabelle in Neon. |
| `src/mcp/server.ts` | Fünf Werkzeuge (`ingest_brand_sources`, `record_brand_knowledge`, `get_brand_understanding`, `get_brand_context`, `find_brand_references`) und Prompt `get_familiar`, registriert vor `review_briefing`. Ein Satz am Anfang der Server-Instructions. | Konflikt möglich, wenn ihr dieselbe Zeile oder Stelle ändert. |
| `package.json` | Skript `brand:onboard`. | Keine |

## Was der andere Strang nutzen kann

- **Kontext für eine Aufgabe:** `get_brand_context` liefert Verbindliches, Signaturen, Tendenzen, Kontextabhängiges, Gewohnheiten, Spielraum, Philosophie (gesagt gegen Hypothese), Unsicheres, Vererbung, frühere Stände und Referenzen. Jeder Eintrag sagt, woher er kommt und wie sicher er ist. Das ist die Schnittstelle für Identität, verbindliche Assets, Prinzipien, Philosophie, Referenzen, Kontextwissen, Spielraum, Unsicherheiten und historische Entscheidungen.
- **Referenzen nach Funktion:** `find_brand_references` mit Ausschnitt (`region`) und optionalen Ebenen (`layers`). Eure Zerlegung kann Ebenen als `reference` mit `layers` zurückschreiben.
- **Bestehende Pfade:** Bereiche mit `profile: true` erscheinen als Marke in `list_brands`, `get_creative_direction`, `prepare_concept`.

## Empfohlen, aber nicht umgesetzt

1. **Routing vereinheitlichen.** `get_creative_direction` ordnet Briefings über `LANGVAS_BRAND_MAP` zu, `get_brand_context` über die Bereiche aus dem Onboarding. Mittelfristig sollte `Identities` aus den Bereichen gebaut werden (`scopeIdentities` existiert schon).
2. **Freigaben binden.** Bestätigungen in `record_brand_knowledge` über HTTP nur mit Review-Zugang annehmen, wie bei `confirm_learning`.
3. **Altstände in Figma messen.** `readParts` misst Frames mit Status alt, Entwurf oder fremd nicht. Für die Erkennung von Generationen wäre eine Messung ohne Übernahme in die Marke hilfreich.
4. **Bewertungen nach Aspekt.** Projekt-Feedback bleibt im Markengedächtnis (`propose_learning`). Wenn eine Bewertung Markenwissen ändern soll, als getrennte `insight` pro Aspekt mit `basis: "stated"` und `by: "person"` festhalten, nie als Gesamturteil.
