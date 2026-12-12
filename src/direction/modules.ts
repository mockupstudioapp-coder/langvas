import type { Traits } from "./traits";
import type { Dimension } from "./schema";

/**
 * Medienmodule: optionales Handwerkswissen für bekannte Medien.
 * Ein Modul ist reine Daten. Ein unbekanntes Medium braucht keines, es läuft über die Eigenschaften.
 * Keine Markenregeln und keine kundenspezifischen Angaben in Modulen.
 */
export type Family = "print" | "social" | "web" | "email" | "product" | "presentation";
export interface MediumModule {
  id: string;
  label: string;
  /**
   * Stichworte, normalisiert (klein, ohne Umlaute, ß als ss). Ein Stern erlaubt Zusammensetzungen,
   * in denen das Wort vorne oder hinten steht („*beutel“ passt zu „Kaffeebeutel“). Eine Tilde erlaubt nur
   * Zusammensetzungen mit dem Wort am Ende („~messe“ passt zu „Gastromesse“, nicht zu „messen“).
   */
  keywords: string[];
  /** Bezug zu den Medienkennungen im Marken-Modell und bei Vorbildern. */
  family?: Family;
  traits: Partial<Traits>;
  considerations: { dimension: Dimension; statement: string; why: string }[];
  production: string[];
  evaluation: string[];
  /** Was vor der Produktion feststehen muss. */
  needs: { question: string; why: string }[];
}

