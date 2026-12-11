# Langvas · Open Canvas (MVP)

Prompt-first Design-Editor. v1-Schnitt: ein Sommerfest-Briefing → A4-Poster (Druck-PDF mit 3 mm Beschnitt) + Instagram Story, Brand Kit „Nordlicht“.

**Stand:** Editor + Druck-Export, Design System „Nordlicht“ mit Assets und Skills, Generierungs-Pipeline als fortsetzbarer Job (läuft ohne FAL-Key mit Test-Provider), Testset mit 10 Weihnachtsmarkt-Briefings.

## Zwei Komponenten, ein Flow

Open Canvas besteht aus zwei getrennt verkaufbaren Komponenten, die über einen offenen Vertrag (Design-JSON + Brand-Kit-Schema + Änderungsprotokoll) zusammenarbeiten:

| | **Design Space** (`src/design-space`) | **Design System** (`src/design-system`) |
| --- | --- | --- |
| Was | Einfacher Gestaltungsraum: Editor, Render-Engine, Druck-Export | Marke als Maschine: Tokens, Assets mit Freigabe, Regeln, Skills, Judge-Rubrik |
| Für wen | Alle ohne Design-Erfahrung | Marketing/Brand-Team, das die Marke pflegt |
| Ohne die andere | Läuft mit neutralem Kit („Ohne Design System“) | Prüft Designs aus jeder Quelle (Linter, Fakten-Check, Freigaben), später per MCP |

`src/contract` ist der gemeinsame Vertrag, `src/pipeline` verbindet beide: Briefing → Router → Planner (liest das Design System) → Skills setzen das Layout → Prüfung mit Auto-Fix → Judge → Editor.

## Starten

```bash
npm install
npm run dev        # http://localhost:3000/new (Briefing) · /editor (Referenz-Design)
npm test           # Unit-Tests (Verlauf, Inhaltsschutz, Linter)
```

Für den PDF-Export lokal wird Chrome genutzt (macOS-Standardpfad wird automatisch gefunden, sonst `CHROME_PATH` in `.env.local`). Auf Vercel übernimmt `@sparticuz/chromium`.

## Generierung

`POST /api/jobs/step` führt pro Aufruf genau einen Schritt aus (`route → plan → visual → compose → check → judge`) und gibt den Job zurück. Der Browser hält den Job (localStorage), daher ist jeder Job nach Abbruch oder Reload fortsetzbar, ohne Datenbank.

- Ohne `FAL_KEY`: deterministischer Test-Provider (`src/pipeline/mock.ts`)
- Mit `FAL_KEY`: LLMs über FALs OpenRouter-Router (`LANGVAS_ROUTER_MODEL`, `LANGVAS_PLANNER_MODEL`, `LANGVAS_JUDGE_MODEL`), Bilder über `google/nano-banana-3`
- Fakten (Datum, Ort, Frist, Kontakt) setzt die Pipeline selbst aus dem Router, nie der Planner; sie sind geschützt und werden am Ende gegen das Briefing geprüft.

Testset: `src/data/testset/weihnachtsmarkt.json`, Rubrik: `src/design-system/judge/rubric.ts`, Tests: `tests/pipeline.test.ts`.

## Architektur

| Teil | Datei | Aufgabe |
| --- | --- | --- |
| Design-JSON | `src/contract/design.ts` | Seiten, Ebenen, geteilte Inhalte (`content`), „Nur hier“-Overrides, Pins |
| Brand Kit / Design System | `src/contract/brand-kit.ts`, `src/design-system/kits/` | Farben, Kombinationen, Schriften, Assets (Logos, Fotos, Maskottchen mit Posen/Emotionen (Schema, im Nordlicht-Kit nicht genutzt), Produkte mit Varianten), alle mit Freigabestatus; Beispiele + „warum typisch“, Regeln mit Scope und Schwere |
| Skills | `src/design-system/skills/` | Gestaltungswissen pro Format (Poster A4, Story): Slots + Layout |
| Referenz-Design | `src/data/designs/weihnachtsmarkt.ts` | Briefing 01 über die Skills gebaut |
| Änderungsprotokoll & Verlauf | `src/contract/changes.ts` | Jede Änderung als Vorher/Nachher pro Feld → jeder Schritt einzeln rückgängig, spätere Edits bleiben. Inhaltsschutz per Diff. |
| Render-Engine | `src/design-space/renderer/PageRenderer.tsx` | **Eine** DOM-Engine für Editor und Export (Layout in Seiteneinheiten, nur `scale()`) |
| Linter | `src/design-system/lint/` | Textüberlauf, Safe Zone, Kontrast, Mindestschrift, Beschnitt, nur freigegebene Assets, Fakten-Check. Fixes ändern nie Text. |
| Editor | `src/design-space/editor/` | Screen E2: Assistent, Canvas, Ebenen, Verlauf |
| Export | `src/app/api/export/route.ts` + `src/app/render` | Headless Chrome rendert `/render` mit dem Design-JSON → PDF (A4 + 3 mm) / PNG |

