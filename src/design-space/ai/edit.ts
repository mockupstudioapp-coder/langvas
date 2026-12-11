import { z } from "zod";
import { findAsset, listAssets, type BrandKit } from "@/contract/brand-kit";
import { contentChange, layerChange, type Change, type LayerPatch } from "@/contract/changes";
import { textOf, type Design, type Layer, type Page } from "@/contract/design";
import { imageGroup } from "@/design-space/image-ops";
import { kitSummary } from "@/pipeline/prompts";
import type { ChatMessage } from "@/pipeline/providers";

/**
 * KI-Edits im Design Space: Die KI schlägt Änderungen pro Ebene vor, der Server
 * prüft sie gegen Design System und Schutzregeln und baut daraus normale `Change`s.
 * Der Editor bucht sie als einen Verlaufseintrag (Quelle „KI“), einzeln rückgängig.
 */

const n = <T extends z.ZodTypeAny>(t: T) => t.nullable();

export const LayerOpSchema = z.object({
  pageId: z.string(),
  layerId: z.string(),
  x: n(z.number()),
  y: n(z.number()),
  w: n(z.number()),
  h: n(z.number()),
  hidden: n(z.boolean()),
  color: n(z.string()).describe("Textfarbe, Logo-Farbe oder Füllung einer Form; im Design System nur Tokens wie brand.accent"),
  background: n(z.string()).describe("Hintergrund einer Text-Pille, Token"),
  size: n(z.number()),
  weight: n(z.number()),
  uppercase: n(z.boolean()),
  align: n(z.enum(["left", "center", "right"])),
  assetId: n(z.string()).describe("nur für Bild-Ebenen: freigegebenes Asset aus dem Design System"),
});

export const ContentOpSchema = z.object({ contentId: z.string(), value: z.string() });

export const EditOutputSchema = z.object({
  label: z.string().describe("Kurzer Verlaufseintrag, z. B. „Headline größer“"),
  summary: z.string().describe("Ein Satz an die Person: was geändert wurde"),
  pageBackground: z.array(z.object({ pageId: z.string(), color: z.string() })),
  layerOps: z.array(LayerOpSchema),
  contentOps: z.array(ContentOpSchema),
  declined: z.array(z.string()).describe("Was nicht geht und warum, in einem Satz je Punkt"),
});
export type EditOutput = z.infer<typeof EditOutputSchema>;

export interface EditRequest {
  instruction: string;
  /** Ausgewählte Ebene (Kontext für „das hier“). */
  selection?: { pageId: string; layerId: string } | null;
  /** Explizit erlaubt, geschützte Fakten zu ändern (nur wenn die Person es ausdrücklich will). */
  allowFacts?: boolean;
}

export interface EditResult {
  label: string;
  summary: string;
  changes: Change[];
  declined: string[];
}

function describeLayer(design: Design, page: Page, l: Layer): string {
  const box = `x${Math.round(l.x)} y${Math.round(l.y)} w${Math.round(l.w)} h${Math.round(l.h)}${l.hidden ? " ausgeblendet" : ""}${l.pinned ? " fixiert" : ""}`;
  switch (l.type) {
    case "text": {
      const f = design.content[l.contentRef];
      const s = l.style;
      return `- ${l.id} Text „${textOf(design, l).replaceAll("­", "")}“ (Inhalt ${l.contentRef}${f?.protected ? ", GESCHÜTZT" : ""}${l.override !== null ? ", nur hier" : ""}) ${box} size${s.size} weight${s.weight} color ${s.color}${s.background ? ` background ${s.background}` : ""}`;
    }
    case "shape":
      return `- ${l.id} Form ${l.shape} ${box} fill ${l.fill ?? "-"}`;
    case "logo":
      return `- ${l.id} Logo ${box} color ${l.color}`;
    case "image":
      return `- ${l.id} Bild ${l.assetRef ?? (l.src ? "eigenes Bild" : "leer")} ${box}`;
  }
}

