import { WEIGHT_LABEL, type BrandEssence, type Weight } from "@/contract/brand-essence";
import { listAssets, type BrandKit } from "@/contract/brand-kit";
import { aspects } from "@/contract/exemplars";
import { asExemplars } from "@/design-system/direction";
import type { Entry } from "@/headless/memory";
import { modules, normalize, type Family } from "./modules";
import { dimensions, type Briefing, type Decision, type Dimension, type Evidence, type MediumProfile, type Significance, type Strength, type Transfer } from "./schema";
import { traitDistance, type Traits } from "./traits";

const strengthOf: Record<Weight, Strength> = { always: "strong", mostly: "lean", sometimes: "option", rarely: "option", never: "avoid" };
const shareLabel = { dominant: "große Fläche", supporting: "ergänzend", accent: "Akzent", rare: "wenig Fläche" };
const aspectDimension: Record<keyof typeof aspects, Dimension> = {
  color: "color", typography: "typography", imagery: "imagery", composition: "composition",
  product: "product", tone: "voice", mood: "imagery",
};
const confidenceOf = (c?: string) => (c === "high" || c === "medium" || c === "low" ? c : "medium");
const strongest = (ws: Weight[]) => ws.filter(w => w !== "never").sort((a, b) => order(a) - order(b))[0];
const order = (w: Weight) => ["always", "mostly", "sometimes", "rarely", "never"].indexOf(w);

/** Bezieht sich ein Kontextbegriff auf diesen Auftrag? */
export function mentions(scope: string, text: string) {
  const k = normalize(scope);
  if (!k || /^(immer|alle|allgemein|uberall|always|standard)$/.test(k)) return true;
  const t = " " + normalize(text) + " ";
  return k.split(" ").filter(w => w.length > 2).some(w => t.includes(" " + w));
}

export interface BrandInput {
  kit: BrandKit;
  essence: BrandEssence | null;
  briefing: Briefing;
  medium: MediumProfile;
  families: Family[];
  learnings: Entry[];
}

/** Bedeutung aus Belegen. Häufigkeit (Gewicht) wird hier absichtlich nicht verwendet. */
function significanceFinder(x: BrandInput) {
  const e = x.essence;
  const sources: { text: string; label: string }[] = [
    ...(e?.principles ?? []).map(p => ({ text: [p.name, ...p.visibleAs, p.why].join(" "), label: "Prinzip „" + p.name + "“" })),
    ...(e?.notes ?? []).map(n => ({ text: n.text, label: "von der Marke erklärt" })),
    ...(e?.exemplars ?? []).filter(v => v.origin.method === "confirmed").map(v => ({ text: v.why, label: "bestätigtes Vorbild „" + v.title + "“" })),
    // Aus dem Marken-Modell übernommene Vorbilder nicht doppelt zählen.
    ...x.kit.examples.filter(v => v.focus?.length && !e?.exemplars.some(c => c.id === v.id)).map(v => ({ text: v.why, label: "Vorbild „" + v.title + "“" })),
    ...x.learnings.map(l => ({ text: l.proposal + " " + l.why, label: "freigegebener Hinweis " + l.id })),
    ...(e?.stance ? [{ text: [e.stance.statement, e.stance.meaning].join(" "), label: "Haltung" }] : []),
  ];
  return (names: string[], explicit?: Significance, extra: string[] = []): { significance: Significance; reason: string } => {
    if (explicit) return { significance: explicit, reason: "Im Marken-Modell festgelegt." };
    const keys = names.map(normalize).filter(n => n.length > 2);
    const hits = [...new Set([...extra, ...sources.filter(s => keys.some(k => (" " + normalize(s.text) + " ").includes(" " + k))).map(s => s.label)])];
    if (hits.length >= 2) return { significance: "signature", reason: "Mehrfach als prägend belegt: " + hits.join(", ") + "." };
    if (hits.length === 1) return { significance: "core", reason: "Belegt durch " + hits[0] + "." };
    return { significance: "supporting", reason: "Kein Beleg für besondere Bedeutung. Die Häufigkeit allein zählt nicht." };
  };
}

