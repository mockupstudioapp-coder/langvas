# Fehlende Schnittstellen für den Blindvergleich

Beim Bau des Blindvergleichs aufgefallen. Der Benchmark arbeitet um diese Lücken herum, ändert aber nichts an Markengedächtnis, Onboarding oder Creative Direction. Jede Lücke ist ein Vorschlag für die zuständigen Stränge.

## 1. Produktsprachen gezielt ansteuern

**Heute:** `get_creative_direction` nimmt `productId` nur an, wenn `LANGVAS_BRAND_MAP` ein Portfolio konfiguriert und jedes Produkt auf ein eigenes Designprofil zeigt. Das Heukelbach-Marken-Modell beschreibt LebenPlus, Für Suchende, grow und DarumOstern aber als `subBrands` innerhalb eines Profils. `productId: "lebenplus"` ergibt „Unbekannte Produkt-ID“.

**Folge:** Fünf der zehn Heukelbach-Briefings bekommen die Richtung der Dachmarke. Bei LebenPlus (eigene Palette, Serifen, Siezen) widerspricht sie teils dem Briefing.

**Vorschlag:** Entweder `subBrands` beim Laden des Profils als Produkte mit eigener Richtung auswerten oder ein Feld wie `productLanguage` im Briefing, das die Unterschiede eines `subBrand` als Kontextschicht anwendet.

## 2. Kurzfassung der Richtung für Bildmodelle

**Heute:** `view` kennt `json`, `markdown` und `both`. Die Markdown-Fassung hat bei Heukelbach rund 20.000 Zeichen, viele Entscheidungen betreffen Text, Produktion oder Interaktion.

**Folge:** Ein reines Bildmodell bekommt sehr viel Text. Ob das hilft oder schadet, zeigt erst der Pilot. Der Benchmark kürzt bewusst nicht, um die Schnittstelle nicht zu verfälschen.

**Vorschlag:** `view: "visual-brief"` oder `budget: { chars }` mit einer begründeten Auswahl (Signaturen, feste Werte, visuelle Dimensionen zuerst).

## 3. Referenzen bewusst ausschließen

**Heute:** Es gibt keinen Parameter, mit dem ein Agent Vorbilder ausschließen kann. Der Benchmark entfernt zurückgelegte Vorbilder nach dem Aufruf aus dem Ergebnis und setzt den Text mit derselben Darstellungsfunktion neu.

**Vorschlag:** `excludeReferences: string[]` im Briefing. Das hilft auch außerhalb von Tests, etwa wenn ein Vorbild veraltet ist.

## 4. Stand von Profil und Gedächtnis

**Heute:** Die Richtung nennt `memory.revision`, aber keine Version oder Prüfsumme des Markenprofils. Der Benchmark hasht deshalb die Profildatei selbst, was nur lokal geht.

**Vorschlag:** `brand.revision` oder `brand.sha256` in der Ausgabe von `get_creative_direction`.

## 5. Bewertung als Vorschlag, nicht als Lernen

**Heute:** Bewertungen aus dem Blindvergleich bleiben bewusst außerhalb des Gedächtnisses. Es gibt keinen Weg, sie als Beleg „gesehen, nicht übernommen“ an eine Marke zu hängen, ohne `record_feedback` zu nutzen.

**Vorschlag:** Mit dem Lernkreislauf abstimmen, ob Benchmark-Ergebnisse als eigene, nie automatisch wirksame Belegart gespeichert werden sollen.

## 6. Bildausgabe für jedes Medium

**Heute:** `prepare_visual` und `generate_visual` sind auf A4-Ebenen zugeschnitten (Hintergrund oder Freisteller, keine Schrift). Für ganze Entwürfe beliebiger Medien nutzt der Benchmark deshalb einen eigenen, schmalen fal-Aufruf mit festen Einstellungen.

**Vorschlag:** Ein medienunabhängiges `prepare_visual` mit Seitenverhältnis aus dem universellen Briefing, wie in [universal-direction-api.md](universal-direction-api.md) unter Grenzen schon notiert.

## 7. Markenprofile für pick'em und Still Human

Kein Schnittstellenproblem, aber die größte Lücke für die Kernfrage: Ohne Profil misst der Vergleich nur Medienwissen. pick'em hat Pressemappe, Produktbilder und Logo lokal, das Onboarding hat sie noch nicht verarbeitet. Bei Still Human ist offen, welche Marke gemeint ist.