export function editMessages(design: Design, kit: BrandKit, req: EditRequest): ChatMessage[] {
  const pages = design.pages
    .map((p) => `Seite ${p.id} (${p.name}, ${p.width}×${p.height} ${p.unit}, Hintergrund ${p.background}${p.safeZone ? `, Safe Zone oben ${p.safeZone.top} unten ${p.safeZone.bottom}` : ""}):\n${p.layers.map((l) => describeLayer(design, p, l)).join("\n")}`)
    .join("\n\n");
  const content = Object.values(design.content).map((f) => `- ${f.id} (${f.label})${f.protected ? " GESCHÜTZT" : ""}: ${f.value.replaceAll("­", "")}`).join("\n");
  return [
    {
      role: "system",
      content: [
        "Du bearbeitest ein bestehendes Design auf Zuruf. Ändere nur, worum gebeten wird, so wenig wie möglich.",
        "Texte sind geteilt: Eine Änderung in contentOps gilt in allen Formaten. Geschützte Inhalte (Fakten) änderst du nie, außer die Person sagt ausdrücklich, dass sich der Fakt geändert hat; sonst trägst du es in declined ein.",
        "Layout ist pro Seite: Gilt eine Bitte für alle Formate (z. B. „Headline größer“), gib für jede Seite eine eigene Operation.",
        "Halte Safe Zone und Seitenränder ein. Farben nur aus dem Design System (Tokens wie brand.accent). Bilder nur aus freigegebenen Assets mit Bild; eine ausgeblendete leere Bild-Ebene kannst du mit assetId füllen und hidden=false setzen.",
        "Was nicht geht (z. B. Farbe außerhalb des Systems, nicht freigegebenes Asset), trägst du in declined ein, mit kurzem Grund und einer Alternative aus dem System.",
        "Felder, die du nicht änderst, sind null.",
        "",
        kitSummary(kit),
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        `Design „${design.title}“`,
        "",
        `Inhalte:\n${content}`,
        "",
        pages,
        "",
        req.selection ? `Ausgewählt: ${req.selection.layerId} auf ${req.selection.pageId}` : "Nichts ausgewählt.",
        "",
        `Bitte: ${req.instruction}`,
      ].join("\n"),
    },
  ];
}

function colorOk(kit: BrandKit, c: string): boolean {
  if (c.startsWith("brand.")) return c.slice(6) in kit.colors;
  return !kit.isDesignSystem && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(c);
}

/** Prüft die Vorschläge und baut daraus Changes. Alles Unzulässige landet in `declined`. */
export function toChanges(design: Design, kit: BrandKit, out: EditOutput, req: EditRequest): EditResult {
  const changes: Change[] = [];
  const declined = [...out.declined];
  const swaps: { pageId: string; layerId: string; src: string; assetRef: string; alt: string }[] = [];

  for (const op of out.contentOps) {
    const field = design.content[op.contentId];
    if (!field) {
      declined.push(`Inhalt ${op.contentId} gibt es nicht.`);
      continue;
    }
    if (field.protected && !req.allowFacts) {
      declined.push(`${field.label} ist ein geschützter Fakt und bleibt unverändert. Ändere ihn direkt im Text, wenn er sich wirklich geändert hat.`);
      continue;
    }
    if (op.value !== field.value) changes.push(contentChange(design, op.contentId, { value: op.value }));
  }

  for (const bg of out.pageBackground) {
    const page = design.pages.find((p) => p.id === bg.pageId);
    if (!page) continue;
    if (!colorOk(kit, bg.color)) {
      declined.push(`Hintergrund ${bg.color} ist nicht im Design System.`);
      continue;
    }
    if (bg.color !== page.background) changes.push({ kind: "page", pageId: page.id, before: { background: page.background }, after: { background: bg.color } });
  }

  for (const op of out.layerOps) {
    const page = design.pages.find((p) => p.id === op.pageId);
    const layer = page?.layers.find((l) => l.id === op.layerId);
    if (!page || !layer) {
      declined.push(`Ebene ${op.layerId} gibt es auf ${op.pageId} nicht.`);
      continue;
    }
    const patch: LayerPatch = {};
    for (const k of ["x", "y", "w", "h"] as const) {
      const v = op[k];
      if (v !== null && Number.isFinite(v) && (k === "x" || k === "y" || v > 0)) patch[k] = Math.round(v * 10) / 10;
    }
    if (op.hidden === false && layer.type === "logo" && !kit.logo.wordmark) declined.push("Ohne Design System gibt es kein Logo. Über „Marke anwenden“ kommt das Logo dazu.");
    else if (op.hidden !== null) patch.hidden = op.hidden;

    if (op.assetId !== null) {
      const asset = findAsset(kit, op.assetId);
      if (layer.type !== "image") declined.push(`${layer.name}: Bilder gehen nur in Bild-Ebenen.`);
      else if (!asset) declined.push(`Asset ${op.assetId} gibt es im Design System nicht.`);
      else if (asset.approval !== "approved") declined.push(`${asset.name} ist noch nicht freigegeben.`);
      else if (!asset.src) declined.push(`${asset.name} hat noch kein Bild.`);
      else {
        Object.assign(patch, { src: asset.src, assetRef: asset.id, alt: asset.name, crop: null });
        swaps.push({ pageId: page.id, layerId: layer.id, src: asset.src, assetRef: asset.id, alt: asset.name });
      }
    }

    const colorFields: [keyof typeof op, string][] = [["color", "Farbe"], ["background", "Hintergrund"]];
    for (const [k, label] of colorFields) {
      const c = op[k] as string | null;
      if (c !== null && !colorOk(kit, c)) {
        declined.push(`${label} ${c} ist nicht im Design System${kit.isDesignSystem ? `. Erlaubt: ${Object.keys(kit.colors).map((x) => `brand.${x}`).join(", ")}` : ""}.`);
        (op as Record<string, unknown>)[k] = null;
      }
    }

    if (layer.type === "text") {
      const style = { ...layer.style };
      let touched = false;
      if (op.color !== null) (style.color = op.color), (touched = true);
      if (op.background !== null) (style.background = op.background), (touched = true);
      if (op.size !== null && op.size > 0) (style.size = Math.round(op.size * 10) / 10), (touched = true);
      if (op.weight !== null) (style.weight = Math.min(900, Math.max(100, Math.round(op.weight / 100) * 100))), (touched = true);
      if (op.uppercase !== null) (style.uppercase = op.uppercase), (touched = true);
      if (op.align !== null) (style.align = op.align), (touched = true);
      if (touched) patch.style = style;
    } else if (layer.type === "shape" && op.color !== null) patch.fill = op.color;
    else if (layer.type === "logo" && op.color !== null) patch.color = op.color;

    if (Object.keys(patch).length) {
      // Bewusst angepasst: Position und Größe bleiben bei späteren Auto-Fixes stehen
      if ("x" in patch || "y" in patch || "w" in patch || "h" in patch) patch.pinned = true;
      changes.push(layerChange(design, page.id, layer.id, patch));
    }
  }

  // Bild tauschen gilt für alle Formate (wie geteilter Text): fehlende Seiten im selben Schritt nachziehen
  const touched = new Set(changes.flatMap((c) => (c.kind === "layer" && "src" in c.after ? [`${c.pageId}/${c.layerId}`] : [])));
  for (const sw of swaps) {
    for (const g of imageGroup(design, sw.pageId, sw.layerId)) {
      const key = `${g.pageId}/${g.layer.id}`;
      if (touched.has(key)) continue;
      touched.add(key);
      changes.push(layerChange(design, g.pageId, g.layer.id, { src: sw.src, assetRef: sw.assetRef, alt: sw.alt, crop: null, hidden: false }));
    }
  }

  return { label: out.label || "KI-Änderung", summary: out.summary, changes, declined };
}

