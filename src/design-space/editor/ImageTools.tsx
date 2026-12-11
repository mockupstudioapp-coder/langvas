"use client";

import { useRef, useState } from "react";
import { listAssets, type BrandKit } from "@/contract/brand-kit";
import type { Change, HistoryEntry } from "@/contract/changes";
import type { Design, ImageLayer, Page } from "@/contract/design";
import { Icon } from "./icons";
import { cropChange, downscaleImage, imageGroup, swapImageChanges, type NewImage } from "@/design-space/image-ops";

export type Crop = { x: number; y: number; zoom: number };
const DEFAULT_CROP: Crop = { x: 0.5, y: 0.5, zoom: 1 };

/**
 * Werkzeugleiste am ausgewählten Bild: tauschen (alle Formate, ein Schritt) und
 * Ausschnitt (nur diese Seite). Während man am Regler zieht, zeigt der Canvas eine
 * Vorschau; erst beim Loslassen entsteht ein Verlaufsschritt.
 */
export function ImageToolbar({
  design, page, layer, scale, history, onCommit, onUndoEntry, onPreview, onOpenImages, cropping, onCropping,
}: {
  design: Design; page: Page; layer: ImageLayer; scale: number; history: HistoryEntry[];
  onCommit: (label: string, changes: Change[]) => void; onUndoEntry: (id: string) => void;
  onPreview: (crop: Crop | null) => void; onOpenImages: () => void;
  /** Ausschnitt-Modus (auch per Doppelklick): Regler offen, Ziehen verschiebt das Bild im Rahmen. */
  cropping: boolean; onCropping: (on: boolean) => void;
}) {
  const [crop, setCrop] = useState<Crop | null>(null);
  const current = crop ?? layer.crop ?? DEFAULT_CROP;
  const group = imageGroup(design, page.id, layer.id);
  const others = group.filter((g) => g.pageId !== page.id).map((g) => design.pages.find((p) => p.id === g.pageId)!.name.replace("Instagram ", ""));
  const lastForLayer = [...history].reverse().find((h) => !h.undone && h.changes.some((c) => c.kind === "layer" && c.layerId === layer.id && c.pageId === page.id));
  // Kein Platz über dem Bild: Leiste darunter, damit man den Ausschnitt beim Zuschneiden sieht
  // Frei verschobene Bilder ragen über die Seite: Leiste trotzdem an der Seite halten
  const top = layer.y * scale - 46 >= 4 ? layer.y * scale - 46 : Math.min((layer.y + layer.h) * scale, (page.height + page.bleed) * scale) + 8;
  const hasImage = !!layer.src && !layer.hidden;
  // Bild in der rechten Hälfte: Leiste rechtsbündig, damit sie nicht ins Nachbarformat ragt
  const anchor = layer.x + layer.w / 2 > page.width / 2 ? { right: Math.max(0, page.width - layer.x - layer.w) * scale } : { left: Math.max(0, layer.x) * scale };

  const set = (patch: Partial<Crop>) => {
    const next = { ...current, ...patch };
    setCrop(next);
    onPreview(next);
  };
  const latest = useRef<Crop | null>(null);
  latest.current = crop;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commit = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const c = latest.current;
    if (!c) return;
    latest.current = null;
    onPreview(null);
    setCrop(null);
    onCommit(`${layer.name} zugeschnitten (nur ${page.name})`, [cropChange(design, page.id, layer.id, c)]);
  };
  // Mit Pfeiltasten: ein Verlaufsschritt, sobald man kurz innehält
  const commitSoon = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(commit, 600);
  };

  return (
    <div className={`lv-floatbar lv-imagebar${cropping ? " is-open" : ""}`} style={{ ...anchor, top }} onPointerDown={(e) => e.stopPropagation()}>
      <div className="lv-imagebar-row">
        <button onClick={onOpenImages}><Icon name="image" size={14} /> Bild tauschen</button>
        {others.length > 0 && <span className="lv-fb-muted" title={`Das Bild ist mit ${others.join(", ")} verbunden. Der Ausschnitt gilt nur hier.`}><Icon name="link" size={13} /> {others.join(", ")}</span>}
        {hasImage && (
          <>
            <span className="lv-fb-sep" />
            <button className={cropping ? "is-active" : undefined} aria-pressed={cropping} onClick={() => { if (cropping) commit(); onCropping(!cropping); }}>
              <Icon name="zoom" size={14} /> Ausschnitt
            </button>
          </>
        )}
        <button className="lv-icon-btn" disabled={!lastForLayer} title={lastForLayer ? `Rückgängig: ${lastForLayer.label}` : "Nichts rückgängig zu machen"} onClick={() => lastForLayer && onUndoEntry(lastForLayer.id)}>
          <Icon name="undo" size={14} />
        </button>
      </div>
      {hasImage && cropping && (
        <div className="lv-imagebar-crop">
          <span className="lv-fb-muted">Bild im Rahmen ziehen · gilt nur im {page.name.replace("Instagram ", "")}</span>
          <label className="lv-range" title="Zoom">
            <Icon name="zoom" size={13} />
            <input type="range" aria-label="Zoom" min={1} max={3} step={0.05} value={current.zoom} onChange={(e) => set({ zoom: +e.target.value })} onPointerUp={commit} onKeyUp={commitSoon} onBlur={commit} />
          </label>
          <label className="lv-range" title="Ausschnitt waagerecht">
            <span>↔</span>
            <input type="range" aria-label="Ausschnitt waagerecht" min={0} max={1} step={0.01} value={current.x} onChange={(e) => set({ x: +e.target.value })} onPointerUp={commit} onKeyUp={commitSoon} onBlur={commit} />
          </label>
          <label className="lv-range" title="Ausschnitt senkrecht">
            <span>↕</span>
            <input type="range" aria-label="Ausschnitt senkrecht" min={0} max={1} step={0.01} value={current.y} onChange={(e) => set({ y: +e.target.value })} onPointerUp={commit} onKeyUp={commitSoon} onBlur={commit} />
          </label>
          {layer.crop && (
            <button onClick={() => onCommit(`${layer.name}: Zuschnitt des Archetyps (nur ${page.name})`, [cropChange(design, page.id, layer.id, DEFAULT_CROP)])}>Zurücksetzen</button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Bilder (Werkzeugleiste links): eigenes Foto hochladen, Bilder aus diesem Design oder
 * freigegebene Bilder aus dem Design System. Ein Klick tauscht das Bild in allen Formaten.
 */
export function ImagePanel({
  design, kit, target, onSwap, onClose,
}: {
  design: Design; kit: BrandKit; target: { pageId: string; layerId: string } | null;
  onSwap: (img: NewImage, label: string) => void; onClose: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const used = [...new Map(design.pages.flatMap((p) => p.layers).filter((l): l is ImageLayer => l.type === "image" && !!l.src).map((l) => [l.src, l])).values()];
  const assets = listAssets(kit).filter((a) => a.kind !== "logo" && a.src && a.approval === "approved");
  const pending = listAssets(kit).filter((a) => a.kind !== "logo" && a.src && a.approval !== "approved");

  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) return setError("Bitte ein Bild wählen (JPG, PNG, WebP).");
    setBusy(true);
    setError(null);
    try {
      const src = await downscaleImage(file);
      onSwap({ src, assetRef: null, alt: file.name.replace(/\.[^.]+$/, ""), fit: "cover" }, `Eigenes Bild „${file.name}“`);
    } catch {
      setError("Das Bild ließ sich nicht lesen.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="lv-imgpanel" onPointerDown={(e) => e.stopPropagation()}>
      <div className="lv-imgpanel-head">
        <span>Bilder</span>
        <button className="lv-icon-btn" onClick={onClose} title="Schließen"><Icon name="x" size={14} /></button>
      </div>
      <p className="lv-footnote">{target ? "Tauscht das ausgewählte Bild" : "Tauscht das Hauptbild"} in allen Formaten. Jedes Format bekommt den Zuschnitt seines Archetyps.</p>
      <button className="lv-btn" onClick={() => input.current?.click()} disabled={busy}>
        <Icon name={busy ? "loader" : "upload"} size={14} className={busy ? "lv-spin" : undefined} /> {busy ? "Wird geladen …" : "Eigenes Bild hochladen"}
      </button>
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => void upload(e.target.files?.[0])} />
      {error && <div className="lv-menu-error">{error}</div>}
      {used.length > 0 && <div className="lv-section-label">In diesem Design</div>}
      <div className="lv-imggrid">
        {used.map((l) => (
          <button key={l.src} className="lv-imgthumb" title={l.alt || "Bild"} onClick={() => onSwap({ src: l.src, assetRef: l.assetRef, alt: l.alt, fit: l.fit }, l.alt || "Bild")}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={l.src} alt={l.alt} />
          </button>
        ))}
      </div>
      {kit.isDesignSystem && <div className="lv-section-label">Freigegeben in {kit.name}</div>}
      {kit.isDesignSystem && assets.length === 0 && <p className="lv-footnote">Im Design System sind noch keine freigegebenen Bilder hinterlegt.</p>}
      <div className="lv-imggrid">
        {assets.map((a) => (
          <button key={a.id} className="lv-imgthumb" title={a.name} onClick={() => onSwap({ src: a.src!, assetRef: a.id, alt: a.name, fit: a.kind === "photo" ? "cover" : "contain" }, a.name)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={a.src!} alt={a.name} />
          </button>
        ))}
      </div>
      {pending.length > 0 && <p className="lv-footnote">{pending.length} weitere {pending.length === 1 ? "Bild wartet" : "Bilder warten"} auf Freigabe und {pending.length === 1 ? "ist" : "sind"} deshalb nicht wählbar.</p>}
    </div>
  );
}

export { swapImageChanges };
