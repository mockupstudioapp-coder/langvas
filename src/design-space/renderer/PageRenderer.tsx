"use client";

import { useEffect, useRef, type CSSProperties, type PointerEvent as RPointerEvent } from "react";
import { fontFamily, resolveColor, type BrandKit } from "@/contract/brand-kit";
import { printSource, textOf, type Design, type Layer, type Page, type TextLayer } from "@/contract/design";

/**
 * Die eine Text- und Layout-Engine für Editor UND Export.
 * Alles wird in Seiteneinheiten als CSS-px gelayoutet und danach nur per
 * `transform: scale()` vergrößert/verkleinert. Zeilenumbrüche sind dadurch in
 * jeder Zoomstufe und im PDF identisch.
 */
export interface PageRendererProps {
  design: Design;
  kit: BrandKit;
  page: Page;
  /** CSS-px pro Seiteneinheit. */
  scale: number;
  /** print: Beschnitt mitrendern; edit: auf Endformat beschneiden. */
  mode: "edit" | "print";
  editingLayerId?: string | null;
  onLayerPointerDown?: (layer: Layer, e: RPointerEvent<HTMLDivElement>) => void;
  onLayerDoubleClick?: (layer: Layer) => void;
  onTextCommit?: (layer: TextLayer, text: string) => void;
  onTextCancel?: () => void;
  /** Wird auf die Seite gelegt (Auswahlrahmen, Safe Zone ...), in Seiteneinheiten. */
  overlay?: React.ReactNode;
  pageRef?: React.Ref<HTMLDivElement>;
}

export function PageRenderer(props: PageRendererProps) {
  const { design, kit, page, scale, mode } = props;
  const bleed = mode === "print" ? page.bleed : 0;
  const outerW = (page.width + 2 * bleed) * scale;
  const outerH = (page.height + 2 * bleed) * scale;

  return (
    <div
      className="lv-page-outer"
      style={{ width: outerW, height: outerH, position: "relative", overflow: "hidden" }}
    >
      <div
        ref={props.pageRef}
        className="lv-page"
        data-page-id={page.id}
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: page.width + 2 * bleed,
          height: page.height + 2 * bleed,
          transform: `scale(${scale})`,
          transformOrigin: "0 0",
          background: resolveColor(kit, page.background),
        }}
      >
        <div style={{ position: "absolute", left: bleed, top: bleed, width: page.width, height: page.height }}>
          {page.layers.map((layer) =>
            layer.hidden ? null : <LayerView key={layer.id} {...props} layer={layer} />,
          )}
          {props.overlay}
        </div>
      </div>
    </div>
  );
}