/** Ohne FAL-Key: kleine regelbasierte Variante, damit die Oberfläche testbar bleibt. */
export function mockEdit(design: Design, kit: BrandKit, req: EditRequest): EditOutput {
  const t = req.instruction.toLowerCase();
  const out: EditOutput = { label: "KI-Änderung (Test)", summary: "", pageBackground: [], layerOps: [], contentOps: [], declined: [] };
  const empty = { x: null, y: null, w: null, h: null, hidden: null, color: null, background: null, size: null, weight: null, uppercase: null, align: null, assetId: null };
  if (/gr(ö|oe)(ß|ss)er|bigger/.test(t)) {
    for (const p of design.pages) {
      const l = p.layers.find((x) => x.id.endsWith("-headline"));
      if (l?.type === "text") out.layerOps.push({ ...empty, pageId: p.id, layerId: l.id, size: l.style.size * 1.1 });
    }
    out.label = "Headline größer";
    out.summary = "Die Headline ist in allen Formaten etwas größer.";
  }
  if (/becher|thermobecher/.test(t)) {
    const asset = listAssets(kit).find((a) => a.kind === "product-variant" && a.approval === "approved" && a.src);
    for (const p of design.pages) {
      const l = p.layers.find((x) => x.type === "image");
      if (l && asset) out.layerOps.push({ ...empty, pageId: p.id, layerId: l.id, hidden: false, assetId: asset.id });
    }
    out.label = asset ? asset.name : out.label;
    out.summary = asset ? `${asset.name} ist jetzt auf jeder Seite.` : "Für den Thermobecher gibt es noch kein freigegebenes Bild.";
  }
  if (/blau|blue/.test(t)) {
    for (const p of design.pages) out.pageBackground.push({ pageId: p.id, color: "brand.primary" });
    out.label = "Hintergrund Blau";
    out.summary = "Der Hintergrund ist jetzt Blau.";
  }
  if (/orange|comic/.test(t)) out.declined.push("Orange und Comic-Schrift sind nicht im Design System. Ich bleibe bei Navy, Blau und Lime.");
  if (!out.layerOps.length && !out.declined.length) out.summary = "Testmodus ohne FAL-Key: versteht nur „größer“, „blau“, „Thermobecher“ und Farbwünsche.";
  return out;
}
