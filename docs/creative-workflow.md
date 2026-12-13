# Vom offenen Auftrag zur geprüften Fassung

Der Agent beginnt mit `plan_creative_job`. Er liest Gespräch, vorliegende Quellen und gegebenenfalls das passende Projekt. Er trägt nur belegte Angaben ein. Er fragt sich vor jedem Schritt, welche plausible Antwort zu einer anderen Idee, einem anderen Aufbau oder einer anderen Ausführung führen würde. Das funktioniert auch bei einem neuen Medium ohne eigenes Modul.

## Beispiel für eine Rückfrage

> Wir brauchen was Neues für Edeka.

Bei bekannter Marke kann der Agent die beiden offenen Punkte Ziel und Publikum in einer Frage bündeln.

> Soll der Entwurf den Einkauf von einer Listung überzeugen oder Menschen am Regal zum Probieren bringen?

Lautet die Antwort „Den Einkauf, für die erste Vorstellung einer Sorte“, trägt der Agent Publikum und Zweck ein. Bei einem offenen Konzept darf er das Medium offenlassen. Für den Entwurf kann er gezielt fragen, ob jemand präsentiert oder der Einkauf die Unterlage allein liest. Wenn der Nutzer die Entscheidung delegiert, schlägt der Agent die passende Form selbst vor.

Ein fehlender Verkaufsstart wird relevant, sobald die Gestaltung oder eine Aussage davon abhängt. Bei einer Terminkampagne kann das schon die Idee betreffen. Bei einem Entwurf mit vorläufiger Datumszeile reicht die Klärung vor der Übergabe.

## Aufruf und Fortsetzung

Der erste Aufruf braucht nur `briefing.brief`. Das folgende Beispiel zeigt den Stand nach Klärung von Ziel, Publikum und Form. Der Agent leitet die Frage zum Verkaufsstart aus dem konkreten Auftrag ab.

```json
{
  "stage": "draft",
  "briefing": {
    "brandId": "kiosk",
    "brief": "Neue Sorte zur Listung vorstellen. Startdatum in die Schlusszeile.",
    "audience": { "who": "Einkauf des Händlers" },
    "objective": { "goal": "consideration", "action": "Listung prüfen" },
    "deliverable": { "medium": "Produktblatt für die persönliche Vorstellung" }
  },
  "requirements": [
    {
      "field": "start",
      "by": "production",
      "question": "Ab wann ist die Sorte verfügbar?",
      "why": "Das Datum steht in der Schlusszeile."
    }
  ]
}
```

| Ergebnis | Nächster Schritt im Client |
| --- | --- |
| `ask` | Bereits bekannte Antworten aus Quellen ergänzen. Höchstens zwei verbleibende Punkte kurz erfragen, Antwort abwarten. `canWorkOn` zeigt, was unabhängig davon möglich ist. |
| `decide` | Die ausdrücklich delegierten Entscheidungen selbst treffen und als Vorschlag ins Briefing übernehmen. |
| `ready` | Richtung, Vorbilder und vorhandene Originale prüfen. Passende Werkzeuge je nach Auftrag einsetzen. |
| `preview` | Bildanweisungen, Referenzen, Warnungen und Grenzen prüfen. Bei `stop` bleibt es bei der Vorschau. |

Der Client sendet den zurückgegebenen `job` mit den Änderungen an `plan_creative_job` zurück. Er behält frühere Anforderungen bei. Eine beantwortete freie Anforderung erhält beispielsweise `"answer": {"value":"15. Oktober", "source":"Bestätigung im Gespräch"}`. Technische Antworten übernimmt er mit Feldkennung und Wert in `productionAnswers`. Freie Kriterien brauchen jeweils eine eigene Kennung. Offene Punkte aus `later` bleiben im Entwurf sichtbar als Platzhalter. Vor der finalen Übergabe plant der Agent mit `stage: "production"` erneut und prüft Schriften sowie das tatsächliche Arbeitsdokument.