export const modules: MediumModule[] = [
  {
    id: "print", label: "Print und Plakat", family: "print",
    keywords: ["*plakat", "*poster", "*flyer", "print", "druck", "aushang", "postkarte", "einladungskarte", "a4", "a3", "a2", "a1", "a5", "din"],
    traits: { attention: "glance", time: "static", space: "flat", output: "print", canvas: "fixed", text: "short" },
    considerations: [
      { dimension: "hierarchy", statement: "Ein dominantes Element, das auf Abstand funktioniert. Details erst in der Nähe.", why: "Plakate werden im Vorbeigehen gesehen." },
    ],
    production: ["Beschnitt und Sicherheitsabstand nach Druckerei", "Farben im Druckfarbraum prüfen (CMYK oder Sonderfarbe)", "Bilder mit ausreichender Auflösung für das Endformat"],
    evaluation: ["Funktioniert das Motiv auf ein Viertel verkleinert noch?"],
    needs: [{ question: "Welches Endformat und welche Druckerei?", why: "Beschnitt, Farbraum und Auflösung hängen davon ab." }],
  },
  {
    id: "editorial", label: "Editorial", family: "print",
    keywords: ["*magazin", "magazine", "*broschure", "brochure", "*katalog", "catalog", "~buch", "buch", "book", "jahresbericht", "annual report", "editorial", "zeitung", "~heft", "heft", "booklet"],
    traits: { attention: "read", time: "sequential", space: "flat", distance: "hand", output: "print", canvas: "fixed", text: "long" },
    considerations: [
      { dimension: "composition", statement: "Ein wiederkehrendes Raster mit bewussten Brüchen für Auftaktseiten.", why: "Leser orientieren sich über Wiederholung, Höhepunkte entstehen durch Abweichung." },
      { dimension: "typography", statement: "Lesetypografie zuerst: Zeilenlänge, Durchschuss und Auszeichnungen für lange Texte.", why: "Bei langem Text entscheidet Lesbarkeit über die Wirkung." },
    ],
    production: ["Seitenzahl durch vier teilbar bei Klammerheftung", "Bundzuwachs und Bindung berücksichtigen"],
    evaluation: ["Bleibt der Rhythmus über eine Doppelseitenfolge spannend, ohne die Orientierung zu verlieren?"],
    needs: [{ question: "Wie viele Seiten, welche Bindung?", why: "Raster und Satzspiegel hängen davon ab." }],
  },
  {
    id: "packaging", label: "Verpackung", family: "product",
    keywords: ["*verpackung", "packaging", "*etikett", "label", "~dose", "dose", "*flasche", "*schachtel", "faltschachtel", "*tute", "*beutel", "*karton", "pack"],
    traits: { attention: "glance", time: "static", space: "object", distance: "room", output: "physical", canvas: "fixed", text: "short", surroundings: "competitive" },
    considerations: [
      { dimension: "hierarchy", statement: "Vorderseite für Marke, Sorte und Erkennbarkeit im Regal. Rückseite für Information.", why: "Am Regal entscheidet die Front in Sekunden." },
      { dimension: "space", statement: "Alle Seiten als zusammenhängendes Objekt gestalten, auch Kanten und Rundungen.", why: "Verpackungen werden gedreht, gestapelt und angeschnitten gesehen." },
    ],
    production: ["Stanzkontur und Material des Herstellers", "Pflichtangaben, Barcode und Recyclinghinweise einplanen", "Druckverfahren und Veredelung beim Hersteller klären"],
    evaluation: ["Ist die Sorte im Regal neben Wettbewerbern in zwei Sekunden unterscheidbar?"],
    needs: [{ question: "Gibt es eine Stanzkontur und Pflichtangaben?", why: "Ohne sie ist die Gestaltung nicht produzierbar." }],
  },
  {
    id: "retail", label: "Retail und POS", family: "print",
    keywords: ["pos", "point of sale", "*regal", "display", "*aufsteller", "schaufenster", "ladenfenster", "deckenhanger", "wobbler", "shelf", "retail", "kasse", "verkaufsflache"],
    traits: { attention: "glance", time: "static", distance: "room", output: "print", text: "minimal", surroundings: "competitive" },
    considerations: [
      { dimension: "hierarchy", statement: "Produkt oder Angebot zuerst, aus Laufdistanz erkennbar.", why: "Kunden entscheiden im Gehen." },
    ],
    production: ["Montage, Material und Lichtsituation im Laden klären"],
    evaluation: ["Ist aus drei Metern klar, worum es geht?"],
    needs: [{ question: "Wo genau steht oder hängt das Element?", why: "Höhe, Licht und Laufweg bestimmen Größe und Kontrast." }],
  },
  {
    id: "web", label: "Website", family: "web",
    keywords: ["*website", "webseite", "*landingpage", "landing page", "homepage", "microsite", "web", "onepager", "blog"],
    traits: { attention: "scan", time: "sequential", space: "flat", distance: "screen", output: "screen", canvas: "adaptive", text: "long" },
    considerations: [
      { dimension: "hierarchy", statement: "Erster Bildschirm erklärt Angebot und nächsten Schritt. Danach Abschnitte mit je einer Aufgabe.", why: "Besucher entscheiden in Sekunden, ob sie scrollen." },
      { dimension: "composition", statement: "Gestaltung als System aus Abschnitten, die auf jeder Breite funktionieren. Kleinste Breite zuerst prüfen.", why: "Die gleiche Seite erscheint auf Telefon und Monitor." },
    ],
    production: ["Webschriften mit Lizenz für Web", "Bilder in mehreren Auflösungen", "Farbkontrast nach WCAG AA"],
    evaluation: ["Versteht man auf dem Telefon ohne Scrollen, was angeboten wird und was man tun kann?"],
    needs: [],
  },
  {
    id: "product-ui", label: "Product UI", family: "web",
    keywords: ["app", "ui", "interface", "dashboard", "software", "produktoberflache", "onboarding", "saas", "bedienoberflache"],
    traits: { attention: "interact", time: "live", space: "flat", distance: "screen", output: "screen", canvas: "adaptive", text: "short" },
    considerations: [
      { dimension: "interaction", statement: "Zustände, Rückmeldungen und Fehlermeldungen gehören zur Gestaltung, nicht nur der Idealzustand.", why: "Nutzer erleben die Marke vor allem in Wiederholung und in Fehlerfällen." },
      { dimension: "graphic-elements", statement: "Marke über Details und Ton zeigen, nicht über Dekoration, die die Bedienung stört.", why: "In Software geht die Aufgabe vor." },
    ],
    production: ["Bestehende Komponentenbibliothek und Tokens verwenden", "Tastaturbedienung und Fokuszustände"],
    evaluation: ["Lässt sich die Hauptaufgabe ohne Erklärung erledigen?"],
    needs: [{ question: "Gibt es eine Komponentenbibliothek oder Code-Basis?", why: "Neue Gestaltung muss darauf aufsetzen." }],
  },
  {
    id: "social", label: "Social Media", family: "social",
    keywords: ["instagram", "tiktok", "linkedin", "facebook", "social", "feed", "*story", "stories", "reel", "reels", "~post", "post", "karussell", "carousel", "pinterest", "youtube short"],
    traits: { attention: "glance", distance: "hand", output: "screen", canvas: "fixed", text: "minimal", surroundings: "competitive" },
    considerations: [
      { dimension: "hierarchy", statement: "Im ersten Moment beim Scrollen muss etwas stoppen: ein Bild, ein Kontrast, eine Frage.", why: "Der Feed ist ein Umfeld voller Konkurrenz." },
      { dimension: "composition", statement: "Bedienelemente der Plattform freihalten, wichtige Inhalte in der sicheren Mitte.", why: "Plattformen überlagern Ränder mit Buttons und Text." },
    ],
    production: ["Plattformformat (z. B. 4:5, 9:16, 1:1) und sichere Zonen", "Untertitel bei Bewegtbild"],
    evaluation: ["Stoppt das Motiv im Feed, und ist die Marke ohne Logo erkennbar?"],
    needs: [{ question: "Welche Plattform und welches Format?", why: "Seitenverhältnis und sichere Zonen unterscheiden sich." }],
  },
  {
    id: "email", label: "E-Mail", family: "email",
    keywords: ["email", "e mail", "*newsletter", "mailing", "~mail", "mail"],
    traits: { attention: "scan", time: "sequential", space: "flat", distance: "screen", output: "screen", canvas: "adaptive", text: "short" },
    considerations: [
      { dimension: "hierarchy", statement: "Betreff, Vorschautext und erster sichtbarer Bereich tragen die Botschaft.", why: "Die meisten lesen nicht bis zum Ende." },
      { dimension: "imagery", statement: "Die Botschaft muss auch ohne geladene Bilder im Text stehen.", why: "Viele Programme blockieren Bilder." },
    ],
    production: ["Breite um 600 px, eine Spalte für Mobilgeräte", "Systemschriften als Rückfall", "Dunkelmodus prüfen", "Alt-Texte für Bilder"],
    evaluation: ["Ist die Mail ohne Bilder und im Dunkelmodus verständlich?"],
    needs: [{ question: "Welches Versandsystem?", why: "Vorlagen und Grenzen unterscheiden sich." }],
  },
  {
    id: "presentation", label: "Präsentation", family: "presentation",
    keywords: ["*prasentation", "presentation", "slides", "*folien", "pitch", "deck", "keynote", "powerpoint"],
    traits: { attention: "watch", time: "sequential", space: "flat", distance: "room", output: "projection", canvas: "fixed", text: "short" },
    considerations: [
      { dimension: "hierarchy", statement: "Eine Aussage pro Folie, die Folie stützt den Vortrag, ersetzt ihn nicht.", why: "Das Publikum hört und liest gleichzeitig." },
      { dimension: "composition", statement: "Wenige Folientypen, die sich wiederholen, und bewusst gesetzte Höhepunkte.", why: "Wiederholung gibt Orientierung." },
    ],
    production: ["Format 16:9, Schriften im Zielprogramm verfügbar oder eingebettet"],
    evaluation: ["Ist jede Folie aus der letzten Reihe lesbar?"],
    needs: [{ question: "Wird vorgetragen oder alleine gelesen?", why: "Davon hängt die Textmenge ab." }],
  },
  {
    id: "advertising", label: "Werbung", family: "print",
    keywords: ["*anzeige", "werbung", "advertising", "ad", "ads", "kampagne", "billboard", "grossflache", "citylight", "*banner", "out of home", "ooh", "display ad", "plakatwand"],
    traits: { attention: "glance", time: "static", text: "minimal", surroundings: "competitive" },
    considerations: [
      { dimension: "intent", statement: "Eine einzige Botschaft, die man in einem Satz wiedergeben kann.", why: "Werbung bekommt nur Sekunden." },
      { dimension: "graphic-elements", statement: "Unverwechselbare Markenmerkmale stärker einsetzen als auf eigenen Flächen.", why: "Werbung muss der Marke zugeordnet werden, nicht nur auffallen." },
    ],
    production: ["Formate und Spezifikationen des Mediaplans"],
    evaluation: ["Würde man das Motiv ohne Logo der richtigen Marke zuordnen?"],
    needs: [{ question: "Welche Formate stehen im Mediaplan?", why: "Eine Idee muss über alle Formate tragen." }],
  },
  {
    id: "imagery", label: "Fotografie und Bildgenerierung",
    keywords: ["*foto", "fotografie", "photo", "photography", "shooting", "bildgenerierung", "key visual", "keyvisual", "kampagnenbild", "produktfoto", "moodbild"],
    traits: { attention: "glance", time: "static", space: "flat", text: "minimal" },
    considerations: [
      { dimension: "imagery", statement: "Licht, Perspektive, Ausschnitt und Farbstimmung beschreiben, nicht nur das Motiv.", why: "Die Bildwelt einer Marke entsteht aus diesen Entscheidungen." },
      { dimension: "composition", statement: "Freiraum für Text und spätere Formate (hoch, quer, quadratisch) einplanen.", why: "Ein Bild wird meist in mehreren Formaten eingesetzt." },
    ],
    production: ["Endformate und Auflösung", "Freigabe für Personen und Orte", "Produkte, Logos und Texte als eigene Ebenen, nicht im generierten Bild"],
    evaluation: ["Passt das Bild in die bestehende Bildwelt, ohne sie zu kopieren?"],
    needs: [],
  },
  {
    id: "motion", label: "Motion und Video",
    keywords: ["*video", "~film", "film", "motion", "*animation", "spot", "~clip", "clip", "bewegtbild", "reel", "trailer", "gif", "animiert"],
    traits: { attention: "watch", time: "timed", output: "screen", canvas: "fixed", sound: "present" },
    considerations: [
      { dimension: "motion", statement: "Bewegung mit Charakter der Marke: Tempo, Übergänge und Rhythmus aus Haltung und Ton ableiten.", why: "Bewegung wirkt so stark wie Farbe." },
      { dimension: "hierarchy", statement: "Marke und Kernbotschaft in den ersten Sekunden, nicht erst am Schluss.", why: "Viele sehen nur den Anfang." },
      { dimension: "sound", statement: "Ohne Ton verständlich, mit Ton besser.", why: "Viele Videos laufen stumm." },
    ],
    production: ["Länge, Bildrate und Seitenverhältnis pro Ausspielung", "Untertitel", "Musiklizenzen"],
    evaluation: ["Ist nach drei Sekunden klar, von wem das ist?"],
    needs: [{ question: "Wie lang und wo läuft das Video?", why: "Dramaturgie und Format hängen davon ab." }],
  },
  {
    id: "illustration-3d", label: "Illustration und 3D",
    keywords: ["*illustration", "3d", "rendering", "render", "icon", "icons", "piktogramm", "maskottchen", "character", "figur"],
    traits: { attention: "scan", time: "static", text: "minimal" },
    considerations: [
      { dimension: "imagery", statement: "Formensprache aus der Marke ableiten: Ecken, Linienstärke, Detailgrad, Licht und Material.", why: "Illustrationen wirken als System, nicht als Einzelbild." },
    ],
    production: ["Vektor oder Renderformat, Quelldateien mitliefern"],
    evaluation: ["Passen mehrere Illustrationen nebeneinander zusammen?"],
    needs: [],
  },
  {
    id: "environment", label: "Raum, Messe und Fahrzeug",
    keywords: ["messestand", "~messe", "messe", "booth", "installation", "ausstellung", "beschilderung", "leitsystem", "signage", "*fahrzeug", "fahrzeugbeschriftung", "fahrzeugfolierung", "*folierung", "vehicle", "store design", "ladenbau", "event location", "buhne", "mural", "pop up", "popup"],
    traits: { attention: "immerse", time: "live", space: "environment", distance: "far", output: "physical", canvas: "fixed", text: "minimal" },
    considerations: [
      { dimension: "space", statement: "Hierarchie in drei Zonen: Fernwirkung (Marke, eine Botschaft), Annäherung (Thema, Orientierung), Nahbereich (Details, Material).", why: "Menschen erleben Räume in Bewegung und aus wechselnder Entfernung." },
      { dimension: "graphic-elements", statement: "Große, einfache Markenformen statt kleiner Details.", why: "Aus der Ferne bleiben nur Form, Farbe und Kontrast." },
    ],
    production: ["Maße, Material, Statik und Lichtsituation vor Ort", "Sicherheits- und Brandschutzvorgaben", "Bei Fahrzeugen: Fenster, Türfugen, Griffe und Blickwinkel in Bewegung"],
    evaluation: ["Erkennt man die Marke aus der größten vorgesehenen Entfernung?"],
    needs: [{ question: "Gibt es Maße, Grundriss oder Fahrzeugtyp?", why: "Ohne sie lässt sich die Zonierung nicht planen." }],
  },
];

export const moduleIds = modules.map(m => m.id) as [string, ...string[]];

export function normalize(s: string) {
  return s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, " ").trim();
}

export function hasKeyword(text: string, keyword: string) {
  const t = " " + normalize(text) + " ";
  const k = keyword.slice(1);
  if (keyword.startsWith("~")) return t.split(" ").some(w => w.endsWith(k));
  if (keyword.startsWith("*")) return t.split(" ").some(w => w.startsWith(k) || w.endsWith(k));
  return t.includes(" " + keyword + " ");
}

/** Findet Module zu einem Text. */
export function matchModules(text: string) {
  return modules.filter(m => m.keywords.some(k => hasKeyword(text, k)));
}
