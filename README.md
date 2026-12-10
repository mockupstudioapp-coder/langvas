# Langvas · Open Canvas (MVP)

Prompt-first Design-Editor. v1-Schnitt: ein Sommerfest-Briefing → A4-Poster (Druck-PDF mit 3 mm Beschnitt) + Instagram Story, Brand Kit „Nordlicht“.

**Stand: Schritt 1** – handgebautes Design-JSON + Editor, noch ohne KI-Generierung.

## Starten

```bash
npm install
npm run dev        # http://localhost:3000/editor
npm test           # Unit-Tests (Verlauf, Inhaltsschutz, Linter)
```

Für den PDF-Export lokal wird Chrome genutzt (macOS-Standardpfad wird automatisch gefunden, sonst `CHROME_PATH` in `.env.local`). Auf Vercel übernimmt `@sparticuz/chromium`.

## Architektur

| Teil | Datei | Aufgabe |
| --- | --- | --- |
| Design-JSON | `src/lib/design/schema.ts` | Seiten, Ebenen, geteilte Inhalte (`content`), „Nur hier“-Overrides, Pins |
| Brand Kit | `src/data/brand-kits/nordlicht.json` | Farben, Schriften, Beispiele + „warum typisch“, Regeln mit Scope und Schwere |
| Referenz-Design | `src/data/designs/sommerfest.ts` | Handgebautes Poster + Story |
| Änderungen & Verlauf | `src/lib/design/ops.ts` | Jede Änderung als Vorher/Nachher pro Feld → jeder Schritt einzeln rückgängig, spätere Edits bleiben. Inhaltsschutz per Diff. |
| Render-Engine | `src/components/PageRenderer.tsx` | **Eine** DOM-Engine für Editor und Export (Layout in Seiteneinheiten, nur `scale()`) |
| Linter | `src/lib/lint/` | Textüberlauf, Safe Zone, Kontrast, Mindestschrift, Beschnitt. Fixes ändern nie Text. |
| Editor | `src/components/editor/` | Screen E2: Assistent, Canvas, Ebenen, Verlauf |
| Export | `src/app/api/export/route.ts` + `src/app/render` | Headless Chrome rendert `/render` mit dem Design-JSON → PDF (A4 + 3 mm) / PNG |

### Regeln, die der Code garantiert

- **Auto-Fix ändert nie Text** (`applyTextSafe` wirft, sobald ein Inhaltsfeld abweicht).
- **Geschützte Texte** ändert weder KI noch Auto-Fix (`applyRespectingProtection`); im Editor erst nach Entsperren editierbar.
- **Geteilter Inhalt**: Text-Ebenen verweisen auf `content`, Poster und Story ändern sich gemeinsam; „Nur hier“ entkoppelt.
- **Bewusst platziert** (Pin): Verschieben/Skalieren setzt `pinned`, Auto-Fix verschiebt solche Ebenen nicht.

## Nächste Schritte

1. Generierung als fortsetzbarer Job (Briefing → Planner-LLM → Design-JSON) über FAL / OpenRouter
2. KI-Edits pro Ebene (diff-basiert, einzeln rückgängig)
3. Bilder: Nano Banana 3 (`google/nano-banana-3`) für Bildebenen
4. Persistenz (DB) statt localStorage

Schriften: Inter / Inter Display v4 (SIL OFL, `public/fonts/Inter-LICENSE.txt`).