function LayerView(props: PageRendererProps & { layer: Layer }) {
  const { layer, kit } = props;
  const base: CSSProperties = {
    position: "absolute",
    left: layer.x,
    top: layer.y,
    width: layer.w,
    height: layer.h,
    transform: layer.rotation ? `rotate(${layer.rotation}deg)` : undefined,
  };
  const handlers = {
    "data-layer-id": layer.id,
    onPointerDown: props.onLayerPointerDown ? (e: RPointerEvent<HTMLDivElement>) => props.onLayerPointerDown!(layer, e) : undefined,
    onDoubleClick: props.onLayerDoubleClick ? () => props.onLayerDoubleClick!(layer) : undefined,
  };

  switch (layer.type) {
    case "shape":
      return (
        <div
          {...handlers}
          className="lv-layer"
          style={{
            ...base,
            background: resolveColor(kit, layer.fill) ?? "transparent",
            border: layer.strokeWidth ? `${layer.strokeWidth}px solid ${resolveColor(kit, layer.stroke)}` : undefined,
            borderRadius: layer.shape === "ellipse" ? "50%" : layer.radius,
            boxSizing: "border-box",
          }}
        />
      );
    case "logo":
      return (
        <div {...handlers} className="lv-layer" style={base}>
          <Logo color={resolveColor(kit, layer.color)!} wordmark={kit.logo.wordmark} font={fontFamily(kit, "display", props.design)} />
        </div>
      );
    case "image":
      return (
        <div {...handlers} className="lv-layer" style={{ ...base, overflow: "hidden" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={props.mode === "print" ? printSource(layer) : layer.src} alt={layer.alt} style={imageStyle(layer)} />
        </div>
      );
    case "text":
      return <TextView {...props} layer={layer} base={base} handlers={handlers} />;
  }
}

function TextView(
  props: PageRendererProps & {
    layer: TextLayer;
    base: CSSProperties;
    handlers: Record<string, unknown>;
  },
) {
  const { layer, kit, design, base, handlers } = props;
  const s = layer.style;
  const editing = props.editingLayerId === layer.id;
  const text = textOf(design, layer);
  const innerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!editing || !innerRef.current) return;
    const el = innerRef.current;
    el.textContent = text;
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  return (
    <div
      {...handlers}
      className="lv-layer lv-text"
      style={{
        ...base,
        display: "flex",
        flexDirection: "column",
        justifyContent: s.verticalAlign === "center" ? "center" : s.verticalAlign === "bottom" ? "flex-end" : "flex-start",
        background: resolveColor(kit, s.background),
        borderRadius: s.radius,
        padding: `${s.paddingY}px ${s.paddingX}px`,
        boxSizing: "border-box",
      }}
    >
      <div
        ref={innerRef}
        className="lv-text-inner"
        data-text-for={layer.id}
        contentEditable={editing ? "plaintext-only" : undefined}
        suppressContentEditableWarning
        onBlur={editing ? (e) => props.onTextCommit?.(layer, e.currentTarget.textContent ?? "") : undefined}
        onKeyDown={
          editing
            ? (e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  props.onTextCancel?.();
                } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  (e.currentTarget as HTMLDivElement).blur();
                }
              }
            : undefined
        }
        style={{
          fontFamily: fontFamily(kit, s.font, design),
          fontSize: s.size,
          fontWeight: s.weight,
          lineHeight: s.lineHeight,
          letterSpacing: `${s.letterSpacing}em`,
          color: resolveColor(kit, s.color),
          textAlign: s.align,
          textTransform: s.uppercase ? "uppercase" : undefined,
          whiteSpace: "pre-wrap",
          // Ausgeglichene Zeilen statt eines einzelnen Worts in der letzten Zeile (Editor und Export: dieselbe Regel)
          textWrap: "balance",
          overflowWrap: "normal",
          wordBreak: "normal",
          hyphens: "manual",
          width: "100%",
          outline: "none",
          cursor: editing ? "text" : undefined,
          fontKerning: "normal",
          fontFeatureSettings: '"kern" 1',
          textRendering: "geometricPrecision",
        }}
      >
        {editing ? null : text}
      </div>
    </div>
  );
}

export function Logo({ color, wordmark, font }: { color: string; wordmark: string; font: string }) {
  return (
    <svg viewBox="0 0 116 20" width="100%" height="100%" preserveAspectRatio="xMaxYMid meet" aria-label={wordmark}>
      <path d="M8 1 L10 8 L17 10 L10 12 L8 19 L6 12 L-1 10 L6 8 Z" transform="translate(1 0)" fill={color} />
      <text x="22" y="14.6" fill={color} style={{ fontFamily: font, fontWeight: 900, fontSize: 13, letterSpacing: "0.04em" }}>
        {wordmark}
      </text>
    </svg>
  );
}

/** Ausschnitt: Fokuspunkt als object-position, Zoom um denselben Punkt. */
function imageStyle(layer: Extract<Layer, { type: "image" }>): CSSProperties {
  const c = layer.crop;
  if (!c) return { width: "100%", height: "100%", objectFit: layer.fit };
  const pos = `${(c.x * 100).toFixed(2)}% ${(c.y * 100).toFixed(2)}%`;
  return { width: "100%", height: "100%", objectFit: layer.fit, objectPosition: pos, transform: c.zoom > 1 ? `scale(${c.zoom})` : undefined, transformOrigin: pos };
}