### Regeln, die der Code garantiert

- **Auto-Fix ändert nie Text** (`applyTextSafe` wirft, sobald ein Inhaltsfeld abweicht).
- **Geschützte Texte** ändert weder KI noch Auto-Fix (`applyRespectingProtection`); im Editor erst nach Entsperren editierbar.
- **Geteilter Inhalt**: Text-Ebenen verweisen auf `content`, Poster und Story ändern sich gemeinsam; „Nur hier“ entkoppelt.
- **Bewusst platziert** (Pin): Verschieben/Skalieren setzt `pinned`, Auto-Fix verschiebt solche Ebenen nicht.

## Nächste Schritte

1. FAL-Key eintragen und das Testset mit echten Modellen laufen lassen (Judge vs. Jonny vergleichen)
2. KI-Edits pro Ebene (diff-basiert, einzeln rückgängig)
3. Produktbilder (Thermobecher) erzeugen und freigeben
4. Design System als MCP-Server (get_tokens, get_assets, check_design, get_skill)
5. Persistenz (DB) statt localStorage

Schriften: Inter / Inter Display v4 (SIL OFL, `public/fonts/Inter-LICENSE.txt`).

### Ebenen und Art Direction testen

- Unter `/probe/layers` lässt sich ein vorbereitetes Testmotiv ohne Schlüssel bedienen. Für eigene Bilder lokal `FAL_KEY` und `LANGVAS_LAYER_LAB=1` setzen und Next neu starten. Nur in einer geschützten Umgebung aktivieren, der Endpunkt löst kostenpflichtige Aufträge aus. Das Bild (max. 4 MB) wird wie eine Referenz auf bis zu 1600 px normalisiert und als JPEG an FAL geschickt. Links und Bearbeitungsstand sind temporär. Bei Verbindungsabbruch nach Erhalt des Auftrags im selben Tab weiter abfragen.
- Separater Blindtest der Art Direction mit Nordlicht und einem gemeinsamen Briefing. In einer Shell mit gesetztem `FAL_KEY` explizit `LANGVAS_LIVE_COMPARE=1 npm test -- tests/art-comparison.test.ts` ausführen. Optional `LANGVAS_BRIEFING` setzen. Der Test bezahlt einen gemeinsamen Routing-Schritt sowie bis zu drei Planungen und drei Bildgenerierungen. LLM-Wiederholungen können zusätzliche Kosten verursachen.
- Unter `out/blind-…` zuerst A/B/C nach Markentreue, Hierarchie und Umsetzbarkeit bewerten. Erst danach `aufloesung.json` öffnen. Kosten und Zeiten je Variante schließen das gemeinsame Routing aus. Fehlende Kosten bleiben null. Bei nicht verfügbaren Modellen steht der Fehler im Bericht. Die Stichprobe enthält auch die Zufallsstreuung des Bildmodells.

### Ohne Modellkosten vergleichen

In der Werkstatt unter `/probe/layers` drei bis sechs deckungsgleiche PNG-Dateien gemeinsam wählen. Die Dateinamen bestimmen die Reihenfolge von hinten nach vorne. Das erste Bild ist der Hintergrund. Der Ausgangsstapel ist die Kombination der PNGs, kein unabhängiges Referenzbild. Rollen im Seitenpanel festlegen und pro Motiv einmal „Als Beispiel aufnehmen“ wählen. Positionen und Rollen werden je Aufnahme berücksichtigt, Beispiele bleiben beim Wechsel des Stapels im Tab erhalten.

Die Messung verwendet ein Alpha-Raster mit maximal 256 px Kantenlänge. Die Objektfläche ist die Summe der Deckkraft, die Überlappung das Produkt beider Deckkräfte, jeweils relativ zur Seite. Die Statistik zählt nur Motive mit Produkt und Schrift. Sie ist eine Beobachtung zur Prüfung und ändert kein Brand Kit. Der Ebenenexport enthält ImageLayer-Objekte und Messwerte, kein vollständiges Editor-Dokument. FAL-Links können ablaufen.

Unter `/probe/compare` die vier Ergebnisdateien eines erfolgreichen Blindtests gemeinsam öffnen. Das passiert lokal. Die Demo zeigt synthetische Motive ohne Aussage zur Modellqualität. Der kostenpflichtige Lauf bleibt ein separater CLI-Test.