export function brandDecisions(x: BrandInput) {
  const { kit, essence: e, briefing: b, medium, families } = x;
  const out: Decision[] = [];
  const notApplied: { ref: string; why: string }[] = [];
  const signals = significanceFinder(x);
  const text = [b.brief, b.context?.application, b.context?.occasion, b.context?.campaign, b.context?.environment, medium.label].filter(Boolean).join(" ");
  const ev = (ref: string, note?: string): Evidence => ({ kind: e ? "essence" : "kit", ref, ...(note ? { note } : {}) });
  const competitive = medium.traits.surroundings === "competitive";
  const add = (d: Omit<Decision, "layer" | "confidence"> & Partial<Pick<Decision, "layer" | "confidence">>) =>
    out.push({ layer: "brand", confidence: "medium", ...d });
  // Im Konkurrenzumfeld werden prägende Merkmale stärker, egal wie selten sie vorkommen.
  const lift = (s: Strength, sig: Significance) => competitive && sig !== "supporting" && (s === "option" || s === "lean") ? "strong" : s;
  const liftNote = (s: Strength, sig: Significance) => lift(s, sig) !== s ? " Im Umfeld der Konkurrenz stärker eingesetzt, weil es die Marke trägt." : "";

  // Haltung und Prinzipien: portabel, gelten in jedem Medium.
  if (e?.stance) add({ id: "b-stance", dimension: "philosophy", strength: "strong", transfer: "portable", significance: "core",
    statement: "Haltung: " + e.stance.statement, rationale: e.stance.meaning,
    latitude: [e.stance.feels.length && "Fühlt sich an wie: " + e.stance.feels.join(", "), e.stance.neverFeels.length && "Nie: " + e.stance.neverFeels.join(", ")].filter(Boolean).join(". ") || undefined,
    confidence: confidenceOf(e.stance.origin.confidence), evidence: [ev("stance", e.stance.origin.source)] });
  for (const p of e?.principles ?? []) {
    const sig = p.significance ? signals([], p.significance) : { significance: "core" as const, reason: "Gestaltungsprinzip der Marke." };
    add({ id: "b-principle-" + p.id, dimension: "philosophy", strength: strengthOf[p.weight], frequency: WEIGHT_LABEL[p.weight],
      significance: sig.significance, significanceReason: sig.reason, transfer: "portable",
      statement: p.name + ". " + p.why, rationale: "In den Quellen sichtbar als: " + p.visibleAs.join(", ") + ".",
      latitude: "Die Absicht gilt überall. Die sichtbare Umsetzung für dieses Medium neu finden.",
      confidence: confidenceOf(p.origin.confidence), evidence: [ev("principles." + p.id, p.origin.source)] });
  }
  if (!e && kit.essence.trim()) add({ id: "b-essence", dimension: "philosophy", strength: "lean", transfer: "portable", significance: "core",
    statement: kit.essence.split("\n")[0], rationale: "Markenbeschreibung im Brand Kit.", evidence: [ev("essence")] });

  // Feste Werte: setzt der Code durch, nie die KI.
  const fixedColors = e?.fixed.colors.map(c => ({ name: c.name, hex: c.hex.toUpperCase(), cmyk: c.cmyk, pantone: c.pantone, screenOnly: c.screenOnly }))
    ?? Object.entries(kit.colors).map(([name, hex]) => ({ name, hex: hex.toUpperCase(), cmyk: undefined, pantone: undefined, screenOnly: false }));
  const printing = medium.traits.output === "print" || medium.traits.output === "physical";
  add({ id: "b-palette", dimension: "color", strength: "fixed", transfer: "portable", confidence: "high",
    statement: "Farbwerte exakt übernehmen: " + fixedColors.map(c => c.name + " " + c.hex + (printing && c.cmyk ? " (CMYK " + c.cmyk.join("/") + ")" : "") + (c.pantone ? " " + c.pantone : "")).join(", ") + ".",
    rationale: "Feste Markenwerte. Rollen und Flächenanteile stehen in den folgenden Entscheidungen.",
    latitude: printing && fixedColors.some(c => c.screenOnly) ? "Nur für Bildschirm definiert und hier nicht verwenden: " + fixedColors.filter(c => c.screenOnly).map(c => c.name).join(", ") + "." : undefined,
    evidence: [ev("fixed.colors")] });

  const profileColors = kit.directionProfile?.colors ?? [];
  const essenceUses = new Map((e?.color.uses ?? []).map(u => [u.role + "|" + u.color, u]));
  for (const u of profileColors) {
    if (u.context && !mentions(u.context, text)) { notApplied.push({ ref: "color." + u.name, why: "Gilt nur für „" + u.context + "“." }); continue; }
    const source = [...essenceUses.values()].find(s => s.role === u.role && e?.fixed.colors.find(c => c.id === s.color)?.name === u.name);
    const weights = u.uses.map(v => v.weight);
    const base = strengthOf[strongest(weights) ?? "sometimes"];
    const sig = signals([u.name], source?.significance);
    const strength = lift(base, sig.significance);
    const positive = u.uses.filter(v => v.weight !== "never");
    if (positive.length) add({ id: "b-color-" + normalize(u.name).replace(/ /g, "-"), dimension: "color", strength,
      frequency: shareLabel[u.share] + ", " + positive.map(v => WEIGHT_LABEL[v.weight] + " als " + v.as).join(", "),
      significance: sig.significance, significanceReason: sig.reason, transfer: "portable",
      statement: u.name + " in der Rolle „" + u.role + "“: " + positive.map(v => WEIGHT_LABEL[v.weight] + " als " + v.as).join(", ") + ".",
      rationale: "Die Rolle überträgt sich auf jedes Medium. Der Flächenanteil beschreibt die Menge, nicht die Bedeutung." + liftNote(base, sig.significance),
      latitude: "Flächenanteil (" + shareLabel[u.share] + ") an das Medium anpassen.", confidence: confidenceOf(u.confidence),
      evidence: [ev("color.uses." + u.color)] });
    for (const v of u.uses.filter(v => v.weight === "never")) add({ id: "b-avoid-" + normalize(u.name + " " + v.as).replace(/ /g, "-"),
      dimension: "color", strength: "avoid", transfer: "portable", frequency: WEIGHT_LABEL.never,
      statement: u.name + " nie als " + v.as + ".", rationale: "Ausdrücklich ausgeschlossen.", confidence: confidenceOf(u.confidence), evidence: [ev("color.uses." + u.color)] });
  }

  if (e) {
    const name = (id: string) => e.fixed.colors.find(c => c.id === id)?.name ?? id;
    const never = new Set(e.color.pairings.filter(p => p.weight === "never").map(p => p.background + ">" + p.foreground));
    for (const p of e.color.pairings) {
      const blocked = p.weight !== "never" && never.has(p.background + ">" + p.foreground);
      if (blocked) continue;
      // „Selten“ bleibt eine bewusste Möglichkeit, kein Verbot.
      add({ id: "b-pair-" + p.background + "-" + p.foreground + "-" + p.weight, dimension: "color", strength: strengthOf[p.weight], frequency: WEIGHT_LABEL[p.weight],
        transfer: "portable", statement: name(p.foreground) + " auf " + name(p.background) + ": " + WEIGHT_LABEL[p.weight] + "." + (p.weight === "rarely" ? " Sparsam und bewusst einsetzen." : ""),
        rationale: p.why ?? (p.weight === "never" ? "Geht nicht zusammen." : "Belegte Farbkombination."),
        confidence: confidenceOf(p.origin.confidence), evidence: [ev("color.pairings", p.origin.source)] });
    }
  } else if (kit.pairings.length) add({ id: "b-pairs", dimension: "color", strength: "lean", transfer: "portable",
    statement: "Bewährte Kombinationen: " + kit.pairings.map(p => p.foreground.join("/") + " auf " + p.background).join(", ") + ".",
    rationale: "Im Brand Kit als erlaubt hinterlegt.", evidence: [ev("pairings")] });

  // Typografie: Schriften fest, Titelbau teils portabel, Größe muss übersetzt werden.
  const fonts = e?.fixed.fonts.map(f => f.family + " (" + f.role + (f.weights.length ? ", " + f.weights.join("/") : "") + ")")
    ?? [kit.fonts.display.family + " (Titel)", kit.fonts.body.family + " (Text)",
      ...(kit.additionalFonts ?? []).map(f => f.family + " (" + f.role + ")")];
  add({ id: "b-fonts", dimension: "typography", strength: "fixed", transfer: "portable", confidence: "high",
    statement: "Schriften: " + fonts.join(", ") + ".", rationale: "Feste Markenwerte.",
    latitude: "Verfügbarkeit und Lizenz im Zielwerkzeug prüfen. Ersatzschriften nur zur Entscheidung vorlegen.", evidence: [ev("fixed.fonts")] });
  if (e) {
    const t = e.title;
    const setting = { sentence: "Satzschreibung", upper: "Versalien", title: "Wortanfänge groß", mixed: "gemischt" }[t.setting.case];
    add({ id: "b-title", dimension: "typography", strength: "strong", transfer: "portable", confidence: confidenceOf(t.origin.confidence),
      statement: "Titel in " + t.font.family + " " + t.font.weight + ", " + setting + ", Zeilenabstand " + t.setting.leading + ", " + t.setting.align + ".",
      rationale: "Titelbau der Marke.", evidence: [ev("title", t.origin.source)] });
    add({ id: "b-title-size", dimension: "typography", strength: "lean", transfer: "translate", confidence: "medium",
      statement: "Größenverhältnis neu bestimmen. Im Ursprung: " + t.size + ".", rationale: "Größe relativ zur Fläche hängt vom Medium ab.",
      latitude: "Die Wirkung übertragen, nicht die Zahl.", evidence: [ev("title.size")] });
    const treat = { pure: "pur", onSurface: "auf Fläche", decoration: "verziert", shadow: "Schatten", outline: "Kontur", gradient: "Verlauf" };
    const avoid = (Object.entries(t.treatment) as [keyof typeof treat, Weight][]).filter(([, w]) => w === "never").map(([k]) => treat[k]);
    if (avoid.length) add({ id: "b-title-avoid", dimension: "typography", strength: "avoid", transfer: "portable", frequency: WEIGHT_LABEL.never,
      statement: "Titel nie mit: " + avoid.join(", ") + ".", rationale: "Im Titelbau ausgeschlossen.", evidence: [ev("title.treatment")] });
    if (t.accent.how) {
      const el = e.elements.find(x => x.id === t.accent.element);
      const sig = signals([t.accent.how, ...(el ? [el.name] : [])], el?.significance);
      const base = strengthOf[t.accent.weight];
      add({ id: "b-title-accent", dimension: "typography", strength: lift(base, sig.significance), frequency: WEIGHT_LABEL[t.accent.weight],
        significance: sig.significance, significanceReason: sig.reason, transfer: "portable",
        statement: "Titelakzent: " + t.accent.how + ".", rationale: "Wiederkehrende Auszeichnung im Titel." + liftNote(base, sig.significance), evidence: [ev("title.accent")] });
    }
  }

  // Bildwelten: Auswahl nach Anlass und Medium. Fremde Anlässe bleiben sichtbar, aber inaktiv.
  const worlds = kit.directionProfile?.worlds ?? [];
  const essenceWorld = (id: string) => e?.imageWorlds.find(w => w.id === id);
  for (const w of worlds) {
    if (w.weight === "never") continue;
    const fits = w.when.some(k => mentions(k, text) || families.some(f => normalize(k) === f));
    if (!fits) { notApplied.push({ ref: "imageWorlds." + w.id, why: "Gedacht für: " + w.when.join(", ") + "." }); continue; }
    const sig = signals([w.name], essenceWorld(w.id)?.significance);
    const base = strengthOf[w.weight];
    add({ id: "b-world-" + w.id, dimension: w.kind === "type" ? "typography" : w.kind === "product" ? "product" : "imagery",
      strength: lift(base, sig.significance), frequency: WEIGHT_LABEL[w.weight], significance: sig.significance, significanceReason: sig.reason,
      transfer: w.kind === "type" ? "portable" : "translate",
      statement: w.name + ": " + w.look + (w.never.length ? " Vermeiden: " + w.never.join(", ") + "." : ""),
      rationale: "Bildwelt für " + w.when.join(", ") + "." + liftNote(base, sig.significance),
      latitude: w.prompt ? "Modellneutrale Bildbeschreibung: " + w.prompt : "Ausschnitt und Format an das Medium anpassen.",
      evidence: [ev("imageWorlds." + w.id)] });
  }
  if (!worlds.length && kit.imageStyle) add({ id: "b-image-style", dimension: "imagery", strength: "lean", transfer: "translate",
    statement: kit.imageStyle, rationale: "Bildsprache im Brand Kit.", evidence: [ev("imageStyle")] });

  // Elemente: Häufigkeit und Bedeutung getrennt. Dateien nie nachzeichnen.
  for (const el of e?.elements ?? []) {
    if (el.weight === "never") { add({ id: "b-element-" + el.id, dimension: "graphic-elements", strength: "avoid", frequency: WEIGHT_LABEL.never,
      transfer: "portable", statement: el.name + " nicht verwenden.", rationale: el.description, evidence: [ev("elements." + el.id)] }); continue; }
    const sig = signals([el.name], el.significance, e?.title.accent.element === el.id ? ["Titelakzent"] : []);
    const base = el.asset ? "fixed" : strengthOf[el.weight];
    add({ id: "b-element-" + el.id, dimension: "graphic-elements", strength: lift(base, sig.significance), frequency: WEIGHT_LABEL[el.weight],
      significance: sig.significance, significanceReason: sig.reason, transfer: sig.significance === "supporting" ? "translate" : "portable",
      statement: el.name + ": " + el.description + (el.asset ? " Originaldatei verwenden, nie nachzeichnen." : ""),
      rationale: (sig.significance !== "supporting" && order(el.weight) >= 2 ? "Kommt " + WEIGHT_LABEL[el.weight] + " vor und trägt trotzdem die Marke." : "Gestaltungselement der Marke.") + liftNote(base, sig.significance),
      latitude: sig.significance === "signature" ? "Form erhalten, Größe und Platzierung frei." : "Einsatz an das Medium anpassen.",
      confidence: confidenceOf(el.origin.confidence), evidence: [ev("elements." + el.id, el.origin.source)] });
  }
  const logos = listAssets(kit).filter(a => a.kind === "logo" && a.approval === "approved");
  add({ id: "b-logo", dimension: "graphic-elements", strength: "fixed", transfer: "portable", confidence: "high",
    statement: logos.length ? "Logo nur als Originaldatei: " + logos.map(l => l.name).join(", ") + "." : "Logo „" + kit.logo.wordmark + "“ nur als Originaldatei einsetzen. Fehlt sie, Platzhalter markieren.",
    rationale: "Logos werden nie nachgezeichnet oder generiert.", evidence: [ev("logos")] });

  // Ton: portabel.
  if (e) {
    const v = e.voice;
    add({ id: "b-voice", dimension: "voice", strength: "strong", transfer: "portable", confidence: confidenceOf(v.origin.confidence),
      statement: ["Anrede: " + v.address, v.tone.length && "Ton: " + v.tone.join(", "), v.houseMove && "Typischer Zug: " + v.houseMove.replace(/[.!?]$/, "")].filter(Boolean).join(". ") + ".",
      rationale: "Tonalität gilt in jedem Medium, auch ohne Bild.", evidence: [ev("voice", v.origin.source)] });
    if (v.toneNot.length) add({ id: "b-voice-avoid", dimension: "voice", strength: "avoid", transfer: "portable",
      statement: "Nie: " + v.toneNot.join(", ") + ".", rationale: "Ausdrücklich nicht die Marke.", evidence: [ev("voice.toneNot")] });
  } else if (kit.voice.length) add({ id: "b-voice", dimension: "voice", strength: "strong", transfer: "portable",
    statement: kit.voice.join(", ") + ".", rationale: "Tonalität aus dem Brand Kit.", evidence: [ev("voice")] });

  // Von der Marke erklärte Sätze.
  for (const [i, n] of (e?.notes ?? []).entries()) add({ id: "b-note-" + (i + 1), dimension: noteDimension(n.about),
    strength: n.weight ? strengthOf[n.weight] : "lean", frequency: n.weight ? WEIGHT_LABEL[n.weight] : undefined, significance: "core",
    significanceReason: "Von der Marke selbst erklärt.", transfer: "portable", statement: n.text, rationale: "Gemerkt: " + n.about + ".",
    confidence: "high", evidence: [ev("notes." + (i + 1))] });

  // Medien-Unterschiede: lokal belegt. Bei fremden Medien nur über die nächste Verwandtschaft.
  const media = kit.directionProfile?.media ?? [];
  const local = media.filter(m => families.includes(m.id as Family) && m.status !== "missing");
  for (const m of local) for (const [i, d] of m.differences.entries()) add({ id: "b-medium-" + m.id + "-" + (i + 1), dimension: "composition",
    strength: m.status === "source" ? "lean" : "option", transfer: "local", statement: d,
    rationale: m.status === "source" ? "In Quellen der Marke für dieses Medium belegt." : "Von der Marke abgeleitet, noch nicht belegt.",
    evidence: [ev("media." + m.id)] });
  let nearest: MediumProfile["nearestEvidence"];
  if (!local.length && media.length) {
    const scored = media.filter(m => m.status !== "missing" && m.differences.length).map(m => {
      const traits = modules.find(mod => mod.family === m.id)?.traits ?? {};
      return { m, distance: traitDistance(medium.traits, traits as Partial<Traits>) };
    }).sort((a, z) => a.distance - z.distance);
    const best = scored[0];
    if (best && best.distance <= 0.5) {
      nearest = { medium: best.m.id, distance: Math.round(best.distance * 100) / 100 };
      for (const [i, d] of best.m.differences.entries()) add({ id: "b-nearest-" + best.m.id + "-" + (i + 1), dimension: "composition", strength: "option",
        transfer: "translate", confidence: "low", statement: d,
        rationale: "Belegt für " + best.m.id + ", das diesem Medium in der Wahrnehmung am ähnlichsten ist. Als Übersetzung prüfen.",
        evidence: [ev("media." + best.m.id, "Ähnlichkeit " + (1 - best.distance).toFixed(2))] });
    }
  }

  // Offene Widersprüche der Marke: Standard gilt, bis jemand entscheidet.
  const brandQuestions = (e?.openQuestions ?? []).map(q => ({ question: q.question, assumedMeanwhile: q.defaultChoice, evidence: q.evidence }));
  return { decisions: out, notApplied, nearest, brandQuestions, palette: fixedColors };
}

