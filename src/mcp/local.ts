import { refreshArchitecture } from "@/onboarding/architecture";
import {localFaces,localPreviewFonts} from "@/headless/fonts";
import { readFile, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { BrandEssenceSchema, checkEssence, type BrandEssence } from "@/contract/brand-essence";
import { essenceToKit } from "@/design-system/extract/to-kit";
import { BrandKitSchema, listAssets } from "@/contract/brand-kit";
import nordlicht from "@/design-system/kits/nordlicht.json";
import kiosk from "../../examples/kiosk.json";
import { fixedCatalog } from "@/headless/brands";
import { CreativeDirection } from "@/headless/creative";
import { localProjects } from "@/headless/projects";
import { localJournal } from "@/headless/local-journal";
import { BrandMemory } from "@/headless/memory";
import { publishOnce } from "@/headless/local-journal";
import { localOnboarding } from "@/onboarding/store";

export const localHome = () => resolve(process.env.LANGVAS_HOME || join(homedir(), ".langvas"));

export async function localCore(home = localHome()) {
  const root = resolve(home);
  const files = await readdir(join(root, "kits"), { withFileTypes: true }).catch(e => {
    if (e.code === "ENOENT") return [];
    throw e;
  });
  const kits = [BrandKitSchema.parse(kiosk), BrandKitSchema.parse(nordlicht)];
  const essences = new Map<string, BrandEssence>();
  for (const file of files) {
    if (!file.isFile() || !file.name.endsWith(".json")) continue;
    const value = JSON.parse(await readFile(join(root, "kits", file.name), "utf8"));
    if (value.fixed) {
      const essence = BrandEssenceSchema.parse(value);
      if (checkEssence(essence).length) throw Error("Ungültige Verweise im Markenmodell");
      kits.push(essenceToKit(essence, essence.id, "brand"));
      essences.set(essence.id, essence);
    } else kits.push(BrandKitSchema.parse(value));
  }
  const catalog = fixedCatalog(kits);
  // Profiles created by the onboarding are added at runtime and written once, never replaced.
  const installed = new Map<string, import("@/contract/brand-kit").BrandKit>();
  const { list, get } = catalog;
  catalog.list = async () => [...await list(), ...[...installed.values()].map(({ id, name }) => ({ id, name }))];
  catalog.get = async id => installed.get(id) ?? get(id);
  catalog.install = async raw => {
    const kit = BrandKitSchema.parse(raw);
    const before = await catalog.get(kit.id);
    if (before) return JSON.stringify(before) === JSON.stringify(kit) ? "unchanged" : "conflict";
    if (!(await publishOnce(join(root, "kits"), kit.id + ".json", kit))) return "conflict";
    installed.set(kit.id, kit);
    return "created";
  };
  catalog.previewFonts = id=>localPreviewFonts(root,id);
  catalog.assetImage = async (id,src) => {
    const kit = await catalog.get(id);
    if (!/^[\w-]+\.(jpg|jpeg|png|webp)$/i.test(src) || !kit || !listAssets(kit).some(a=>a.src===src && a.approval==="approved")) return null;
    return readFile(join(root,"assets",id,src));
  };
  catalog.fonts = (id,sample)=>localFaces(root,id,sample);
  catalog.essence = async id => essences.get(id) ?? null;
  catalog.reference = async (id, src) => {
    const kit = await catalog.get(id);
    if (!kit?.examples.some(e => e.src === src && e.focus?.length)) return null;
    // Only the three bundled illustrations can be SVG. User references are local rasters.
    if (id === kiosk.id && kiosk.examples.some(e => e.src === src)) {
      return readFile(join(import.meta.dirname, "../../public/direction", src));
    }
    if (!/^[\w-]+\.(jpg|jpeg|png|webp)$/i.test(src)) return null;
    return readFile(join(root, "references", id, src));
  };
  const core = new CreativeDirection(catalog, new BrandMemory(localJournal(root)), undefined, localProjects(root), localOnboarding(root));
  await refreshArchitecture(core);
  return core;
}
