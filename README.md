# Langvas · Open Canvas (MVP)

[Marken-Onboarding und Markenverständnis](docs/brand-understanding.md) beschreibt, wie ein Agent eine Marke aus beliebigem Material kennenlernt, mit Belegen, Bereichen, Vererbung und wenigen Fragen. Schnittstellen: [brand-understanding-api.md](docs/brand-understanding-api.md). Lokal: `npm run brand:onboard`.

[Produktstruktur und Designsprache](docs/brand-architecture.md) beschreibt die Zuordnung von Unterprodukten und den Import gemischter Quellen.

[Von Messdaten zur Creative Direction](docs/studies.md) zeigt, wie ein Agent Typografie, Farbpaare und Produktanordnung für ein neues Briefing zusammenführt.

[Eine Figma-Datei als Markenquelle prüfen](docs/visual-grammar.md) erklärt, wie der MCP Altstände, Vorlagen und Schriftrollen in einer gemischten Datei unterscheidet.

**[Headless Creative Direction über MCP](docs/headless.md)** läuft ohne Canvas und ohne fal. Nach `npm ci` zeigt `npm run mcp:demo` die Auswahl der Vorbilder, den Vergleich zweier Entwürfe, die Übernahme einer bestätigten Entscheidung und einen simulierten Bildauftrag. Die [optionale Nano-Anbindung](docs/headless.md#bilder-für-die-gewählte-richtung-vorbereiten) startet standardmäßig im Vorschaumodus.

Prompt-first Design-Editor. v1-Schnitt: ein Sommerfest-Briefing → A4-Poster (Druck-PDF mit 3 mm Beschnitt) + Instagram Story, Brand Kit „Nordlicht“.

**Stand:** Editor + Druck-Export, Design System „Nordlicht“ mit Assets und Skills, Generierungs-Pipeline als fortsetzbarer Job (läuft ohne FAL-Key mit Test-Provider), Testset mit 10 Weihnachtsmarkt-Briefings.

## Zwei Komponenten, ein Flow

Open Canvas besteht aus zwei getrennt verkaufbaren Komponenten, die über einen offenen Vertrag (Design-JSON + Brand-Kit-Schema + Änderungsprotokoll) zusammenarbeiten:

| | **Design Space** (`src/design-space`) | **Design System** (`src/design-system`) |
| --- | --- | --- |
| Was | Einfacher Gestaltungsraum: Editor, Render-Engine, Druck-Export | Marke als Maschine: Tokens, Assets mit Freigabe, Regeln, Skills, Judge-Rubrik |
| Für wen | Alle ohne Design-Erfahrung | Marketing/Brand-Team, das die Marke pflegt |
| Ohne die andere | Läuft mit neutralem Kit („Ohne Design System“) | Liefert über MCP die Art Direction und prüft übermittelte A4-Ebenen |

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
4. Art Direction im Blindvergleich mit zwei Marken und je zehn A4-Briefings prüfen
5. Persistenz (DB) statt localStorage

Schriften: Inter / Inter Display v4 (SIL OFL, `public/fonts/Inter-LICENSE.txt`).
