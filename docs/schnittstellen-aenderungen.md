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
