import { getBrandKit } from "@/design-system/kits";
import { buildDesign } from "@/design-system/skills";

/**
 * Referenz-Design "Einladung Weihnachtsmarkt" (Briefing 01 aus dem Testset), gebaut
 * mit den Skills des Design Systems Nordlicht. Dient als Startdesign im Editor und als
 * Soll für die Generierung.
 */
export const weihnachtsmarkt = buildDesign({
  id: "weihnachtsmarkt-2026",
  title: "Einladung Weihnachtsmarkt",
  kit: getBrandKit("nordlicht"),
  formats: ["poster-a4", "story-9x16"],
  slots: {
    eyebrow: "Nordlicht Team lädt ein",
    headline: "Weihnachts|markt",
    date: "Do, 17. Dezember · ab 16 Uhr",
    place: "Innenhof Haus B",
    program: "Glühwein · Waffeln · Wichteln · Chor um 18 Uhr",
    cta: "Jetzt anmelden bis 10. Dezember →",
    contact: "Fragen? Mara Kühn · Durchwahl 214",
  },
  choices: { background: "navy", visual: { kind: "shape" } },
});
