# Blindvergleich: mit und ohne Langvas

Die Frage: Macht dasselbe ausführende Modell mit der Creative Direction von Langvas bessere, markentypischere und trotzdem eigenständige Entwürfe?

## Aufbau

| Teil | Wo |
| --- | --- |
| 30 Briefings (je 10 für Heukelbach, pick'em, Still Human, je 5 Medien) | `benchmarks/briefings/*.json` |
| Quellenlage je Marke: Profil, Quellen, Lücken, Live erlaubt? | `benchmarks/brands.json` |
| Live-Pilot (3 Briefings, Kostenlimit) | `benchmarks/pilot.json` |
| Code | `src/benchmark/`, Befehl `scripts/benchmark.ts` |
| Tests | `tests/creative-benchmarks.test.ts` |
| Lokale Läufe, Materialien, Zuordnungen (nicht in git) | `.benchmarks/` |

Den [Export menschlicher Bewertungen als MCP-Vorschau](variant-learning.md) startet `npm run --silent bench -- feedback --out .benchmarks/lauf`.

Fehlende Schnittstellen stehen in [benchmark-schnittstellen.md](benchmark-schnittstellen.md).

## Die zwei Bedingungen

Beide bekommen denselben Auftrag: Briefing, freigegebene Rohmaterialien (dieselben Dateien), dasselbe Modell, dieselben Einstellungen, denselben Seed (wo das Modell einen annimmt), dieselbe Zahl an Versuchen und dasselbe Kostenlimit.

- **ohne**: nur der Auftrag.
- **mit**: derselbe Auftrag, danach ein Abschnitt mit der Creative Direction. Sie kommt über das MCP-Werkzeug `get_creative_direction` (Modus on-brand), wie bei jedem anderen Agenten.

Der Free-Modus ist keine Kontrollgruppe, weil er Gestaltungswissen liefert. Er kommt nur vor, wenn eine Marke kein Profil hat: Dann erhält „mit“ nur Medien- und Gestaltungswissen, und der Bericht weist diese Paare getrennt aus („nur-medium“).

Zurückgelegte Referenzdesigns gehen in keine Generierung. Langvas entfernt sie aus der Richtung (über die Vorbild-ID), prüft beide Aufträge auf ihre IDs und stoppt das Paar bei einem Treffer. Rohmaterial, das zugleich zurückgelegte Referenz ist, stoppt das Paar ebenfalls. Die Referenzen sehen nur die Bewertenden.

Die Reihenfolge der zwei Läufe ist je Briefing zufällig. Ein Paar startet nur, wenn beide Hälften ins Kostenlimit passen.

## Kostenlos ausprobieren

```sh
npm ci
npm run bench -- uebersicht      # Briefings, Medien, Quellenlage, Lücken
npm run bench -- testlauf        # Testbilder → Paare → simulierte Bewertungen → Bericht
```

Der Testlauf macht keinen Netzaufruf. Markenprofile liest er aus `LANGVAS_HOME` (Standard `~/.langvas`, dort `kits/heukelbach.json`). Ohne Profil laufen alle Briefings als „nur-medium“. Ergebnis in `.benchmarks/testlauf/`: Bericht unter `berichte/runde-1.md`, Bewertungsseite unter `blind/runde-1/index.html`. Der Bericht trägt dann deutlich „SIMULIERTE BEWERTUNGEN“ und „Testbilder“.

## Echte Ergebnisse

### Weg 1: externe Ausführung und Import

Für Agenten mit Figma, Code oder einem anderen Bildmodell.

```sh
npm run bench -- vorbereiten                      # schreibt .benchmarks/extern/auftraege/*.md
npm run bench -- importieren --quelle ~/ergebnisse
npm run bench -- paare --lauf extern
npm run bench -- bericht --lauf extern
```

Welche Auftragsdatei zu welchem Briefing und welcher Bedingung gehört, steht in `.benchmarks/extern/protokoll/laeufe.jsonl`. Die Ergebnisse kommen so in den Quellordner:

```text
ergebnisse/
  meta.json            {"executor": {"name": "...", "model": "...", "modelVersion": "...", "settings": {...}, "seed": null},
                        "runs": {"hb-01": {"ohne": {"costUsd": 0.2, "attempts": 1}, "mit": {...}}}}
  hb-01/ohne.png
  hb-01/mit.png
```

Ein Modell und eine Einstellung gelten für beide Bedingungen. Fehlende Bilder werden als fehlend gemeldet, nicht ersetzt. Beim Import wird jedes Bild neu kodiert, damit keine Metadaten übrig bleiben.

### Weg 2: Live-Pilot mit fal

```sh
npm run bench -- pilot                                  # nur Plan und Kostenschätzung
FAL_KEY=... npm run bench -- pilot --ja-kostenpflichtig  # startet
npm run bench -- bericht --lauf pilot                   # nach der Bewertung
```

Drei Briefings (Heukelbach Faltflyer, Heukelbach Roll-up, pick'em Thekendisplay), je ein Bild pro Bedingung mit `google/nano-banana-3` in 2K. Geschätzt höchstens 1,50 $, hartes Limit 2,00 $ (`--limit-usd` ändert es). Ein Fehlversuch wird vorsichtig mit der Schätzung gebucht. Endgültige Ablehnungen werden nie wiederholt. Still Human ist für Live-Läufe gesperrt, bis die Identität der Marke bestätigt ist. Eine kostenpflichtige Serie über alle 30 Briefings gibt es bewusst nicht als Befehl.

## Materialien und Referenzen

Lokal unter `.benchmarks/material/<marke>/` (anderer Ort mit `--material`):

```text
.benchmarks/material/pickem/
  freigabe.json          Vorlage: benchmarks/material.example.json
  logo.svg
  Watermelon.png
  zurueckgelegt/beispiel.jpg
```

Die Briefings nennen Material-IDs (`logo`, `produkt-watermelon`). Fehlt eine Datei, arbeiten beide Bedingungen ohne sie, und das Protokoll vermerkt es.

## Bewerten

`blind/<runde>/index.html` im Browser öffnen. Je Paar: Markentreue, gestalterische Qualität, Eigenständigkeit und Eignung fürs Medium von 1 bis 5 für A und B, dann Gesamtpräferenz (A, B oder Gleichstand) und eine kurze Begründung. Die Eingaben bleiben im Browser gespeichert. „Bewertung herunterladen“ erzeugt eine JSON-Datei, die nach `.benchmarks/<lauf>/bewertungen/` gehört. Mehrere Bewertende legen je eine Datei ab.

Blind heißt hier: Paar-IDs sind zufällig, A und B zufällig verteilt, beide Bilder auf dieselbe Pixelgröße gebracht und ohne Metadaten. Die Zuordnung liegt getrennt unter `geheim/<runde>-zuordnung.json`. Wer bewertet, sollte diesen Ordner nicht öffnen.

## Bericht

`npm run bench -- bericht --lauf <name> [--runde runde-1]` schreibt `berichte/<runde>.md` und `.json`:

- Unterschied „mit“ minus „ohne“ je Kriterium, mit 95-%-Intervall (Bootstrap über Paare). Unter 5 Paaren ohne Intervall.
- Präferenz mit : ohne : gleich, Anteil „mit“ mit Wilson-Intervall, Vorzeichentest über die Mehrheit je Paar.
- Aufteilung nach Marke, nach Marke und Medium, nach Umfang der Richtung (Marke oder nur Medium) und nach Belegung des Mediums.
- Fehlende Ergebnisse: nicht gelaufen, fehlgeschlagen, übersprungen (z. B. Kostenlimit), unvollständige und unbewertete Paare, ungültige Bewertungsdateien.

## Protokoll je Lauf

`protokoll/laeufe.jsonl`, eine Zeile je Briefing und Bedingung: Modell, Modellversion (falls bekannt), Endpunkt, Einstellungen, Seed und ob er angewendet wurde, Hash und Länge des Auftrags, Material-Hashes, Commit von Langvas, Kosten (gemeldet oder geschätzt), jeder Versuch mit Fehler und Dauer, Hinweise. Für „mit“ zusätzlich Schema und Modus der Richtung, Hash des Markenprofils, Revision und angewendete Einträge des Gedächtnisses, entfernte Referenzen.

## Was der Benchmark nicht tut

- Er schreibt keine Bewertung ins Markengedächtnis. Er ruft nur `get_creative_direction` auf. Lernen bleibt `record_feedback` plus `confirm_learning` durch einen Menschen.
- Er ändert weder Markengedächtnis, Onboarding noch Creative Direction.
- Er erfindet keine Markenregeln. Fehlende Profile und Angaben stehen in `flags` der Briefings und in `brands.json`.

## Grenzen

- Ohne lokales Markenprofil misst der Vergleich nur Medien- und Gestaltungswissen. Das separate Arbeitsprofil für pick’em gehört nach `$LANGVAS_HOME/kits/pickem.json`. Es enthält keine Originalassets.
- Heukelbachs Produktsprachen (LebenPlus, Für Suchende, grow, DarumOstern) lassen sich nicht gezielt ansteuern. Die Richtung ist die der Dachmarke. Das kann „mit“ bei diesen Briefings benachteiligen.
- Für Heukelbach sind noch keine Referenzdesigns zurückgelegt, weil das Marken-Modell keine als optimal markierten Vorbilder hat.
- Ein Bildmodell liefert ein Bild, keinen Newsletter-Code, kein Video, keine Stanzform. Bewertet wird ein Schlüsselbild.
- Die Richtung ist lang (rund 20.000 Zeichen bei Heukelbach). Ob nano-banana-3 so lange Aufträge gut verarbeitet, zeigt erst der Pilot. Ein langer Zusatztext kann Bildmodelle auch verschlechtern; das wäre ein echtes Ergebnis, kein Fehler im Aufbau.
- fal nennt für nano-banana-3 weder Modellversion noch einen dokumentierten Seed. Protokolliert werden Endpunkt und Datum.
- 30 Paare zeigen nur große Unterschiede verlässlich. Für Aussagen je Medium braucht es mehr Briefings oder mehrere Varianten je Bedingung.
