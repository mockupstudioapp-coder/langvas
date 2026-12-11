import type { BrandKit } from "@/contract/brand-kit";
import type { ImageProvider, LlmCall, LlmProvider } from "./providers";
import type { Plan, Route } from "./types";

/**
 * Deterministischer Test-Provider: ersetzt Router, Planner und Judge durch einfache
 * Regeln. Damit laufen Pipeline, Tests und Demo ohne FAL-Key. Er ist bewusst simpel:
 * Er zeigt, dass die Kette funktioniert, nicht, wie gut die KI gestaltet.
 */

const WEEKDAYS: Record<string, [string, string]> = {
  montag: ["Mo", "Mon"], dienstag: ["Di", "Tue"], mittwoch: ["Mi", "Wed"], donnerstag: ["Do", "Thu"],
  freitag: ["Fr", "Fri"], samstag: ["Sa", "Sat"], sonntag: ["So", "Sun"],
};

export function mockRoute(briefing: string): Route {
  const t = briefing;
  const en = /\b(the|please|whole|register|from \d)\b/i.test(t);
  const storyOnly = /\b(nur|only)\b[^.]*\bstory\b/i.test(t) && !/(plakat|poster|a4)/i.test(t);
  return {
    occasion: en ? "Christmas market" : "Weihnachtsmarkt",
    language: en ? "en" : "de",
    formats: storyOnly ? ["story-9x16"] : ["poster-a4", "story-9x16"],
    facts: { date: findDate(t, en) || null, place: findPlace(t) || null, deadline: findDeadline(t), contact: findContact(t) },
    paper: findPaper(t),
    wishes: findWishes(t),
  };
}

function findPaper(t: string): "A4" | "A3" | "A2" | null {
  const m = t.match(/\bDIN[\s-]?(A[2-4])\b|\b(A[2-4])\b/i);
  const hit = (m?.[1] ?? m?.[2])?.toUpperCase();
  return hit === "A4" || hit === "A3" || hit === "A2" ? hit : null;
}