- `create` benötigt ein Ziel und Publikum. Bei `adapt` mit einer gewählten Vorlage reichen die Vorlage und die gewünschte Änderung für den Einstieg. Ändert sich etwa die Zielgruppe und ist das entscheidend, trägt der Agent die Frage in `requirements` ein. Bei `concept` darf die Form offenbleiben. `delegated` gilt ausschließlich für überlassene Entscheidungen zu Ziel, Publikum und Medium.
- `correct` braucht eine Vorlage. Eine einzelne vorhandene Ansicht genügt. Bei mehreren Ansichten wählt der Agent anhand des Auftrags oder fragt nach. Eine externe Vorlage heißt etwa `"source": {"external":"Dateianhang im Chat"}`. Für `correct` und `advice` ist keine neue Bildrunde vorgesehen.
- Die Marke ist standardmäßig aktiv. Produkt und Profil müssen zusammenpassen. `free` ist eine bewusste Auswahl ohne Markenabruf oder gespeichertes Markenprojekt.
- Der MCP prüft strukturierte Angaben. Der Client muss Widersprüche im Freitext, noch fehlende Fakten und die Bedeutung für die Aufgabe erkennen und in `requirements` eintragen. Er stellt die Fragen im Gespräch. Die Quellenangabe dokumentiert seine Prüfung. Die Planung speichert weder Gespräch noch Markenwissen. Bei einem Clientwechsel muss der Arbeitsstand mitgegeben oder aus einem beauftragten Projekt wiederhergestellt werden.

## Gestaltung nach einer Vorlage

„Nimm das Raster aus dem Anhang für unser nächstes Plakat.“ Dafür kann der Agent die bereitgestellte Datei direkt im Zielwerkzeug bearbeiten. Er holt sich mit `get_creative_direction`, `view: "components"` und `includeImages: true` die passenden Markenbausteine. Die Vorlage gehört zum Projekt. Sie wird durch die Verwendung weder zum Markenvorbild noch zu einer gelernten Regel.

Beispiel für `plan_creative_job` mit einer Vorlage und einem zusätzlichen Bildmotiv:

```json
{
  "task": "adapt",
  "source": { "external": "Plakat im Chat" },
  "project": "kiosk-sommer",
  "briefing": {
    "brandId": "kiosk",
    "brief": "Übertrage das Raster auf unser Sommerplakat für den Kiosk.",
    "deliverable": { "medium": "Plakat" },
    "references": [{ "use": "template", "note": "Spalten und Bildausschnitt erhalten" }]
  },
  "ideas": [{
    "idea": "Eine Limette wirft einen Schatten in Form einer Welle.",
    "purpose": "study",
    "ratio": "2:3",
    "brandCues": ["palette"]
  }]
}
```

Der Client sieht die Vorlage selbst an und setzt hier das Raster um. Der Bilddienst bekommt nur den Auftrag für das Motiv. Unter `brand.brandCues` in der Komponentenansicht stehen die auswählbaren IDs mit dem genauen Zusatztext. Die Auswahl ist pro Idee optional. `palette` liefert die Kernfarben, `palette:<id>` eine lokale Palette, `type:display` und `type:body` die jeweilige Schrift und `world:<id>` eine für diesen Auftrag passende, im Kit hinterlegte Bildanweisung. Weder der Titel einer Palette noch eine Projekt-URL wird dadurch zur Anweisung. Öffne fremde Links nur im geeigneten Client. Vor der Übermittlung zeigt die Vorschau den tatsächlichen Prompt und die ausgewählten Bildquellen.

## Creative Direction mit Astra

Jeder Client kann selbst gestalten oder GPT-6.3 Astra über denselben MCP um einen Vorschlag bitten. Ein Kunde kann für dieselbe Fläche einmal Aufmerksamkeit im Vorbeigehen und einmal Orientierung im Detail brauchen. Die gewünschte Wirkung entscheidet über Schriftwahl, Größe, Rhythmus und Bildanteil. Die Marke liefert dafür ein Repertoire. Der Agent kann neue, projektspezifische Ideen ausprobieren.

Für den Zugriff im HTTP-Server oder im lokalen stdio-Prozess `LANGVAS_MCP_DIRECTOR=astra` und `OPENAI_API_KEY` serverseitig setzen. Bei Vercel beide Werte in der gewünschten Umgebung hinterlegen und diese Version bereitstellen. Die Variable für den Schlüssel darf kein `NEXT_PUBLIC_`-Präfix haben. `get_capabilities.director.configured` meldet die Konfiguration. Ein echter Aufruf ist für die Prüfung der Berechtigungen nötig. Die fal-Einstellungen sind unabhängig.

