import type { BrandKit } from "@/contract/brand-kit";
import { asExemplars } from "@/design-system/direction";

export const directionLookup =
  "Für die Designsprache get_creative_direction mit brandId, brief (inklusive Produktname, falls bekannt) und für die kompakte Ansicht view=components mit includeImages=true aufrufen. Erst danach nach fehlenden Markenunterlagen fragen.";

// Keep every discovery path informative even if the requested collection is empty.
// The direction tool selects scoped examples and checks image availability.
export function brandProfile(kit: BrandKit) {
  const count = asExemplars(kit).length;
  return {
    id: kit.id,
    name: kit.name,
    essence: kit.essence.trim().slice(0, 600),
    colors: kit.colors,
    colorContexts: kit.colorContexts,
    fonts: kit.fonts,
    ...(kit.additionalFonts?.length ? { additionalFonts: kit.additionalFonts } : {}),
    referenceCount: count,
    next: count
      ? "Die hinterlegten Vorbilder dienen als Referenz. Für die Produktion ist eine eigene Freigabe erforderlich. " +
        directionLookup
      : directionLookup,
  };
}
