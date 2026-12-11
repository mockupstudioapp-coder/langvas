import { templatesFor } from "@/contract/brand-kit";
import { getBrandKit, listBrandKits } from "@/design-system/kits";
import testset from "@/data/testset/weihnachtsmarkt.json";
import { BriefingFlow } from "./BriefingFlow";
import { CreateFlow, type KitInfo } from "./CreateFlow";
import { listDsIndex } from "@/design-system/extract/kit-store";
import { serverStore } from "@/storage/store";

export const metadata = { title: "Neues Design · Open Canvas" };

/**
 * /new ist der normale Ablauf: Bild zuerst (Nano Banana 3), echte Texte darauf, mehrere
 * Varianten. Alte Jobs (?job=) und der frühere Generator (?klassisch) laufen weiter über
 * den Briefing-Flow, z. B. für die Abnahme.
 */
export default async function NewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  if (sp.job || sp.klassisch !== undefined) {
    return <BriefingFlow kits={listBrandKits()} examples={testset.briefings.map((b) => ({ id: b.id, title: b.title, text: b.text, kit: b.kit, formats: (b as { formats?: string[] }).formats ?? null }))} />;
  }
  const kits: KitInfo[] = listBrandKits().filter(k => !k.id.startsWith("ds-")).map((k) => {
    const kit = getBrandKit(k.id);
    return {
      ...k,
      detail: kit.isDesignSystem ? `${kit.skills.length} Skills · ${kit.rules.length} Regeln` : "Freier Stil nach Prompt",
      colors: [...new Set(Object.values(kit.colors).map((c) => c.toUpperCase()))].filter((c) => c !== "#FFFFFF").slice(0, 3),
      templates: templatesFor(kit, "poster-a4").length,
      imageStyle: !!kit.imageStyle.trim(),
    };
  });
  // Design Systems aus dem Einlesen („In Open Canvas nutzen“), vor dem Fallback „Ohne Design System“
  const ds = await listDsIndex(serverStore().store).catch(() => []);
  const dsInfos: KitInfo[] = ds.map((d) => ({ id: d.id, name: d.name, isDesignSystem: true, detail: "Aus dem Einlesen", colors: d.colors, templates: 0, imageStyle: true }));
  kits.splice(Math.max(0, kits.findIndex((k) => !k.isDesignSystem)), 0, ...dsInfos);
  const batch = typeof sp.batch === "string" ? sp.batch.split(",").filter((x) => /^[\w-]{1,80}$/.test(x)) : [];
  return <CreateFlow kits={kits} initialBatch={batch} more={sp.mehr !== undefined} />;
}