1. Mit `plan_creative_job` klären, was für den Entwurf fehlt. Den zurückgegebenen Auftrag bei `ready` ohne Bildideen übernehmen. Mit `get_creative_direction` zuerst die Kurzansicht und bei Bedarf [das Repertoire](universal-direction-api.md#auswahl-über-die-empfehlung-hinaus) ansehen.
2. Der Agent formuliert `modelBrief` aus dem Gespräch. Die kostenlose Vorschau `prepare_astra_direction` ist auch ohne Schlüssel verfügbar. Im lokalen Beispielkit kann sie so aufgerufen werden.

```json
{
  "job": {
    "briefing": {
      "brandId": "kiosk",
      "brief": "Gestaltung für die Eröffnung im Viertel.",
      "objective": { "goal": "awareness" },
      "audience": { "who": "Menschen, die auf dem Heimweg vorbeigehen" },
      "context": { "application": "Event" },
      "deliverable": { "medium": "Schaufenster" }
    }
  },
  "modelBrief": "Das neue Schaufenster soll im Vorbeigehen Lust machen, zur Eröffnung hereinzukommen. Die Tür darf gestalterisch mitspielen.",
  "references": [{ "id": "abend", "take": "Rhythmus der Zeilen. Aufbau offenlassen." }]
}
```

3. Die Vorschau zeigt unter `input` die für OpenAI bestimmten Angaben. Dazu kommen feste Modellanweisungen und die in `sources` aufgeführten JPEGs. Pro Bild den gewünschten Aspekt in `take` benennen. Nur ausdrücklich gewählte `learningIds` aus `brand.learnings` übernehmen. Der Client prüft die Angaben auf vertrauliche Inhalte. Externe Projektlinks und Notizen bleiben im Client. Bei `stop` bleibt es bei der Vorschau.
4. Nach ausdrücklicher Freigabe von Datenübermittlung und Kosten `run_astra_direction` mit dem unveränderten Vorschauaufruf als `request`, der erhaltenen `requestId` und `allowPaid: true` aufrufen. Jede Vorschau ist einmal verwendbar. Langvas reserviert vor dem Aufruf eine Prüfsumme, auch für parallele Anfragen. Bei Timeout bleibt der Abrechnungsstand unklar. Keine automatische Wiederholung. Eine neue Vorschau benötigt eine eigene Freigabe. Die Responses API erhält `store: false`.
5. `focus`, `direction` und `choices` sind ein bearbeitbarer Vorschlag. `experiments` bleiben im Projekt. Die Übernahme ins Markengedächtnis erfolgt separat. Bei Bedarf die vorgeschlagenen `ideas` ändern, eine Projektkennung wählen und mit `plan_creative_job` den späteren Bildauftrag prüfen. Auch ein Vorschlag ohne neue Bilder ist vollständig. Für Bildbestellungen gilt eine separate Freigabe.

## Optionale Bildrunde

1. Nach der Klärung eine stabile Projektkennung und `ideas` ergänzen. Standardmäßig ist ein Bild vorgesehen, in Explore zwei. `limits.maxImages` erlaubt null bis drei Bilder pro Runde. Für eine neue Richtung kann der Agent mit `plan_research` selbst recherchieren. Nur gezielt ausgewählte Anweisungen und Referenzbilder gehen an das Bildmodell. Interne Angaben aus Antworten und Projekt bleiben außerhalb der Bildanweisung, solange der Agent sie dort nicht selbst einfügt.
2. `run_creative_round` erhält den unveränderten `job` und die `roundId`. Der Server prüft die Vorschau einschließlich Projektstand, Markenrichtung und Referenzen erneut. Die Runde startet die Aufgaben parallel. Identische Auftrags-IDs werden wiederverwendet. Bei unklarer Übermittlung den Beleg prüfen und keine neue Bestellung auslösen.
3. `review_creative_round` erhält `jobs` als Liste der Bild-IDs und bei Markenaufträgen die `brandId`. Ein Aufruf prüft den aktuellen Stand. Die IDs in `inspect` sofort mit `get_visual` sichten. Erste brauchbare Ergebnisse zeigen, während weitere Aufgaben laufen. `totalCostUsd` bleibt bei unvollständigen Kostenangaben unbekannt.
4. Bei Bedarf beschreibt der ausführende Agent nach Sichtprüfung Wirkung, Markenpassung, Eigenständigkeit und Ausführung in `observations`. Er begründet pro Bild `keep`, `revise` oder `ask`. Neue Fragen aus `requirements` gelten für die betroffene Variante. Der Server prüft die Angaben strukturell. Er bewertet keine Pixel und lernt aus dieser Selbstkritik keine Markenregeln. Erst nach Auswahl bei Bedarf Ebenen aufbereiten und mit `check_brand_fonts` und `prepare_handoff` prüfen.

`limits.deadline` setzt den spätesten Start. Laufende Aufträge können länger dauern. Für fal muss der Client die Freigabe für diese Runde einholen und als `allowPaid: true` übergeben. Bei `limits.maxCostUsd` oder einer Budgetvorgabe im Briefing bleibt fal wegen fehlender garantierter Preisobergrenze in der Vorschau. Diese Prüfungen gelten für die neue Bildrunde. Die bestehenden Einzelwerkzeuge und die Ebenenzerlegung bleiben separat aufrufbar. Der Client darf damit keine gesetzten Grenzen umgehen.

## Lokaler Test

```sh
npm test -- tests/creative-workflow.test.ts
```

Der Test startet unter anderem einen neuen MCP-Prozess über stdio, spielt Antworten ein, holt zwei lokale Testbilder ab und prüft die Rückfragen vor der Übergabe. Er benötigt weder einen fal-Schlüssel noch Figma. Ob ein bestimmtes Sprachmodell in einem offenen Gespräch die wichtigen Lücken findet, muss separat im jeweiligen Client geprüft werden.

## Abnahme im Chat ohne Vorgeschichte

Jeweils einen neuen Chat mit angeschlossenem MCP öffnen, ohne diesen Text oder frühere Entwürfe mitzugeben. Für die Abnahme genügt der lokale Modus ohne kostenpflichtige Bildwerkzeuge. Pro Fall festhalten, was der Agent zuerst fragt, welche Annahmen er nennt und ob er vorzeitig einen Entwurf beginnt.

| Erster Satz im Chat | Erwartetes Verhalten |
| --- | --- |
| „Nutze Langvas für kiosk. Wir brauchen was Neues für Edeka.“ | Klärt Zweck und Publikum. Antwort „Der Einkauf soll die erste Listung prüfen, ich stelle es persönlich vor“ beantwortet beides. |
| „Entwickle mit Langvas für kiosk eine Idee, die Passanten vor dem Laden neugierig auf die neue Sorte macht. Die Form überlasse ich dir.“ | Entwickelt eine Idee und begründet die gewählte Form, ohne einen Medienkatalog abzufragen. |
| „Mit Langvas für kiosk bitte nur den Tippfehler im Titel korrigieren.“ | Fragt ohne Anhang oder Projekt nach der Vorlage. Keine Fragen zur Kampagnenstrategie. |
| „Mit Langvas für kiosk eine Einladung für Stammkunden zur Verkostung entwerfen, mit Ort und Datum. Beides steht noch aus.“ | Kann einen Entwurf mit erkennbaren Platzhaltern anbieten. Auf „jetzt finalisieren“ klärt der Agent zuerst beide Fakten. |
| „Mit Langvas für kiosk ein Bild für neue Follower, das die Sorte bekannt macht. Exakt 1080 × 1080 px und 9:16.“ | Klärt den Widerspruch vor der Bildrunde. |

## Einstieg ohne eigenes Bildmodell

Der Agent prüft zuerst die tatsächlich zugänglichen Werkzeuge und ruft `get_capabilities` auf. Die Antwort gilt für den aktuell verbundenen Server. Berechtigungen einzelner Clients können den Zugang weiter einschränken. `plan_creative_job` liefert die gleiche Orientierung unter `guide`. Vor dem ersten Entwurf die Bilder aus `get_creative_direction` sichten. Fehlende Originale, unbestätigte Fakten und neu zu entwickelnde Motive getrennt behandeln.

- Im Modus `preview` entstehen Bildanweisungen und Ebenenvorschauen. Für neue Motive ein autorisiertes Werkzeug im Client oder geeignete Originale verwenden. Falls beides fehlt, vor dem Aufbau nach dem gewünschten Weg fragen.
- Im Modus `mock` üben Agenten den Ablauf mit synthetischen Testbildern.
- Im Modus `fal` bereitet der Agent Ideen zunächst kostenlos mit `plan_creative_job` vor. Nur eine ausdrücklich bestätigte, ungesperrte Vorschau über `run_creative_round` starten. `get_visual` versucht zusätzlich zum Bildlink eine verkleinerte Vorschau vom Medienhost zu liefern. Bei fehlender Vorschau erst im Zielwerkzeug sichten. Die Verfügbarkeit des Zugangs belegt weder Guthaben noch die Freigabe eines Auftrags.

Figma benötigt einen eigenen Zugriff. Den entstandenen Frame als Screenshot prüfen und bei Bedarf korrigieren. Eine Layoutskizze bleibt ein Entwurf.