function noteDimension(about: string): Dimension {
  const a = normalize(about);
  if (/titel|schrift|typo/.test(a)) return "typography";
  if (/farb/.test(a)) return "color";
  if (/bild|foto/.test(a)) return "imagery";
  if (/ton|text|sprache|stimme/.test(a)) return "voice";
  if (/logo|element|form/.test(a)) return "graphic-elements";
  return "philosophy";
}

/** Vorbilder: gleiches Medium direkt, fremdes Medium nur mit übertragbaren Merkmalen. */
export function selectReferences(kit: BrandKit, families: Family[], text: string, application?: string, explore: Dimension[] = []) {
  const portable = new Set(["color", "typography", "mood", "tone"]);
  return asExemplars(kit).map(r => {
    const same = r.medium === "any" || families.includes(r.medium as Family);
    const scoped = !r.scope || mentions(r.scope, text);
    const score = (r.scope && application && mentions(r.scope, application) ? 4 : r.scope && scoped ? 2 : 0) + (same ? 1 : 0);
    const borrow = r.focus.filter(f => !explore.includes(aspectDimension[f]) && (same || portable.has(f)));
    const translate = r.focus.filter(f => !borrow.includes(f));
    return { r, scoped, score, borrow, translate };
  }).filter(x => x.scoped && (x.borrow.length || x.translate.length)).sort((a, z) => z.score - a.score)
    .map(({ r, borrow, translate }) => ({
      id: r.id, title: r.title, medium: r.medium, why: r.why,
      borrow: borrow.map(a => aspects[a]), translate: translate.map(a => aspects[a]),
      note: translate.length ? translate.map(a => aspects[a]).join(", ") + " als Inspiration nutzen und neu interpretieren." : "Merkmale direkt übertragbar.",
    }));
}

