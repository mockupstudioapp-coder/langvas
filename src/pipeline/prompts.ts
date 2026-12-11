import { listAssets, type BrandKit } from "@/contract/brand-kit";
import { RUBRIC, SCALE } from "@/design-system/judge/rubric";
import { SKILLS, SLOTS } from "@/design-system/skills";
import type { ChatMessage } from "./providers";
import type { Route } from "./types";

/** Prompts lesen ausschließlich aus dem Design System: ohne DS bekommt die KI das neutrale Kit. */

export function routerMessages(briefing: string): ChatMessage[] {
  return [
    {
      role: "system",
      content: [
        "Du extrahierst aus einem Briefing für ein Event-Design die Fakten.",
        "Fakten nie erfinden: Fehlt etwas, ist der Wert null.",
        "Datum kurz formatieren (Wochentag kurz, Tag, Monat ausgeschrieben, Uhrzeit), aber nichts hinzufügen, was nicht im Briefing steht.",
        "Sprache = Sprache des Briefings.",
        "Hängt ein Dokument an, lies auch das. Widersprechen sich Briefing und Dokument, gilt das Briefing.",
        "Formate: poster-a4 (Plakat, Aushang, Druck) und story-9x16 (Story, Insta). Ohne Angabe beide.",
        "Papiergröße (paper): A4, A3 oder A2, wenn das Briefing eine nennt (auch 'DIN A3'), sonst null. Ein Plakat in A3 bleibt Format poster-a4.",
        "Fehlt Datum oder Ort, schreibe null, niemals das Wort 'null' oder einen Platzhalter als Text.",
      ].join("\n"),
    },
    { role: "user", content: briefing },
  ];
}

export function kitSummary(kit: BrandKit): string {
  if (!kit.isDesignSystem) return "Kein Design System verbunden: neutrale Gestaltung, keine Assets, keine Marke.";
  const assets = listAssets(kit)
    .filter((a) => a.kind !== "logo")
    .map((a) => `- ${a.id} (${a.kind}, ${a.name}, Freigabe: ${a.approval}${a.src ? "" : ", noch kein Bild"})`)
    .join("\n");
  const mascots = kit.assets.mascots.map((m) => `${m.name}: ${m.description}. Regeln: ${m.rules.join("; ")}`).join("\n");
  return [
    `Design System: ${kit.name}`,
    `Farben: ${Object.entries(kit.colors).map(([k, v]) => `${k} ${v}`).join(", ")}`,
    `Erlaubte Kombinationen: ${kit.pairings.map((p) => `${p.background} → ${p.foreground.join("/")}`).join("; ")}`,
    `Schriften: ${kit.fonts.display.family} (Headlines), ${kit.fonts.body.family} (Text)`,
    `Tonalität: ${kit.voice.join("; ")}`,
    kit.imageStyle && `Bildsprache: ${kit.imageStyle}`,
    `Beispiele und warum sie typisch sind:\n${kit.examples.filter(e => !e.focus?.length).map((e) => `- ${e.title}: ${e.why}`).join("\n")}`,
    `Regeln:\n${kit.rules.map((r) => `- [${r.severity}] ${r.description}`).join("\n")}`,
    mascots && `Maskottchen:\n${mascots}`,
    `Assets:\n${assets}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function plannerMessages(briefing: string, route: Route, kit: BrandKit): ChatMessage[] {
  const skills = route.formats.map((f) => `- ${SKILLS[f].name}: ${SKILLS[f].description}`).join("\n");
  const slots = SLOTS.filter((s) => !s.fact).map((s) => `- ${s.id}: ${s.hint} (max. ${s.maxChars} Zeichen)`).join("\n");
  return [
    {
      role: "system",
      content: [
        "Du bist Art Director für ein Unternehmen. Du planst eine Event-Einladung, das Layout kommt aus festen Skills.",
        "Du schreibst nur die freien Texte und triffst Entscheidungen. Datum, Ort, Frist und Kontakt setzt das System selbst aus den Fakten, schreibe sie NICHT in deine Texte.",
        "Erfinde keine Programmpunkte, Personen oder Fristen, die nicht im Briefing stehen.",
        "Wünsche aus dem Briefing, die gegen das Design System verstoßen, lehnst du ab und begründest es in declinedWishes.",
        "Assets: nur Ids mit Freigabe 'approved' verwenden. Gibt es kein passendes Bild, nimm kind=shape.",
        `Schreibe in der Sprache: ${route.language}.`,
        "",
        kitSummary(kit),
        "",
        `Skills:\n${skills}`,
        "",
        `Freie Slots:\n${slots}`,
      ].join("\n"),
    },
    {
      role: "user",
      content: `Briefing:\n${briefing}\n\nFakten (fest):\n${JSON.stringify(route.facts, null, 2)}\n\nWünsche:\n${route.wishes.join("\n") || "keine"}`,
    },
  ];
}

export function judgeMessages(briefing: string, route: Route, kit: BrandKit, images: { name: string; dataUrl: string }[], texts: string, lint: string[] = []): ChatMessage[] {
  return [
    {
      role: "system",
      content: [
        "Du bist strenger Design-Reviewer. Bewerte das Ergebnis nach der Rubrik, Skala: " + SCALE + ".",
        "Begründe jede Note in einem Satz. Gib höchstens 3 konkrete Verbesserungsvorschläge.",
        "",
        kitSummary(kit),
        "",
        "Rubrik:",
        ...RUBRIC.map((c) => `- ${c.id} (${c.label}): ${c.question}`),
        "",
        "Welche Inhalte ein Format zeigt, legt sein Skill fest. Fehlt ein Inhalt in einem Format, das ihn laut Skill nicht vorsieht, ist das kein Mangel:",
        ...Object.values(SKILLS).map((sk) => `- ${sk.name}: ${sk.slots.join(", ")}`),
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        { type: "text", text: `Briefing:\n${briefing}\n\nFakten:\n${JSON.stringify(route.facts)}\n\nTexte im Design:\n${texts}\n\nTechnische Prüfung (gemessen: Safe Zone, Überlauf, Kontrast, Beschnitt):\n${lint.length ? lint.join("\n") : "keine Verstöße"}\nWas die Prüfung misst, gilt. Bewerte bei format nur, was sie nicht erfassen kann.` },
        ...images.flatMap((i) => [
          { type: "text" as const, text: i.name },
          { type: "image_url" as const, image_url: { url: i.dataUrl } },
        ]),
      ],
    },
  ];
}

export function imagePrompt(kit: BrandKit, prompt: string): string {
  const style = kit.isDesignSystem
    ? `Flat vector illustration, rounded shapes, limited palette ${Object.values(kit.colors).join(", ")}, no text, no letters, isolated on transparent background.`
    : "Flat vector illustration, no text, isolated on transparent background.";
  return `${prompt}. ${style}`;
}
