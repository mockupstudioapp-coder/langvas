"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { PageRenderer } from "@/design-space/renderer/PageRenderer";
import { resolveColor, type BrandKit } from "@/contract/brand-kit";
import { applyChanges, applyTextSafe, ContentGuardError, contentChange, layerChange, newId, type Change, type HistoryEntry } from "@/contract/changes";
import { DesignSchema, isShared, textOf, type Backdrop, type Design, type ImageLayer, type Layer, type Page, type TextLayer } from "@/contract/design";
import { brandChanges, planBrandApply, type BrandChoice } from "@/design-system/apply-brand";
import { getBrandKit, listBrandKits } from "@/design-system/kits";
import { checkFacts } from "@/design-system/lint/facts";
import { lintDesign, type LintIssue, type Measurements } from "@/design-system/lint/lint";
import { validBackdrop, withBackdrops } from "@/design-system/lint/backdrop";
import { measureBackdrop } from "./measure-backdrop";
import { FACT_LABEL, unsupportedFacts, type FactSources } from "@/design-space/briefing/sources";
import { measurePage } from "@/design-space/measure";
import { pageScale } from "./scale";
import { consentedFacts, contentCheck, factsFromDesign } from "@/design-space/review/content-check";
import { BrandCanvas, BrandPanel, BrandSummary, type BrandView } from "./BrandPanel";
import { AddFormat } from "./AddFormat";
import { ExportPanel } from "./ExportPanel";
import type { PrintVersionInput } from "@/design-space/export/print-res";
import { Icon } from "./icons";
import { ImagePanel, ImageToolbar, swapImageChanges, type Crop } from "./ImageTools";
import { cropChange, panCrop, scaleFromCorner } from "@/design-space/image-ops";
import { SYNC_LABEL, useDesignSync, type Snapshot, type SyncStatus } from "./sync";
import { HintCard, layerLabel, OpenSpotCard, SpotMarkers } from "./Review";
import { initialState, reducer, type Selection } from "./store";


type Handle = "move" | "nw" | "ne" | "sw" | "se";
interface DragState {
  pageId: string;
  layerId: string;
  handle: Handle;
  startX: number;
  startY: number;
  scale: number;
  orig: { x: number; y: number; w: number; h: number };
  moved: boolean;
  /** Ausschnitt-Modus (Doppelklick aufs Bild): Ziehen verschiebt das Bild im Rahmen (Pixelmaße des Bildes). */
  pan?: { width: number; height: number };
}

export interface EditorContext {
  briefing: string;
  rationale?: string;
  declined?: string[];
  /** Fakten aus dem Briefing (Router). Ohne Job: die geschützten Inhalte der Ausgangsfassung. */
  facts?: Record<string, string | null>;
  /** Woher die Fakten stammen (Briefing, Dokument oder nicht gefunden). */
  factSources?: FactSources;
  documentName?: string;
  /** Zusammenfassung des Jobs für die erste Nachricht im Assistenten (E3). */
  job?: { rounds: number; fixes: number; score?: number; pass?: boolean };
  /** Was beim Generieren passiert ist, als Chips im Assistenten (Screen C). */
  chips?: { icon: string; text: string }[];
}

/** Varianten desselben Auftrags (Screen C): rechts zur Wahl, die aktive liegt im Canvas. */
export interface VariantNav {
  items: { id: string; label: string; preview?: string; href?: string; active: boolean; state: "running" | "done" | "failed"; note?: string; badge?: string; badgeTitle?: string }[];
  /** Zur Generierungsansicht, um eine weitere Richtung zu erzeugen. */
  moreHref?: string;
}

