import type { ContentPart } from "@/pipeline/providers";
import type { Exemplar } from "@/contract/exemplars";
import { describeExample } from "@/design-system/direction";

export type ExampleView = { example: Exemplar; dataUrl?: string };

/** Separate Fachvorbilder haben absichtlich keine Bildnummer für das Bildmodell. */
export function exemplarParts(views: ExampleView[] = []): ContentPart[] {
  return views.flatMap(({ example, dataUrl }, i): ContentPart[] => [
    { type: "text", text: `Markenvorbild ${String.fromCharCode(65+i)} (${dataUrl ? "mit Bild" : "nur Beschreibung"}). Übertragbar: ${describeExample(example)}` },
    ...(dataUrl ? [{ type: "image_url" as const, image_url: { url: dataUrl } }] : []),
  ]);
}
