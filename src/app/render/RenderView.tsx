"use client";

import { useEffect, useState } from "react";
import { PageRenderer } from "@/design-space/renderer/PageRenderer";
import { getBrandKit } from "@/design-system/kits";
import { ensureKitClient } from "@/design-system/kits/client";
import { resolveColor } from "@/contract/brand-kit";
import { measurePage } from "@/design-space/measure";
import { cssPxPerUnit, DesignSchema, type Design } from "@/contract/design";

declare global {
  interface Window {
    __LANGVAS__?: { design: unknown; pageId: string };
    __LANGVAS_READY__?: boolean;
    __LANGVAS_ERROR__?: string;
    __LANGVAS_MEASURE__?: () => unknown;
  }
}

export function RenderView() {
  const [job, setJob] = useState<{ design: Design; pageId: string } | null>(null);

  useEffect(() => {
    try {
      const input = window.__LANGVAS__;
      if (!input) throw new Error("Kein Design übergeben");
      const design = DesignSchema.parse(input.design);
      // Design System aus dem Einlesen erst laden, dann rendern
      ensureKitClient(design.brandKit)
        .catch(() => undefined)
        .then(() => setJob({ design, pageId: input.pageId }));
    } catch (e) {
      window.__LANGVAS_ERROR__ = e instanceof Error ? e.message : String(e);
    }
  }, []);

  useEffect(() => {
    if (!job) return;
    const page = job.design.pages.find((p) => p.id === job.pageId);
    window.__LANGVAS_MEASURE__ = () => {
      const el = document.querySelector<HTMLElement>(".lv-page");
      return el && page ? measurePage(el, page, cssPxPerUnit(page), page.bleed) : {};
    };
    // Bereit erst, wenn Schriften und Bilder (z. B. Produktfotos) geladen sind
    const images = Promise.all([...document.images].map((img) => (img.complete ? Promise.resolve() : img.decode().catch(() => undefined))));
    Promise.all([document.fonts.ready, images]).then(() => requestAnimationFrame(() => (window.__LANGVAS_READY__ = true)));
  }, [job]);

  if (!job) return null;
  const page = job.design.pages.find((p) => p.id === job.pageId);
  if (!page) return null;
  const kit = getBrandKit(job.design.brandKit);
  const scale = cssPxPerUnit(page);
  const w = (page.width + 2 * page.bleed) * scale;
  const h = (page.height + 2 * page.bleed) * scale;
  return (
    <>
      <style>{`html,body{margin:0;padding:0;background:${resolveColor(kit, page.background)};-webkit-print-color-adjust:exact;print-color-adjust:exact}@page{size:${(w * 25.4) / 96}mm ${(h * 25.4) / 96}mm;margin:0}`}</style>
      {/* Hintergrund etwas über das Blatt hinaus, gegen Rundungs-Blitzer am Rand */}
      <div style={{ position: "fixed", inset: -8, background: resolveColor(kit, page.background) }} />
      <div style={{ position: "relative" }}>
        <PageRenderer design={job.design} kit={kit} page={page} scale={scale} mode="print" />
      </div>
    </>
  );
}
