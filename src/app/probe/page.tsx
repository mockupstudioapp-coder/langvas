import { templatesFor } from "@/contract/brand-kit";
import { getBrandKit, listBrandKits } from "@/design-system/kits";
import { listDsIndex } from "@/design-system/extract/kit-store";
import { serverStore } from "@/storage/store";
import { ProbeView } from "./ProbeView";

export const metadata = { title: "Werkstatt: Bild-Pipeline · Open Canvas" };

export const dynamic = "force-dynamic";

export default async function ProbePage() {
  const kits = listBrandKits().filter(k => !k.id.startsWith("ds-")).map((k) => ({ ...k, templates: templatesFor(getBrandKit(k.id), "poster-a4").length }));
  const ds = await listDsIndex(serverStore().store).catch(() => []);
  kits.unshift(...ds.map(({ id, name }) => ({ id, name, templates: 0, isDesignSystem: true })));
  return <ProbeView kits={kits} />;
}