export function Editor({ seed, context, seedStamp, variants, formatSource }: {
  seed: Design; context?: EditorContext; seedStamp?: number; variants?: VariantNav;
  /** Bild-Design aus „Neues Design“: weitere Formate lassen sich aus diesem Lauf ableiten. */
  formatSource?: string;
}) {
  const [state, dispatch] = useReducer(reducer, seed, (d) => initialState(d));
  const kit = useMemo(() => getBrandKit(state.design.brandKit), [state.design.brandKit]);
  const facts = useMemo(() => context?.facts ?? factsFromDesign(seed), [context?.facts, seed]);
  const [zoom, setZoom] = useState(1);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [dragDelta, setDragDelta] = useState<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const [measurements, setMeasurements] = useState<Measurements>({});
  const [fontsReady, setFontsReady] = useState(false);
  const pageEls = useRef<Record<string, HTMLDivElement | null>>({});
  // Marke anwenden (Screen I): Vorschau, bis die Person übernimmt
  const [brand, setBrand] = useState<{ toKitId: string | null; view: BrandView; choice: BrandChoice } | null>(null);

  // --- Laden / Speichern: sofort im Browser, mit Datenbank auch auf dem Server ---
  const snapshot = useMemo(() => ({ design: state.design, history: state.history, dismissed: state.dismissed }), [state.design, state.history, state.dismissed]);
  const onLoadSnapshot = useCallback((s: Snapshot) => dispatch({ type: "load", design: s.design, history: s.history, dismissed: s.dismissed }), []);
  const store = useDesignSync({ id: seed.id, snapshot, sync: seed.id.startsWith("job_"), onLoad: onLoadSnapshot, seedStamp });
  const hydrated = store.hydrated;
  useEffect(() => {
    document.fonts.ready.then(() => setFontsReady(true));
  }, []);
  const history = state.history;

  // --- Live-Vorschau beim Ziehen ---
  const dragChange: Change | null = useMemo(() => {
    if (!drag || !drag.moved) return null;
    const { dx, dy } = dragDelta;
    const o = drag.orig;
    let { x, y, w, h } = o;
    // Achtung: „move“ enthält ein „e“. Verschieben darf nie die Breite ändern (das hat Bilder beim Ziehen neu gecroppt).
    const corner = drag.handle === "move" ? "" : drag.handle;
    if (drag.handle === "move") { x += dx; y += dy; }
    if (corner.includes("e")) w = Math.max(4, o.w + dx);
    if (corner.includes("s")) h = Math.max(4, o.h + dy);
    if (corner.includes("w")) { x = o.x + Math.min(dx, o.w - 4); w = o.w - Math.min(dx, o.w - 4); }
    if (corner.includes("n")) { y = o.y + Math.min(dy, o.h - 4); h = o.h - Math.min(dy, o.h - 4); }
    const r = (n: number) => Math.round(n * 10) / 10;
    const layer = findLayer(state.design, drag.pageId, drag.layerId);
    if (drag.pan && layer.type === "image") return cropChange(state.design, drag.pageId, drag.layerId, panCrop(layer, drag.pan, dx, dy));
    // Bilder skalieren gleichmäßig an der Ecke: Seitenverhältnis bleibt, also bleibt auch der Ausschnitt
    if (layer.type === "image" && drag.handle !== "move") ({ x, y, w, h } = scaleFromCorner(o, drag.handle, dx, dy));
    return layerChange(state.design, drag.pageId, drag.layerId, { x: r(x), y: r(y), w: r(w), h: r(h), pinned: true });
  }, [drag, dragDelta, state.design]);

  // Vorschau beim Zuschneiden (erst beim Loslassen ein Verlaufsschritt)
  const [cropPreview, setCropPreview] = useState<{ pageId: string; layerId: string; crop: Crop } | null>(null);
  // Doppelklick aufs Bild: Ziehen verschiebt das Bild im Rahmen (wie in Canva), sonst bewegt Ziehen das Bild frei
  const [panMode, setPanMode] = useState<{ pageId: string; layerId: string } | null>(null);
  useEffect(() => {
    if (panMode && (state.selection?.layerId !== panMode.layerId || state.selection?.pageId !== panMode.pageId)) setPanMode(null);
  }, [state.selection, panMode]);
  const [imagePanel, setImagePanel] = useState(false);
  const imageTarget = useMemo(() => {
    const sel = state.selection;
    const l = sel && state.design.pages.find((p) => p.id === sel.pageId)?.layers.find((x) => x.id === sel.layerId);
    return l && l.type === "image" ? sel : null;
  }, [state.selection, state.design]);
  const design = useMemo(() => {
    const preview = [dragChange, cropPreview && cropChange(state.design, cropPreview.pageId, cropPreview.layerId, cropPreview.crop)].filter((c): c is Change => !!c);
    return preview.length ? applyChanges(state.design, preview) : state.design;
  }, [state.design, dragChange, cropPreview]);

  useEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent) => {
      const dx = (e.clientX - drag.startX) / drag.scale;
      const dy = (e.clientY - drag.startY) / drag.scale;
      if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 3) return;
      if (!drag.moved) setDrag({ ...drag, moved: true });
      setDragDelta({ dx, dy });
    };
    const up = () => {
      if (drag.moved && dragChange) {
        const layer = design.pages.find((p) => p.id === drag.pageId)!.layers.find((l) => l.id === drag.layerId)!;
        // `before` muss gegen den gespeicherten Stand gebildet werden, nicht gegen die Vorschau.
        const change = layerChange(state.design, drag.pageId, drag.layerId, dragChange.after);
        dispatch({
          type: "commit",
          label: drag.pan ? `${layer.name}: Ausschnitt verschoben` : drag.handle === "move" ? `${layer.name} verschoben` : `${layer.name} skaliert`,
          changes: [change],
        });
      }
      setDrag(null);
      setDragDelta({ dx: 0, dy: 0 });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [drag, dragChange, design, state.design]);

  // --- Messen + Prüfen (gleiche Engine wie Export) ---
  useLayoutEffect(() => {
    if (!fontsReady || drag) return;
    const m: Measurements = {};
    for (const page of state.design.pages) {
      const el = pageEls.current[page.id];
      if (el) m[page.id] = measurePage(el, page, pageScale(page, zoom));
    }
    setMeasurements(m);
  }, [state.design, zoom, fontsReady, drag]);

  // Kontrast am Bild hinter dem Text: Bilder ohne (gültiges) Helligkeitsraster hier vermessen
  const [backdrops, setBackdrops] = useState<Record<string, Backdrop>>({});
  const backdropPending = useRef(new Set<string>());
  useEffect(() => {
    for (const p of state.design.pages)
      for (const l of p.layers) {
        if (l.type !== "image" || validBackdrop(l) || backdrops[l.src] || backdropPending.current.has(l.src)) continue;
        backdropPending.current.add(l.src);
        void measureBackdrop(l.src).then((b) => b && setBackdrops((prev) => ({ ...prev, [b.src]: b })));
      }
  }, [state.design, backdrops]);
  const checked = useMemo(() => withBackdrops(state.design, backdrops), [state.design, backdrops]);

  // Fakten, die die Person selbst geändert hat, gelten als ihre Entscheidung (Hinweis statt Block)
  const consent = useMemo(() => consentedFacts(seed, state.design, state.history, facts), [seed, state.design, state.history, facts]);
  // Prüfen wie in der Pipeline: Regeln des Design Systems plus Fakten aus dem Briefing
  const issues = useMemo(
    () => [...checkFacts(state.design, consent.facts), ...consent.hints, ...lintDesign(checked, kit, measurements)].filter((i) => !state.dismissed.includes(i.key)),
    [state.design, checked, kit, measurements, state.dismissed, consent],
  );
  // Der Archetyp hilft weiter: Nach einer Textänderung zieht das Layout nach (Rahmen breiter
  // oder höher, Folgendes rückt nach), im selben Verlaufsschritt. Bewusst Platziertes bleibt.
  const sessionStart = useRef(Date.now());
  const flowChecked = useRef(new Set<string>());
  useEffect(() => {
    if (drag || state.editing || !fontsReady) return;
    const last = state.history[state.history.length - 1];
    if (!last || last.undone || last.at < sessionStart.current || flowChecked.current.has(last.id)) return;
    flowChecked.current.add(last.id);
    const contents = new Set(last.changes.flatMap((c) => (c.kind === "content" && "value" in c.after ? [c.contentId] : [])));
    const layers = new Set(last.changes.flatMap((c) => (c.kind === "layer" && "override" in c.after ? [`${c.pageId}/${c.layerId}`] : [])));
    if (!contents.size && !layers.size) return;
    const touched = (i: LintIssue) => {
      const l = state.design.pages.find((p) => p.id === i.pageId)?.layers.find((x) => x.id === i.layerId);
      return !!l && l.type === "text" && (layers.has(`${i.pageId}/${l.id}`) || (l.override === null && contents.has(l.contentRef)));
    };
    const follow = issues.filter((i) => i.ruleId === "text-overflow" && i.fix?.follows && touched(i));
    if (!follow.length) return;
    const pageName = (id: string) => state.design.pages.find((p) => p.id === id)?.name.replace("Instagram ", "") ?? id;
    dispatch({ type: "amend", id: last.id, note: "Layout rückt nach", changes: follow.flatMap((i) => i.fix!.changes) });
    dispatch({ type: "toast", message: `Layout nachgezogen: ${follow.map((i) => `${i.fix!.label} (${pageName(i.pageId)})`).join(" · ")}` });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measurements]);

  const openSpots = useMemo(() => issues.filter((i) => i.severity === "block").map((issue, idx) => ({ n: idx + 1, issue })), [issues]);
  const hints = useMemo(() => issues.filter((i) => i.severity === "hint"), [issues]);
  const content = useMemo(() => contentCheck(seed, state.design, consent.facts), [seed, state.design, consent.facts]);

  // --- Marke anwenden ---
  const dsKits = useMemo(() => listBrandKits().filter((k) => k.isDesignSystem && k.id !== state.design.brandKit), [state.design.brandKit]);
  const allGroups = { colors: true, logo: true };
  const openBrand = () => {
    dispatch({ type: "select", selection: null });
    setBrand({ toKitId: dsKits[0]?.id ?? null, view: "side", choice: { groups: allGroups, keep: [] } });
  };
  const brandPlan = useMemo(() => (brand?.toKitId ? planBrandApply(state.design, getBrandKit(brand.toKitId)) : null), [brand?.toKitId, state.design]);
  const brandResult = useMemo(() => {
    if (!brand || !brandPlan) return null;
    const changes = brandChanges(state.design, brandPlan, brand.choice);
    const after = applyChanges(state.design, changes);
    const afterKit = getBrandKit(after.brandKit);
    const on = changes.length > 0;
    const auto = on ? brandPlan.groups.reduce((n, g) => n + (g.available && brand.choice.groups[g.id] ? g.count : 0), 0) : 0;
    const open = on ? brandPlan.open.filter((o) => !brand.choice.keep.includes(o.key)).length : 0;
    let contentSafe = true;
    try {
      applyTextSafe(state.design, changes);
    } catch {
      contentSafe = false;
    }
    const conflicts = lintDesign(withBackdrops(after, backdrops), afterKit, {}).filter((i) => i.ruleId === "contrast").length;
    const markers = visibleLayerDiff(state.design, kit, after, afterKit, state.activePageId).map((layerId, i) => ({ n: i + 1, layerId }));
    return { changes, after, afterKit, contentSafe, markers, counts: { auto, open, total: auto + open, conflicts } };
  }, [brand, brandPlan, state.design, state.activePageId, kit, backdrops]);
  const applyBrand = () => {
    if (!brandResult?.changes.length || !brandResult.contentSafe || !brandPlan) return;
    dispatch({ type: "commit", label: `Marke angewendet: ${brandPlan.toName}`, changes: brandResult.changes });
    dispatch({ type: "toast", message: `${brandPlan.toName} angewendet. Ein Schritt im Verlauf, mit einem Klick rückgängig.` });
    setBrand(null);
  };

  // --- Tastatur ---
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (state.editing) return;
      // Eingaben (Regler, Textfelder) behalten ihre Tasten
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? "redo" : "undoLast" });
      } else if (e.key === "Escape") dispatch({ type: "select", selection: null });
      else if (state.selection && e.key.startsWith("Arrow")) {
        e.preventDefault();
        const { pageId, layerId } = state.selection;
        const layer = findLayer(state.design, pageId, layerId);
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        dispatch({
          type: "commit",
          label: `${layer.name} verschoben`,
          changes: [layerChange(state.design, pageId, layerId, { x: layer.x + dx, y: layer.y + dy, pinned: true })],
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state.editing, state.selection, state.design]);

  useEffect(() => {
    if (!state.toast) return;
    const t = setTimeout(() => dispatch({ type: "toast", message: null }), 3500);
    return () => clearTimeout(t);
  }, [state.toast]);

  // --- Aktionen ---
  const startDrag = useCallback(
    (page: Page, layer: Layer, handle: Handle, e: React.PointerEvent) => {
      if (state.editing?.layerId === layer.id) return;
      e.stopPropagation();
      e.preventDefault();
      dispatch({ type: "select", selection: { pageId: page.id, layerId: layer.id } });
      // Im Ausschnitt-Modus verschiebt Ziehen das Bild im Rahmen; sonst wandert das Bild frei
      const inCrop = panMode?.pageId === page.id && panMode.layerId === layer.id;
      const img = handle === "move" && inCrop && layer.type === "image" ? (e.currentTarget as HTMLElement).querySelector("img") : null;
      setDrag({
        pan: img && img.naturalWidth > 0 ? { width: img.naturalWidth, height: img.naturalHeight } : undefined,
        pageId: page.id,
        layerId: layer.id,
        handle,
        startX: e.clientX,
        startY: e.clientY,
        scale: pageScale(page, zoom),
        orig: { x: layer.x, y: layer.y, w: layer.w, h: layer.h },
        moved: false,
      });
    },
    [state.editing, zoom, panMode],
  );

  const startEdit = (page: Page, layer: Layer) => {
    if (layer.type !== "text") return;
    const field = state.design.content[layer.contentRef];
    if (layer.override === null && field?.protected) {
      dispatch({ type: "toast", message: `„${field.label}“ ist geschützt. Zum Bearbeiten das Schloss in den Ebenen öffnen.` });
      return;
    }
    dispatch({ type: "edit", selection: { pageId: page.id, layerId: layer.id } });
  };

  const commitText = (page: Page, layer: TextLayer, raw: string) => {
    dispatch({ type: "edit", selection: null });
    // Weiche Trennstriche bleiben erhalten, wenn der sichtbare Text gleich ist.
    const current = textOf(state.design, layer);
    if (raw === current || raw === current.replaceAll("­", "")) return;
    if (layer.override !== null) {
      dispatch({ type: "commit", label: `${layer.name} (nur hier) geändert`, changes: [layerChange(state.design, page.id, layer.id, { override: raw })] });
    } else {
      dispatch({ type: "commit", label: `Text „${layer.name}“ geändert`, changes: [contentChange(state.design, layer.contentRef, { value: raw })] });
    }
  };

  const acceptProposal = (issue: LintIssue) => {
    if (!issue.proposal) return;
    const where = layerLabel(state.design, issue);
    // Text ändert sich nur hier und nur mit Zustimmung: eigener Verlaufseintrag, einzeln rückgängig
    dispatch({ type: "commit", label: `${where.layer} gekürzt (nur ${where.page}), mit deiner Zustimmung`, changes: issue.proposal.changes });
  };

  const applyFix = (issue: LintIssue) => {
    if (!issue.fix) return;
    try {
      // Auto-Fix darf nie Text ändern: per Diff der Inhaltsfelder abgesichert.
      applyTextSafe(state.design, issue.fix.changes);
      dispatch({ type: "commit", label: `Fix: ${issue.fix.label}`, source: "autofix", changes: issue.fix.changes });
    } catch (err) {
      dispatch({ type: "toast", message: err instanceof ContentGuardError ? err.message : "Fix fehlgeschlagen" });
    }
  };

  const addText = () => {
    const page = state.design.pages.find((p) => p.id === state.activePageId)!;
    const id = newId("t");
    const contentId = newId("c");
    const size = page.unit === "pt" ? 18 : 48;
    const next = structuredClone(state.design);
    next.content[contentId] = { id: contentId, label: "Neuer Text", value: "Neuer Text", protected: false };
    const p = next.pages.find((pp) => pp.id === page.id)!;
    p.layers.push({
      id, name: "Neuer Text", type: "text", contentRef: contentId, override: null,
      x: page.width * 0.1, y: page.height * 0.45, w: page.width * 0.6, h: size * 1.4,
      rotation: 0, hidden: false, pinned: false,
      style: { font: "body", size, weight: 600, lineHeight: 1.2, letterSpacing: 0, color: "brand.white", align: "left", uppercase: false, paddingX: 0, paddingY: 0, radius: 0, verticalAlign: "top" },
    });
    dispatch({ type: "replaceDesign", design: next, selection: { pageId: page.id, layerId: id } });
  };

  const sel = state.selection ? findLayerSafe(design, state.selection) : null;
  const focusIssue = (i: LintIssue) => {
    const page = state.design.pages.find((p) => p.id === i.pageId);
    if (page?.layers.some((l) => l.id === i.layerId)) dispatch({ type: "select", selection: { pageId: i.pageId, layerId: i.layerId } });
  };

  return (
    <div className="lv-app">
      <AssistantPanel
        context={context}
        kit={kit}
        openSpots={openSpots}
        hints={hints}
        design={state.design}
        selection={state.selection}
        onAiEdit={(label, changes) => dispatch({ type: "commit", label, source: "ai", changes })}
        onAccept={acceptProposal}
        onFix={applyFix}
        onDismiss={(k) => dispatch({ type: "dismiss", key: k })}
        onFocus={focusIssue}
        extra={brand && brandPlan && brandResult ? (
          <BrandSummary
            plan={brandPlan}
            contentSafe={brandResult.contentSafe}
            onAll={() => setBrand({ ...brand, choice: { groups: allGroups, keep: [] } })}
            onColorsOnly={() => setBrand({ ...brand, choice: { groups: { colors: true, logo: false }, keep: brandPlan.open.map((o) => o.key) } })}
            onClose={() => setBrand(null)}
          />
        ) : null}
      />

      <div className="lv-main">
        <TopBar
          design={state.design}
          kit={kit}
          openSpots={openSpots.map((s) => s.n)}
          hints={hints.length}
          measurements={measurements}
          content={content}
          activePage={state.design.pages.find((p) => p.id === state.activePageId)!}
          onBrand={openBrand}
          canUndo={history.some((h) => !h.undone)}
          canRedo={state.redoStack.length > 0}
          onUndo={() => dispatch({ type: "undoLast" })}
          onRedo={() => dispatch({ type: "redo" })}
          onReset={() => {
            store.clearLocal();
            dispatch({ type: "reset", design: seed });
          }}
          sync={store.status}
          onPrintVersions={(versions) => dispatch({ type: "printVersions", versions })}
        />

        <div className={`lv-workspace ${brand ? "is-brand" : ""}`}>
          <ToolRail onAddText={addText} onBrand={() => (brand ? setBrand(null) : openBrand())} brandActive={!!brand} onImages={() => setImagePanel((v) => !v)} imagesActive={imagePanel} />

          {brand && brandResult && (
            <div className="lv-canvas">
              <BrandCanvas
                before={state.design}
                beforeKit={kit}
                after={brandResult.after}
                afterKit={brandResult.afterKit}
                page={state.design.pages.find((p) => p.id === state.activePageId)!}
                scale={pageScale(state.design.pages.find((p) => p.id === state.activePageId)!, zoom)}
                view={brand.view}
                onView={(view) => setBrand({ ...brand, view })}
                markers={brandResult.markers}
              />
            </div>
          )}
          <div className="lv-canvas" style={brand && brandResult ? { display: "none" } : undefined} onPointerDown={() => dispatch({ type: "select", selection: null })}>
            {imagePanel && (
              <ImagePanel
                design={state.design}
                kit={kit}
                target={imageTarget}
                onClose={() => setImagePanel(false)}
                onSwap={(img, label) => {
                  const t = imageTarget ?? defaultImageTarget(state.design, state.activePageId);
                  if (!t) return dispatch({ type: "toast", message: "Dieses Design hat keinen Bildplatz." });
                  dispatch({ type: "commit", label: `Bild getauscht: ${label}`, changes: swapImageChanges(state.design, t.pageId, t.layerId, img) });
                  dispatch({ type: "select", selection: t });
                  setImagePanel(false);
                }}
              />
            )}
            {store.conflict && (
              <div className="lv-sync-conflict" onPointerDown={(e) => e.stopPropagation()}>
                <div className="lv-issue-title"><Icon name="alert" size={15} /> Dieses Design wurde woanders geändert</div>
                <div className="lv-issue-detail">
                  In einem anderen Tab oder auf einem anderen Gerät wurde um {new Date(store.conflict.updatedAt).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })} Uhr eine neuere Fassung gespeichert ({steps(store.conflict.history)} im Verlauf). Diese Fassung hier hat {steps(history)}.
                </div>
                <div className="lv-issue-actions">
                  <button className="lv-btn" onClick={() => store.resolve("server")}>Neuere Fassung laden</button>
                  <button className="lv-btn" onClick={() => store.resolve("mine")}>Meine Fassung behalten</button>
                </div>
              </div>
            )}
            <div className="lv-pages">
              {design.pages.map((page) => {
                const scale = pageScale(page, zoom);
                const pageIssues = issues.filter((i) => i.pageId === page.id);
                const pageSpots = openSpots.filter((s) => s.issue.pageId === page.id);
                const selected = sel && state.selection?.pageId === page.id ? sel : null;
                return (
                  <div key={page.id} className="lv-page-col" onPointerDown={(e) => e.stopPropagation()}>
                    <div className="lv-page-label">
                      {page.name}
                      {selected ? " · ausgewählt" : ""}
                    </div>
                    <div className={`lv-page-frame ${state.activePageId === page.id ? "is-active" : ""}`} onPointerDown={() => { dispatch({ type: "select", selection: null }); dispatch({ type: "activatePage", pageId: page.id }); }}>
                      <PageRenderer
                        design={design}
                        kit={kit}
                        page={page}
                        scale={scale}
                        mode="edit"
                        pageRef={(el) => { pageEls.current[page.id] = el; }}
                        editingLayerId={state.editing?.pageId === page.id ? state.editing.layerId : null}
                        onLayerPointerDown={(layer, e) => startDrag(page, layer, "move", e)}
                        onLayerDoubleClick={(layer) => {
                          if (layer.type !== "image") return startEdit(page, layer);
                          dispatch({ type: "select", selection: { pageId: page.id, layerId: layer.id } });
                          setPanMode((m) => (m?.layerId === layer.id && m.pageId === page.id ? null : { pageId: page.id, layerId: layer.id }));
                        }}
                        onTextCommit={(layer, text) => commitText(page, layer, text)}
                        onTextCancel={() => dispatch({ type: "edit", selection: null })}
                        overlay={
                          <>
                            {page.safeZone && (state.activePageId === page.id || pageIssues.some((i) => i.ruleId === "safe-zone")) && (
                              <div
                                className="lv-safezone"
                                style={{
                                  left: page.safeZone.left,
                                  top: page.safeZone.top,
                                  width: page.width - page.safeZone.left - page.safeZone.right,
                                  height: page.height - page.safeZone.top - page.safeZone.bottom,
                                  borderWidth: 2 / scale,
                                }}
                              />
                            )}
                            <SpotMarkers spots={openSpots} design={design} pageId={page.id} scale={scale} />
                            {selected && (
                              <SelectionBox
                                layer={selected.layer}
                                scale={scale}
                                cropMode={panMode?.pageId === page.id && panMode.layerId === selected.layer.id}
                                onHandle={(h, e) => startDrag(page, selected.layer, h, e)}
                              />
                            )}
                          </>
                        }
                      />
                      {selected && selected.layer.type === "text" && !state.editing && (
                        <TextToolbar
                          design={state.design}
                          page={page}
                          layer={selected.layer as TextLayer}
                          scale={scale}
                          history={history}
                          onCommit={(label, changes) => dispatch({ type: "commit", label, changes })}
                          onUndoEntry={(id) => dispatch({ type: "undoEntry", id })}
                        />
                      )}
                      {selected && selected.layer.type === "image" && !drag && (
                        <ImageToolbar
                          key={selected.layer.id}
                          design={state.design}
                          page={page}
                          layer={findLayer(state.design, page.id, selected.layer.id) as ImageLayer}
                          scale={scale}
                          history={history}
                          onCommit={(label, changes) => dispatch({ type: "commit", label, changes })}
                          onUndoEntry={(id) => dispatch({ type: "undoEntry", id })}
                          onPreview={(crop) => setCropPreview(crop ? { pageId: page.id, layerId: selected.layer.id, crop } : null)}
                          onOpenImages={() => setImagePanel(true)}
                          cropping={panMode?.pageId === page.id && panMode.layerId === selected.layer.id}
                          onCropping={(on) => setPanMode(on ? { pageId: page.id, layerId: selected.layer.id } : null)}
                        />
                      )}
                    </div>
                    {pageSpots.slice(0, 2).map(({ n, issue }) => (
                      <OpenSpotCard key={issue.key} n={n} issue={issue} design={state.design} compact onAccept={() => acceptProposal(issue)} onFix={() => applyFix(issue)} onDismiss={() => dispatch({ type: "dismiss", key: issue.key })} onFocus={() => focusIssue(issue)} />
                    ))}
                  </div>
                );
              })}
            </div>
          </div>

          {brand ? (
            <BrandPanel
              plan={brandPlan}
              choice={brand.choice}
              kits={dsKits}
              toKitId={brand.toKitId}
              counts={brandResult?.counts ?? { auto: 0, open: 0, total: 0, conflicts: 0 }}
              onKit={(id) => setBrand({ ...brand, toKitId: id, choice: { groups: allGroups, keep: [] } })}
              onChoice={(choice) => setBrand({ ...brand, choice })}
              onApply={applyBrand}
              onClose={() => setBrand(null)}
            />
          ) : (
          <RightPanel
            variants={variants}
            design={state.design}
            page={state.design.pages.find((p) => p.id === state.activePageId)!}
            history={history}
            selection={state.selection}
            onSelect={(s) => dispatch({ type: "select", selection: s })}
            onCommit={(label, changes) => dispatch({ type: "commit", label, changes })}
            onUndoEntry={(id) => dispatch({ type: "undoEntry", id })}
          />
          )}
        </div>

        <div className="lv-bottombar">
          {state.design.pages.map((p, i) => (
            <button key={p.id} className={`lv-tab ${state.activePageId === p.id ? "is-active" : ""}`} onClick={() => dispatch({ type: "activatePage", pageId: p.id })}>
              <Icon name={p.format === "poster-a4" ? "file" : "phone"} size={14} /> {i + 1} · {p.name}
            </button>
          ))}
          <AddFormat
            design={state.design}
            sourceProbeId={formatSource}
            onDone={(derived, format) => {
              dispatch({ type: "addFormat", derived, format });
              dispatch({ type: "toast", message: "Das neue Format ist fertig und liegt als eigene Seite im Design." });
            }}
          />
          <div className="lv-zoom">
            <button onClick={() => setZoom((z) => Math.max(0.4, +(z - 0.1).toFixed(2)))}>−</button>
            <span>{Math.round(zoom * 100)} %</span>
            <button onClick={() => setZoom((z) => Math.min(2.5, +(z + 0.1).toFixed(2)))}>+</button>
          </div>
        </div>
      </div>

      {state.toast && <div className="lv-toast">{state.toast}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------

/** Ebenen einer Seite, die vorher und nachher anders aussehen (Farbe aufgelöst, ein-/ausgeblendet). */
function visibleLayerDiff(before: Design, beforeKit: BrandKit, after: Design, afterKit: BrandKit, pageId: string): string[] {
  const a = before.pages.find((p) => p.id === pageId);
  const b = after.pages.find((p) => p.id === pageId);
  if (!a || !b) return [];
  const look = (l: Layer, kit: BrandKit) => {
    const c = (v?: string) => (v ? resolveColor(kit, v) : "");
    const colors = l.type === "text" ? [c(l.style.color), c(l.style.background)] : l.type === "shape" ? [c(l.fill), c(l.stroke)] : l.type === "logo" ? [c(l.color), kit.logo.wordmark] : [];
    return JSON.stringify([l.hidden, ...colors]);
  };
  return a.layers.filter((l) => {
    const m = b.layers.find((x) => x.id === l.id);
    return m && !(l.hidden && m.hidden) && look(l, beforeKit) !== look(m, afterKit);
  }).map((l) => l.id);
}

function findLayer(design: Design, pageId: string, layerId: string): Layer {
  return design.pages.find((p) => p.id === pageId)!.layers.find((l) => l.id === layerId)!;
}

function findLayerSafe(design: Design, s: Selection) {
  const page = design.pages.find((p) => p.id === s.pageId);
  const layer = page?.layers.find((l) => l.id === s.layerId);
  return page && layer ? { page, layer } : null;
}

function SelectionBox({ layer, scale, cropMode, onHandle }: { layer: Layer; scale: number; cropMode?: boolean; onHandle: (h: Handle, e: React.PointerEvent) => void }) {
  const hs = 8 / scale;
  // Ausschnitt-Modus: Rahmen bleibt, keine Ecken; Ziehen verschiebt das Bild darin
  const handles: Handle[] = cropMode ? [] : ["nw", "ne", "sw", "se"];
  return (
    <div className={`lv-selection ${cropMode ? "is-crop" : ""}`} style={{ left: layer.x, top: layer.y, width: layer.w, height: layer.h, borderWidth: 1.5 / scale }}>
      {!cropMode && layer.pinned && (
        <div className="lv-pinned-badge" style={{ transform: `scale(${1 / scale})`, transformOrigin: "0 100%" }}>
          <Icon name="pin" size={11} /> bewusst platziert
        </div>
      )}
      {handles.map((h) => (
        <div
          key={h}
          className={`lv-handle lv-handle-${h}`}
          style={{ width: hs, height: hs, borderWidth: 1.5 / scale, margin: -hs / 2 }}
          onPointerDown={(e) => onHandle(h, e)}
        />
      ))}
    </div>
  );
}

function TextToolbar({
  design, page, layer, scale, history, onCommit, onUndoEntry,
}: {
  design: Design; page: Page; layer: TextLayer; scale: number; history: HistoryEntry[];
  onCommit: (label: string, changes: Change[]) => void; onUndoEntry: (id: string) => void;
}) {
  const shared = isShared(design, layer);
  const others = design.pages.filter((p) => p.id !== page.id && p.layers.some((l) => l.type === "text" && l.contentRef === layer.contentRef && l.override === null));
  const lastForLayer = [...history].reverse().find((h) => !h.undone && h.changes.some((c) => (c.kind === "layer" && c.layerId === layer.id) || (c.kind === "content" && c.contentId === layer.contentRef)));
  const top = Math.max(4, layer.y * scale - 46);
  return (
    <div className="lv-floatbar" style={{ left: layer.x * scale, top }} onPointerDown={(e) => e.stopPropagation()}>
      <button className="lv-fb-ai" disabled title="KI-Edits kommen in Schritt 2">
        <Icon name="sparkle" size={14} /> KI-Edit
      </button>
      <span className="lv-fb-sep" />
      {layer.override !== null ? (
        <>
          <span className="lv-fb-muted"><Icon name="pin" size={13} /> nur hier</span>
          <button onClick={() => onCommit(`${layer.name} wieder geteilt`, [layerChange(design, page.id, layer.id, { override: null })])}>Wieder teilen</button>
        </>
      ) : shared ? (
        <>
          <span className="lv-fb-muted"><Icon name="link" size={13} /> geteilt mit {others.map((p) => p.name.replace("Instagram ", "")).join(", ")}</span>
          <button onClick={() => onCommit(`${layer.name}: nur hier`, [layerChange(design, page.id, layer.id, { override: textOf(design, layer) })])}>Nur hier</button>
        </>
      ) : (
        <span className="lv-fb-muted">nur auf dieser Seite</span>
      )}
      <button className="lv-icon-btn" disabled={!lastForLayer} title={lastForLayer ? `Rückgängig: ${lastForLayer.label}` : "Nichts rückgängig zu machen"} onClick={() => lastForLayer && onUndoEntry(lastForLayer.id)}>
        <Icon name="undo" size={14} />
      </button>
    </div>
  );
}

interface AiTurn {
  id: number;
  instruction: string;
  state: "busy" | "done" | "error";
  summary?: string;
  declined?: string[];
  count?: number;
}

function AssistantPanel({
  context, kit, openSpots, hints, design, selection, onAiEdit, onAccept, onFix, onDismiss, onFocus, extra,
}: {
  context?: EditorContext; kit: BrandKit; openSpots: { n: number; issue: LintIssue }[]; hints: LintIssue[]; design: Design; selection: Selection | null;
  onAiEdit: (label: string, changes: Change[]) => void; onAccept: (i: LintIssue) => void; onFix: (i: LintIssue) => void; onDismiss: (k: string) => void; onFocus: (i: LintIssue) => void;
  extra?: React.ReactNode;
}) {
  const protectedFields = Object.values(design.content).filter((f) => f.protected);
  const missing = unsupportedFacts(context?.factSources);
  const sourceLabels = [...new Set(protectedFields.map((f) => f.source).filter((l): l is string => !!l))];
  const [draft, setDraft] = useState("");
  const [turns, setTurns] = useState<AiTurn[]>([]);
  const busy = turns.some((t) => t.state === "busy");
  const selLayer = selection ? design.pages.find((p) => p.id === selection.pageId)?.layers.find((l) => l.id === selection.layerId) : undefined;

  const send = async () => {
    const instruction = draft.trim();
    if (!instruction || busy) return;
    const id = Date.now();
    setDraft("");
    setTurns((t) => [...t, { id, instruction, state: "busy" }]);
    const update = (patch: Partial<AiTurn>) => setTurns((t) => t.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    try {
      const res = await fetch("/api/edit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ design, instruction, selection }) });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error ?? res.statusText);
      if (out.changes.length) onAiEdit(out.label, out.changes);
      update({ state: "done", summary: out.changes.length ? out.summary : "Nichts geändert.", declined: out.declined, count: out.changes.length });
    } catch (e) {
      update({ state: "error", summary: e instanceof Error ? e.message : String(e) });
    }
  };
  return (
    <aside className="lv-assistant">
      <div className="lv-assistant-head">
        <span className="lv-logo-dot" /> Open Canvas
      </div>
      <div className="lv-assistant-body">
        {(context?.briefing ?? "").trim() || !context ? (
          <div className="lv-bubble-user">{context?.briefing ?? "Erstelle eine Einladung zum Weihnachtsmarkt als A4-Poster und Story."}</div>
        ) : null}
        {context?.documentName && <div className="lv-bubble-doc"><Icon name="file" size={13} /> {context.documentName}</div>}
        {context?.chips?.map((c) => <span key={c.text} className="lv-chip"><Icon name={c.icon} size={12} /> {c.text}</span>)}
        {missing.length > 0 && (
          <div className="lv-issue">
            <div className="lv-issue-title"><Icon name="alert" size={15} /> Bitte prüfen</div>
            <div className="lv-issue-detail">
              {missing.map((k) => FACT_LABEL[k]).join(", ")} {missing.length === 1 ? "steht" : "stehen"} so weder im Briefing{context?.documentName ? ` noch in „${context.documentName}“` : ""}. Bitte mit dem Original vergleichen.
            </div>
          </div>
        )}
        <p className="lv-assistant-text">
          {context?.rationale ?? `Entwurf aus ${kit.isDesignSystem ? `dem Design System „${kit.name}“` : "dem neutralen Stil (ohne Design System)"}.`}{" "}
          Ziehen verschiebt, Ecken skalieren, Doppelklick auf Text bearbeitet, Doppelklick aufs Bild verschiebt den Ausschnitt im Rahmen.
        </p>
        {context?.declined && context.declined.length > 0 && (
          <div className="lv-issue"><div className="lv-issue-title"><Icon name="info" size={15} /> Nicht übernommen</div>{context.declined.map((d) => <div key={d} className="lv-issue-detail">{d}</div>)}</div>
        )}
        <a className="lv-btn" href="/new" style={{ alignSelf: "flex-start" }}><Icon name="compose" size={14} /> Neues Design</a>
        {extra}
        {protectedFields.length > 0 && (
          <div className="lv-chip-row">
            {protectedFields.map((f) => (
              <span key={f.id} className="lv-chip" title={f.source ? `Quelle: ${f.source}` : undefined}><Icon name="lock" size={12} /> {f.label} geschützt</span>
            ))}
          </div>
        )}
        {context?.job && (
          <div className="lv-jobsum">
            <div><Icon name="check" size={14} /> Entwurf fertig nach {context.job.rounds} {context.job.rounds === 1 ? "Prüfrunde" : "Prüfrunden"}{context.job.fixes ? `, ${context.job.fixes} automatische Korrekturen` : ""}</div>
            <div><Icon name={openSpots.length ? "alert" : "check"} size={14} /> {openSpots.length ? `${openSpots.length} offene ${openSpots.length === 1 ? "Stelle" : "Stellen"} markiert` : "Keine offenen Stellen"}</div>
            {protectedFields.length > 0 && <div><Icon name="lock" size={14} /> Inhalt unverändert: {protectedFields.map((f) => f.label).join(", ")}</div>}
            {sourceLabels.length > 0 && <div><Icon name="file" size={14} /> Fakten aus {sourceLabels.map((l) => (l === "Briefing" ? "dem Briefing" : `„${l}“`)).join(" und ")}</div>}
          </div>
        )}
        <div className="lv-section-label">Offene Stellen</div>
        {openSpots.length === 0 ? (
          <div className="lv-ok"><Icon name="check" size={15} /> Keine offenen Stellen</div>
        ) : (
          openSpots.map(({ n, issue }) => (
            <OpenSpotCard key={issue.key} n={n} issue={issue} design={design} onAccept={() => onAccept(issue)} onFix={() => onFix(issue)} onDismiss={() => onDismiss(issue.key)} onFocus={() => onFocus(issue)} />
          ))
        )}
        {hints.length > 0 && <div className="lv-section-label">Hinweise</div>}
        {hints.map((i) => (
          <HintCard key={i.key} issue={i} onFix={() => onFix(i)} onDismiss={() => onDismiss(i.key)} onFocus={() => onFocus(i)} />
        ))}
        <p className="lv-footnote">Auto-Fix ändert nie Text. Textänderungen kommen nur als Vorschlag, den du übernimmst oder nicht.</p>
        {turns.map((t) => (
          <div key={t.id} className="lv-ai-turn">
            <div className="lv-bubble-user">{t.instruction}</div>
            {t.state === "busy" ? (
              <p className="lv-assistant-text"><Icon name="loader" size={14} /> Ändere das Design …</p>
            ) : (
              <>
                <p className="lv-assistant-text">{t.summary}{t.count ? ` Einzeln rückgängig im Verlauf.` : ""}</p>
                {t.declined && t.declined.length > 0 && (
                  <div className="lv-issue"><div className="lv-issue-title"><Icon name="info" size={15} /> Nicht übernommen</div>{t.declined.map((d) => <div key={d} className="lv-issue-detail">{d}</div>)}</div>
                )}
              </>
            )}
          </div>
        ))}
      </div>
      <div className="lv-composer">
        <textarea
          className="lv-composer-field"
          rows={2}
          value={draft}
          placeholder="Ändere etwas am Design, z. B. „Headline größer“ oder „Hintergrund in Blau“"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <div className="lv-composer-row">
          <span className="lv-chip is-blue"><Icon name="palette" size={12} /> {kit.isDesignSystem ? kit.name : "Ohne Design System"}</span>
          <span className="lv-composer-note">{selLayer ? `Auswahl: ${selLayer.name}` : "Fakten bleiben geschützt"}</span>
          <button className="lv-send" disabled={busy || !draft.trim()} onClick={() => void send()}><Icon name="send" size={14} /></button>
        </div>
      </div>
    </aside>
  );
}

function TopBar({
  design, kit, openSpots, hints, measurements, content, activePage, canUndo, canRedo, onUndo, onRedo, onReset, onBrand, sync, onPrintVersions,
}: {
  design: Design; kit: BrandKit; openSpots: number[]; hints: number; measurements: Measurements; content: ReturnType<typeof contentCheck>;
  activePage: Page; canUndo: boolean; canRedo: boolean; onUndo: () => void; onRedo: () => void; onReset: () => void; onBrand: () => void; sync: SyncStatus;
  onPrintVersions: (versions: Record<string, PrintVersionInput>) => void;
}) {
  const status = [
    openSpots.length ? `${openSpots.length} offene ${openSpots.length === 1 ? "Stelle" : "Stellen"}` : "keine offenen Stellen",
    hints ? `${hints} ${hints === 1 ? "Hinweis" : "Hinweise"}` : "",
  ].filter(Boolean).join(" · ");
  return (
    <header className="lv-topbar">
      <button className="lv-icon-btn" title="Schließen" disabled><Icon name="x" size={18} /></button>
      <div className="lv-title">
        <div className="lv-title-main">{design.title}</div>
        <div className="lv-title-sub"><span className={`lv-sync is-${sync}`}>{SYNC_LABEL[sync]}</span> · Prüfung: {status}</div>
      </div>
      <span className="lv-pill"><Icon name="grid" size={14} /> {activePage.name}</span>
      <button className="lv-icon-btn" onClick={onUndo} disabled={!canUndo} title="Rückgängig (⌘Z)"><Icon name="undo" size={17} /></button>
      <button className="lv-icon-btn" onClick={onRedo} disabled={!canRedo} title="Wiederholen (⇧⌘Z)"><Icon name="redo" size={17} /></button>
      <div className="lv-spacer" />
      <button className={`lv-pill ${kit.isDesignSystem ? "" : "is-action"}`} onClick={onBrand} title="Marke anwenden"><Icon name="palette" size={14} /> {kit.isDesignSystem ? `Design System: ${kit.name}` : "Ohne Design System · Marke anwenden"}</button>
      <button className="lv-btn" onClick={onReset} title="Auf das Ausgangsdesign zurücksetzen"><Icon name="reset" size={14} /> Zurücksetzen</button>
      <ExportPanel design={design} openSpots={openSpots} measurements={measurements} content={content} onPrintVersions={onPrintVersions} />
    </header>
  );
}

function ToolRail({ onAddText, onBrand, brandActive, onImages, imagesActive }: { onAddText: () => void; onBrand: () => void; brandActive: boolean; onImages: () => void; imagesActive: boolean }) {
  const items: { icon: string; label: string; onClick?: () => void }[] = [
    { icon: "sparkle", label: "KI" },
    { icon: "grid", label: "Vorlagen" },
    { icon: "shape", label: "Elemente" },
    { icon: "text", label: "Text", onClick: onAddText },
    { icon: "bookmark", label: "Brand", onClick: onBrand },
    { icon: "download", label: "Uploads" },
    { icon: "image", label: "Bilder", onClick: onImages },
  ];
  const active = brandActive ? "Brand" : imagesActive ? "Bilder" : "KI";
  return (
    <nav className="lv-rail">
      {items.map((it) => (
        <button key={it.label} className={`lv-rail-item ${it.label === active ? "is-active" : ""}`} onClick={it.onClick} disabled={!it.onClick && it.label !== "KI"} title={it.onClick ? it.label : `${it.label} (später)`}>
          <Icon name={it.icon} size={18} />
          <span>{it.label}</span>
        </button>
      ))}
    </nav>
  );
}

function RightPanel({
  variants, design, page, history, selection, onSelect, onCommit, onUndoEntry,
}: {
  variants?: VariantNav; design: Design; page: Page; history: HistoryEntry[]; selection: Selection | null;
  onSelect: (s: Selection) => void; onCommit: (label: string, changes: Change[]) => void; onUndoEntry: (id: string) => void;
}) {
  const layers = [...page.layers].reverse();
  const [tab, setTab] = useState<"variants" | "layers">(variants && variants.items.length > 1 ? "variants" : "layers");
  const seg = variants && variants.items.length > 0 && (
    <div className="lv-right-seg">
      <div className="lv-seg" role="tablist">
        <button role="tab" aria-selected={tab === "variants"} className={tab === "variants" ? "is-active" : ""} onClick={() => setTab("variants")}>Varianten</button>
        <button role="tab" aria-selected={tab === "layers"} className={tab === "layers" ? "is-active" : ""} onClick={() => setTab("layers")}>Ebenen</button>
      </div>
    </div>
  );
  if (variants && tab === "variants") {
    return (
      <aside className="lv-right lv-variants">
        {seg}
        {variants.items.map((v) => (
          <div key={v.id} className={`lv-var ${v.active ? "is-active" : ""}`}>
            <a className="lv-var-thumb" href={v.active ? undefined : v.href} aria-label={v.label} aria-current={v.active ? "true" : undefined}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {v.preview ? <img src={v.preview} alt="" /> : <span className="lv-var-ph" />}
              {v.badge && <span className="lv-var-badge" title={v.badgeTitle}>{v.badge}</span>}
              {v.state !== "done" && <span className={`lv-var-state ${v.state === "failed" ? "is-failed" : ""}`}><Icon name={v.state === "failed" ? "alert" : "loader"} size={11} className={v.state === "running" ? "lv-spin" : undefined} /> {v.note ?? (v.state === "failed" ? "fehlgeschlagen" : "läuft")}</span>}
            </a>
            <div className="lv-var-caption"><span>{v.label}</span>{v.active && <Icon name="check" size={12} />}</div>
          </div>
        ))}
        {variants.moreHref && <a className="lv-btn lv-var-more" href={variants.moreHref}><Icon name="sparkle" size={13} /> Mehr Varianten</a>}
        <p className="lv-legend">Jede Variante behält ihre eigenen Änderungen. Klick öffnet sie im Canvas.</p>
      </aside>
    );
  }
  return (
    <aside className="lv-right">
      {seg}
      <div className="lv-panel-title">Ebenen</div>
      <div className="lv-panel-sub">{page.name}</div>
      <div className="lv-layers">
        {layers.map((l) => {
          const active = selection?.pageId === page.id && selection.layerId === l.id;
          const field = l.type === "text" ? design.content[l.contentRef] : undefined;
          const isProt = l.type === "text" && l.override === null && field?.protected;
          return (
            <div key={l.id} className={`lv-layer-row ${active ? "is-active" : ""}`} onClick={() => onSelect({ pageId: page.id, layerId: l.id })}>
              <Icon name={l.type === "text" ? "text" : l.type === "logo" ? "bookmark" : l.type === "image" ? "image" : "shape"} size={14} />
              <span className="lv-layer-name">{l.name}</span>
              <span className="lv-layer-flags">
                {l.type === "text" && isShared(design, l) && <span title="Inhalt mit anderen Formaten geteilt"><Icon name="link" size={13} /></span>}
                {l.type === "text" && l.override !== null && <span className="lv-flag-text" title="Eigener Text nur auf dieser Seite">nur hier</span>}
                {l.pinned && (
                  <button className="lv-flag-btn" title="Bewusst platziert, klicken zum Lösen" onClick={(e) => { e.stopPropagation(); onCommit(`${l.name} gelöst`, [layerChange(design, page.id, l.id, { pinned: false })]); }}>
                    <Icon name="pin" size={13} />
                  </button>
                )}
                {l.type === "text" && field && l.override === null && (
                  <button
                    className={`lv-flag-btn ${isProt ? "" : "is-faint"}`}
                    title={`${isProt ? "Geschützt: KI und Auto-Fix ändern diesen Text nie. Klicken zum Entsperren." : "Klicken zum Schützen"}${field.source ? ` Quelle: ${field.source}.` : ""}`}
                    onClick={(e) => { e.stopPropagation(); onCommit(`${field.label} ${isProt ? "entsperrt" : "geschützt"}`, [contentChange(design, field.id, { protected: !isProt })]); }}
                  >
                    <Icon name={isProt ? "lock" : "unlock"} size={13} />
                  </button>
                )}
              </span>
            </div>
          );
        })}
      </div>
      <p className="lv-legend">
        Link: Inhalt mit anderem Format geteilt<br />Pin: bewusst platziert, Auto-Layout lässt es stehen<br />Schloss: geschützt
      </p>

      <div className="lv-panel-title">Verlauf</div>
      <div className="lv-history">
        {history.length === 0 && <div className="lv-panel-sub">Noch keine Änderungen</div>}
        {[...history].reverse().map((h) => (
          <div key={h.id} className={`lv-history-row ${h.undone ? "is-undone" : ""}`}>
            <Icon name={h.source === "autofix" ? "check" : h.source === "ai" ? "sparkle" : "pin"} size={13} />
            <span>{h.source === "autofix" ? "" : h.source === "ai" ? "KI: " : ""}{h.label}</span>
            {!h.undone && (
              <button className="lv-flag-btn" title="Nur diesen Schritt rückgängig machen" onClick={() => onUndoEntry(h.id)}>
                <Icon name="undo" size={13} />
              </button>
            )}
          </div>
        ))}
      </div>
      <p className="lv-legend">Jeder Schritt lässt sich einzeln zurücknehmen. Spätere Edits bleiben.</p>
    </aside>
  );
}

function steps(history: HistoryEntry[]): string {
  const n = history.filter((h) => !h.undone).length;
  return `${n} ${n === 1 ? "Schritt" : "Schritte"}`;
}

/** Hauptbild der Seite (Bildplatz des Archetyps), auch wenn er noch leer und ausgeblendet ist. */
function defaultImageTarget(design: Design, pageId: string): Selection | null {
  const pages = [design.pages.find((p) => p.id === pageId), ...design.pages].filter((p): p is Page => !!p);
  for (const p of pages) {
    const l = p.layers.find((x) => x.type === "image");
    if (l) return { pageId: p.id, layerId: l.id };
  }
  return null;
}
