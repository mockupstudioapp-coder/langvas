import { BrandKitSchema, type BrandKit } from "@/contract/brand-kit";
import neutral from "./neutral.json";
import nordlicht from "./nordlicht.json";

/**
 * Registry der Design Systems. In v1 von Hand gepflegte JSON-Dateien; später kommen
 * sie per MCP/Sync aus Figma, Code oder PDF. "neutral" ist das Fallback, mit dem der
 * Design Space auch ohne Design System funktioniert.
 */
const kits: Record<string, BrandKit> = {
  neutral: BrandKitSchema.parse(neutral),
  nordlicht: BrandKitSchema.parse(nordlicht),
};

export const NEUTRAL_KIT_ID = "neutral";

export function getBrandKit(id: string | null | undefined): BrandKit {
  return kits[id ?? NEUTRAL_KIT_ID] ?? kits[NEUTRAL_KIT_ID];
}

export function listBrandKits(): { id: string; name: string; isDesignSystem: boolean }[] {
  return Object.values(kits).map((k) => ({ id: k.id, name: k.name, isDesignSystem: k.isDesignSystem }));
}

/**
 * Design Systems aus dem Einlesen (ids „ds-…“) liegen in der Datenbank. Wer eins braucht,
 * lädt es vorher (Server: ensureDsKit, Browser: ensureKitClient) und meldet es hier an.
 */
export function registerBrandKit(kit: BrandKit): void {
  kits[kit.id] = BrandKitSchema.parse(kit);
}

export function hasBrandKit(id: string): boolean {
  return id in kits;
}
