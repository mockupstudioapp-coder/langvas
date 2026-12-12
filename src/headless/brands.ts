import { BrandKitSchema, listAssets, type BrandKit } from "@/contract/brand-kit";
import { isDsKitId, listDsIndex, loadDsKit } from "@/design-system/extract/kit-store";
import type { Store } from "@/storage/store";
import type { DsRun } from "@/design-system/extract/run";
import type { Catalog } from "./creative";
import { brandId, DirectionError } from "./memory";

/** Alias stays constant when a new extraction replaces the published run. */
export function publishedCatalog(store: Store, aliases: ReadonlyMap<string, string>): Catalog {
  for (const [alias, id] of aliases) {
    if (!brandId.safeParse(alias).success || !isDsKitId(id)) throw new DirectionError("Ungültige Markenbindung.");
  }
  async function list() {
    const index = await listDsIndex(store);
    return [...aliases].flatMap(([alias, id]) => {
      const item = index.find(row => row.id === id);
      return item ? [{ id: alias, name: item.name }] : [];
    });
  }
  return {
    list,
    async get(alias) {
      const id = aliases.get(alias);
      if (!id || !(await list()).some(b => b.id === alias)) return null;
      const kit = await loadDsKit(id, store, "brand");
      return kit && { ...kit, id: alias };
    },
    async essence(alias) {
      const id = aliases.get(alias);
      if (!id || !(await list()).some(b => b.id === alias)) return null;
      const run = await store.getProbe<DsRun>(id);
      return run?.kind === "ds-run" && run.essence ? run.essence : null;
    },
    async assetImage(alias, src) {
      if (!/^\/api\/assets\/[\w-]+\.(jpg|jpeg|png|webp)$/i.test(src)) return null;
      const kit = await this.get(alias);
      if (!kit || !listAssets(kit).some(a => a.approval === "approved" && a.src === src)) return null;
      return (await store.getAsset(src.slice("/api/assets/".length)))?.bytes ?? null;
    },
    async reference(alias, src) {
      if (!/^\/api\/assets\/[\w-]+\.(jpg|jpeg|png|webp)$/i.test(src)) return null;
      const kit = await this.get(alias);
      if (!kit?.examples.some(e => e.src === src && e.focus?.length)) return null;
      return (await store.getAsset(src.slice("/api/assets/".length)))?.bytes ?? null;
    },
  };
}

export function fixedCatalog(brands: BrandKit[]): Catalog {
  const kits = new Map<string, BrandKit>();
  for (const brand of brands) {
    const kit = BrandKitSchema.parse(brand);
    const id = brandId.parse(kit.id);
    if (!kit.isDesignSystem || kits.has(id)) throw new DirectionError("Doppelte oder ungültige Marke.");
    kits.set(id, kit);
  }
  return {
    async list() { return [...kits.values()].map(({ id, name }) => ({ id, name })); },
    async get(id) { return kits.get(id) ?? null; },
  };
}