function findDate(t: string, en: boolean): string {
  if (en) {
    const m = t.match(/(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\s+(December \d{1,2})/i);
    const time = t.match(/from (\d{1,2}\s?(?:am|pm))/i);
    return [m ? `${m[1]}, ${m[2]}` : "", time ? `from ${time[1]}` : ""].filter(Boolean).join(" · ");
  }
  const wd = t.match(/\b(Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag)\b/i) ?? t.match(/\((Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag)\)/i);
  const long = t.match(/(\d{1,2})\.\s?(Dezember|November|Januar)/);
  const short = t.match(/\b(\d{1,2}\.\d{1,2}\.)/);
  const heute = /\bheute\b/i.test(t);
  let day = heute ? "Heute" : long ? `${long[1]}. ${long[2]}` : short ? short[1] : "";
  if (wd && !heute && long) day = `${WEEKDAYS[wd[1].toLowerCase()][0]}, ${day}`;
  const range = t.match(/(\d{1,2})\s?(?:–|-|bis)\s?(\d{1,2})\s?Uhr/);
  const ab = t.match(/ab (\d{1,2}) Uhr/);
  const plain = t.match(/(\d{1,2}) Uhr/);
  const time = range ? `${range[1]}–${range[2]} Uhr` : ab ? `ab ${ab[1]} Uhr` : plain ? `${plain[1]} Uhr` : "";
  return [day, time].filter(Boolean).join(" · ");
}

const PLACES = ["Innenhof Haus B", "inner courtyard building B", "Parkplatz Süd", "Foyer Haus A", "Gemeindehaus", "Kantine", "Innenhof"];
function findPlace(t: string): string {
  const hit = PLACES.find((p) => t.toLowerCase().includes(p.toLowerCase()));
  if (!hit) return "";
  return hit.charAt(0).toUpperCase() + hit.slice(1);
}

function findDeadline(t: string): string | null {
  if (/keine anmeldung/i.test(t)) return null;
  const m = t.match(/(?:anmeld\w*|register)[^.]*?\b(?:bis|by)\s+(\d{1,2}\.\s?(?:Dezember|November|\d{1,2}\.)|December \d{1,2})/i);
  return m ? m[1].replace(/\s+/g, " ") : null;
}

function findContact(t: string): string | null {
  const mail = t.match(/[\w.-]+@[\w.-]+\.\w+/);
  if (mail) return mail[0];
  const m = t.match(/(?:Fragen an|an)\s+([A-ZÄÖÜ][a-zäöü]+ [A-ZÄÖÜ][a-zäöü]+)(?:,\s*(Durchwahl \d+))?/);
  if (!m || /Haus|Dezember/.test(m[1])) return null;
  return m[2] ? `${m[1]} · ${m[2]}` : m[1];
}

function findWishes(t: string): string[] {
  const w: string[] = [];
  if (/thermobecher/i.test(t)) w.push(/lime/i.test(t) ? "Thermobecher in Lime zeigen" : "Thermobecher zeigen");
  if (/orange/i.test(t)) w.push("Plakat orange");
  if (/comic/i.test(t)) w.push("Comic-Schrift");
  return w;
}

const PROGRAM: [RegExp, string][] = [
  [/glühwein/i, "Glühwein"], [/waffeln/i, "Waffeln"], [/wichtel/i, "Wichteln"], [/18 Uhr singt der Chor|chor/i, "Chor um 18 Uhr"],
  [/live-musik/i, "Live-Musik"], [/kinderpunsch/i, "Kinderpunsch"], [/crêpes/i, "Crêpes"], [/tombola/i, "Tombola"],
  [/nikolaus um 17 uhr/i, "Nikolaus um 17 Uhr"], [/kuchen/i, "Kuchen"],
];

export function mockPlan(briefing: string, route: Route, kit: BrandKit): Plan {
  const en = route.language === "en";
  const program = PROGRAM.filter(([re]) => re.test(briefing)).map(([, l]) => l).slice(0, 4);
  const declined: string[] = [];
  let visual: Plan["visual"] = { kind: "shape", assetId: null, prompt: null };
  if (kit.isDesignSystem) {
    for (const wish of route.wishes) {
      if (/orange/i.test(wish)) declined.push(`${wish}: Orange ist nicht Teil der Markenfarben.`);
      if (/comic/i.test(wish)) declined.push(`${wish}: Schriften sind festgelegt (Inter / Inter Display).`);
      if (/thermobecher/i.test(wish)) {
        visual = { kind: "asset", assetId: "becher-blau", prompt: null };
        if (/lime/i.test(wish)) declined.push("Thermobecher Lime: Variante ist noch nicht freigegeben, stattdessen Blau.");
      }
    }
  }
  return {
    title: en ? "Christmas market invitation" : "Einladung Weihnachtsmarkt",
    slots: {
      eyebrow: kit.isDesignSystem ? (en ? "Nordlicht team invites you" : "Nordlicht Team lädt ein") : en ? "Invitation" : "Einladung",
      headline: en ? "Christmas Market" : /wichtelaktion/i.test(briefing) ? "Wichtel|markt" : "Weihnachts|markt",
      program: program.length >= 2 ? program.join(" · ") : null,
      ctaText: route.facts.deadline ? (en ? "Register now" : "Jetzt anmelden") : null,
    },
    background: "navy",
    visual,
    rationale: "Testprovider: Navy-Fläche wie im Beispiel Townhall für winterliche Anlässe, Kreis-Motiv und Lime-Pille wie im Sommerfest-Beispiel.",
    declinedWishes: declined,
  };
}

export class MockLlm implements LlmProvider {
  name = "mock";
  constructor(private ctx: { briefing: string; kit: BrandKit; route?: Route; judge?: () => unknown }) {}
  async json<T>(call: LlmCall<T>): Promise<T> {
    if (call.role === "router") return call.schema.parse(mockRoute(this.ctx.briefing));
    if (call.role === "planner") return call.schema.parse(mockPlan(this.ctx.briefing, this.ctx.route!, this.ctx.kit));
    return call.schema.parse(this.ctx.judge?.());
  }
}

export class MockImage implements ImageProvider {
  name = "mock";
  async generate(): Promise<string | null> {
    return null;
  }
}
