import type { ContentField, Design, Layer, Page } from "@/contract/design";

/**
 * Änderungen am Design laufen immer über `Change`s. Jede Bearbeitung (Hand, KI,
 * Auto-Fix) wird als HistoryEntry mit Vorher/Nachher pro Feld gespeichert. Dadurch
 * lässt sich jeder Schritt einzeln rückgängig machen, ohne spätere Schritte zu verlieren.
 */
export type LayerPatch = Partial<Omit<Layer, "id" | "type">> & Record<string, unknown>;

export type Change =
  | { kind: "layer"; pageId: string; layerId: string; before: LayerPatch; after: LayerPatch }
  | { kind: "content"; contentId: string; before: Partial<ContentField>; after: Partial<ContentField> }
  | { kind: "page"; pageId: string; before: { background?: string }; after: { background?: string } }
  /** Felder des ganzen Designs, z. B. welches Design System gilt („Marke anwenden“). */
  | { kind: "design"; before: DesignPatch; after: DesignPatch };

/** Felder des ganzen Designs, die eine Änderung setzen kann. */
export type DesignPatch = { brandKit?: string; fonts?: Design["fonts"] };

export type HistorySource = "user" | "ai" | "autofix";

export interface HistoryEntry {
  id: string;
  label: string;
  source: HistorySource;
  at: number;
  changes: Change[];
  undone: boolean;
}

let counter = 0;
export const newId = (prefix: string) => `${prefix}_${Date.now().toString(36)}${(counter++).toString(36)}`;

function clone<T>(v: T): T {
  return structuredClone(v);
}

export function findLayer(design: Design, pageId: string, layerId: string): { page: Page; layer: Layer } {
  const page = design.pages.find((p) => p.id === pageId);
  if (!page) throw new Error(`Seite nicht gefunden: ${pageId}`);
  const layer = page.layers.find((l) => l.id === layerId);
  if (!layer) throw new Error(`Ebene nicht gefunden: ${layerId}`);
  return { page, layer };
}

/** Baut einen Change mit den aktuellen Werten als `before`. */
export function layerChange(design: Design, pageId: string, layerId: string, after: LayerPatch): Change {
  const { layer } = findLayer(design, pageId, layerId);
  const before: LayerPatch = {};
  for (const key of Object.keys(after)) before[key] = clone((layer as Record<string, unknown>)[key]);
  return { kind: "layer", pageId, layerId, before, after: clone(after) };
}

export function contentChange(design: Design, contentId: string, after: Partial<ContentField>): Change {
  const field = design.content[contentId];
  if (!field) throw new Error(`Inhalt nicht gefunden: ${contentId}`);
  const before: Partial<ContentField> = {};
  for (const key of Object.keys(after) as (keyof ContentField)[]) (before as Record<string, unknown>)[key] = field[key];
  return { kind: "content", contentId, before, after: { ...after } };
}

function applyPatch(design: Design, change: Change, which: "before" | "after", only?: Set<string>): void {
  const patch = change[which] as Record<string, unknown>;
  if (change.kind === "layer") {
    const { layer } = findLayer(design, change.pageId, change.layerId);
    for (const [k, v] of Object.entries(patch)) if (!only || only.has(k)) (layer as Record<string, unknown>)[k] = clone(v);
  } else if (change.kind === "design") {
    const d = design as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(patch)) if (!only || only.has(k)) d[k] = clone(v);
  } else if (change.kind === "page") {
    const page = design.pages.find((x) => x.id === change.pageId) as Record<string, unknown> | undefined;
    if (!page) throw new Error(`Seite nicht gefunden: ${change.pageId}`);
    for (const [k, v] of Object.entries(patch)) if (!only || only.has(k)) page[k] = v;
  } else {
    const field = design.content[change.contentId] as Record<string, unknown>;
    for (const [k, v] of Object.entries(patch)) if (!only || only.has(k)) field[k] = v;
  }
}

export function applyChanges(design: Design, changes: Change[]): Design {
  const next = clone(design);
  for (const c of changes) applyPatch(next, c, "after");
  return next;
}

