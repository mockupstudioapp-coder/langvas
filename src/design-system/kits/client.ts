"use client";

import type { BrandKit } from "@/contract/brand-kit";
import { hasBrandKit, registerBrandKit } from "./index";

/** Browser: Design System aus dem Einlesen (id „ds-…“) holen und anmelden, bevor gerendert wird. */
export async function ensureKitClient(id: string | null | undefined): Promise<void> {
  if (!id || !id.startsWith("ds-") || hasBrandKit(id)) return;
  const res = await fetch(`/api/kits/${encodeURIComponent(id)}`);
  if (!res.ok) return;
  const { kit } = (await res.json()) as { kit: BrandKit };
  if (kit) registerBrandKit(kit);
}