/** Freigegebenes Gedächtnis für einen universellen Auftrag. */
export function applicableLearnings(entries: Entry[], brand: string, b: Briefing, medium: MediumProfile, families: Family[]) {
  const key = (s?: string) => s?.trim().toLowerCase().normalize("NFC");
  const applied: Decision[] = [];
  const skipped: { id: string; why: string }[] = [];
  const matched: Entry[] = [];
  // A shared word (e.g. Instagram Story / Instagram Reel) cannot extend a grant.
  const mediumKeys = new Set([medium.label, ...medium.modules.flatMap(m => [m.label,m.id]), ...families]
    .map(v => normalize(v) || key(v)));
  for (const e of entries) {
    if (e.brandId !== brand || e.status !== "approved") continue;
    const s = e.scope;
    if (e.replacedBy) { skipped.push({id:e.id,why:"Durch eine neuere Freigabe ersetzt."}); continue; }
    if (s.productId && s.productId !== b.productId) { skipped.push({id:e.id,why:"Gilt für ein anderes Produkt."}); continue; }
    if (s.medium && !mediumKeys.has(normalize(s.medium) || key(s.medium))) { skipped.push({ id: e.id, why: "Gilt nur für das Medium „" + s.medium + "“." }); continue; }
    if (s.level !== "brand" && s.application && key(s.application) !== key(b.context?.application)) {
      skipped.push({ id: e.id, why: "Gilt nur für den Einsatzort „" + s.application + "“." }); continue;
    }
    if (s.level === "campaign" && key(s.campaign) !== key(b.context?.campaign)) {
      skipped.push({ id: e.id, why: "Gilt nur für die Kampagne „" + s.campaign + "“." }); continue;
    }
    matched.push(e);
    // An approved image exemplifies one relationship. It is never a rule.
    if(e.visual)continue;
    const fact = e.learning;
    // Onboarding knowledge keeps its own dimension, strength and significance. Frequency stays a separate axis.
    const ins = e.insight;
    const transfer: Transfer = s.medium || s.productId || ins?.kind === "exception" || ((fact || e.review) && s.level === "campaign") ? "local" : s.level === "brand" ? "portable" : "translate";
    applied.push({ id: "m-" + e.id, dimension: ins && ins.dimension in dimensions ? ins.dimension as Dimension : aspectDimension[e.aspect],
      layer: s.level === "brand" && !s.productId ? "brand" : "context",
      strength: e.review ? "lean" : ins ? ins.strength ?? (ins.kind === "fixed-value" ? "fixed" : ins.kind === "exception" ? "option" : "lean") : fact ? fact.strength ?? "option" : "strong", transfer,
      significance: e.review ? "supporting" : ins ? ins.significance ?? "supporting" : fact?.significance ?? "core",
      significanceReason: fact || ins ? e.why : "Von einem Menschen freigegeben.",
      // Approval permits reuse. It does not increase the certainty of an observation.
      confidence: ins?.confidence ?? "high",
      ...(ins ? { insight: {
        kind: ins.kind, subject: ins.subject, role: ins.role, contexts: ins.contexts, relation: ins.relation,
        basis: ins.basis, confidence: ins.confidence, frequency: ins.frequency, roleConsistency: ins.roleConsistency,
      } } : {}),
      ...(fact ? {frequency:fact.frequency.observed+" von "+fact.frequency.measured+" gemessenen Beispielen",
        learning:fact} : {}),
      ...(ins?.frequency ? {frequency:ins.frequency.observed+" von "+ins.frequency.measured+" Beispielen im Onboarding"} : {}),
      statement: e.proposal, rationale: e.why + (e.mode === "explore" ? " Stammt aus einer experimentellen Richtung und wurde danach freigegeben." : ""),
      latitude: transfer === "translate" ? "Aus einem früheren Auftrag. Für dieses Medium sinngemäß übertragen." : undefined,
      ...(e.review ? { review:e.review } : {}),
      evidence: [{ kind: "memory", ref: e.id, note: (fact ? fact.source+" · "+fact.locator : ins?.evidence[0] ? ins.evidence[0].source+" · "+ins.evidence[0].locator : e.designId) + " v" + e.version }] });
  }
  // Spezifischer vor allgemein.
  const level = (d: Decision) => (d.layer === "context" ? 0 : 1);
  applied.sort((a, z) => level(a) - level(z));
  return { applied, skipped, matched };
}