const fieldKey = (c: Change, k: string) =>
  c.kind === "layer" ? `L:${c.pageId}/${c.layerId}.${k}` : c.kind === "page" ? `P:${c.pageId}.${k}` : c.kind === "design" ? `D:${k}` : `C:${c.contentId}.${k}`;
const fieldKeys = (c: Change) => Object.keys(c.after).map((k) => fieldKey(c, k));

export interface UndoResult {
  design: Design;
  history: HistoryEntry[];
  /** Felder, die ein späterer Schritt überschrieben hat und deshalb stehen bleiben. */
  skipped: string[];
}

/**
 * Macht genau einen Verlaufsschritt rückgängig. Felder, die ein späterer (nicht
 * rückgängig gemachter) Schritt erneut geändert hat, bleiben unangetastet:
 * "Spätere Edits bleiben".
 */
export function undoEntry(design: Design, history: HistoryEntry[], entryId: string): UndoResult {
  const idx = history.findIndex((h) => h.id === entryId);
  if (idx < 0) throw new Error(`Verlaufseintrag nicht gefunden: ${entryId}`);
  const entry = history[idx];
  if (entry.undone) return { design, history, skipped: [] };

  const laterTouched = new Set<string>();
  for (const h of history.slice(idx + 1)) if (!h.undone) for (const c of h.changes) fieldKeys(c).forEach((k) => laterTouched.add(k));

  const next = clone(design);
  const skipped: string[] = [];
  for (const c of entry.changes) {
    const allowed = new Set<string>();
    for (const k of Object.keys(c.after)) {
      const key = fieldKey(c, k);
      if (laterTouched.has(key)) skipped.push(key);
      else allowed.add(k);
    }
    applyPatch(next, c, "before", allowed);
  }
  return {
    design: next,
    history: history.map((h) => (h.id === entryId ? { ...h, undone: true } : h)),
    skipped,
  };
}

/** Alle sichtbaren Texte (geteilte Inhalte + "Nur hier"-Overrides) als flache Map. */
export function textSnapshot(design: Design): Map<string, string> {
  const m = new Map<string, string>();
  for (const [id, f] of Object.entries(design.content)) m.set(`content:${id}`, f.value);
  for (const p of design.pages)
    for (const l of p.layers) if (l.type === "text" && l.override !== null) m.set(`override:${p.id}/${l.id}`, l.override);
  return m;
}

/** Liefert die Liste der geänderten Text-Felder. Leer = "Inhalt unverändert". */
export function diffTexts(before: Design, after: Design): string[] {
  const a = textSnapshot(before);
  const b = textSnapshot(after);
  const keys = new Set([...a.keys(), ...b.keys()]);
  return [...keys].filter((k) => a.get(k) !== b.get(k));
}

/** Geschützte Inhalte, die sich geändert haben. */
export function diffProtected(before: Design, after: Design): string[] {
  return Object.keys(before.content).filter(
    (id) => before.content[id].protected && before.content[id].value !== after.content[id]?.value,
  );
}

export class ContentGuardError extends Error {}

/**
 * Wendet Changes an, die keinen Text verändern dürfen (Auto-Fix). Prüft per Diff
 * der Inhaltsfelder und wirft, falls doch Text betroffen wäre.
 */
export function applyTextSafe(design: Design, changes: Change[]): Design {
  const next = applyChanges(design, changes);
  const diff = diffTexts(design, next);
  if (diff.length) throw new ContentGuardError(`Auto-Fix würde Text ändern: ${diff.join(", ")}`);
  return next;
}

/**
 * Wendet Changes einer KI an: Text darf sich ändern, geschützte Texte nie.
 */
export function applyRespectingProtection(design: Design, changes: Change[]): Design {
  const next = applyChanges(design, changes);
  const touched = diffProtected(design, next);
  if (touched.length) throw new ContentGuardError(`Geschützter Text würde geändert: ${touched.join(", ")}`);
  return next;
}
