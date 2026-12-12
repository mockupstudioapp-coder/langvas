import type { BrandKit } from "@/contract/brand-kit";
import { getBrandKit, registerBrandKit } from "@/design-system/kits";
import type { Store } from "@/storage/store";
import type { DsRun } from "./run";
import { essenceToKit } from "./to-kit";

/** Liste der Design Systems, die jemand aus dem Einlesen „in Open Canvas nutzen“ wollte. Pro Markenname gilt der neueste Lauf. */
export const DS_INDEX_ID = "ds-index-v1";
export type DsIndexEntry = { id: string; name: string; colors: string[]; at: string };

export const isDsKitId = (id: string | null | undefined): id is string => !!id && /^ds-[\w-]{4,40}$/.test(id) && id !== DS_INDEX_ID;

export async function loadDsKit(id: string, store: Store | null, fonts: "canvas" | "brand" = "canvas"): Promise<BrandKit | null> {
  if (!isDsKitId(id) || !store) return null;
  const run = await store.getProbe<DsRun>(id);
  if (!run || run.kind !== "ds-run" || !run.essence) return null;
  return essenceToKit(run.essence, id, fonts);
}

/** Server: vor jedem Schritt frisch laden, damit Korrekturen sofort gelten. */
export async function ensureDsKit(id: string | null | undefined, store: Store | null): Promise<boolean> {
  if (!isDsKitId(id)) return true;
  const kit = await loadDsKit(id, store);
  if (!kit) return false;
  registerBrandKit(kit);
  return getBrandKit(id).id === id;
}

export async function listDsIndex(store: Store | null): Promise<DsIndexEntry[]> {
  if (!store) return [];
  return (await store.getProbe<{ entries: DsIndexEntry[] }>(DS_INDEX_ID))?.entries ?? [];
}

export async function publishDs(run: DsRun, store: Store): Promise<DsIndexEntry[]> {
  if (!run.essence) throw new Error("Erst fertig einlesen");
  const kit = essenceToKit(run.essence, run.id);
  const entry: DsIndexEntry = { id: run.id, name: kit.name, colors: [...new Set(Object.values(kit.colors))].filter((c) => c !== "#FFFFFF").slice(0, 3), at: new Date().toISOString() };
  const rest = (await listDsIndex(store)).filter((x) => x.id !== run.id && x.name.toLowerCase() !== kit.name.toLowerCase());
  const entries = [entry, ...rest].slice(0, 20);
  await store.putProbe(DS_INDEX_ID, "index", { entries });
  return entries;
}
