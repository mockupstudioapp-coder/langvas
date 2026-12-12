import sharp from "sharp";
import { z } from "zod";
import { asExemplars } from "@/design-system/direction";
import type { CreativeDirection } from "./creative";
import { checkLearningTarget } from "./learning";
import { DirectionError, feedback } from "./memory";
import { projectKey } from "./projects";
import { renderPreview } from "./preview";
import { visualId } from "./visual-id";

const key = projectKey.shape.project;
export const proposalInput = feedback
  .pick({
    brandId: true,
    aspect: true,
    scope: true,
    observation: true,
    proposal: true,
    why: true,
    mode: true,
  })
  .extend({
    source: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("reference"), id: z.string().min(1).max(100) }),
      z.strictObject({ kind: z.literal("job"), jobId: visualId }),
      z.strictObject({
        kind: z.literal("project"),
        project: key,
        revision: z.number().int().positive(),
        viewId: key,
      }),
    ]),
    avoid: z
      .string()
      .trim()
      .min(1)
      .max(320)
      .describe("Was darf aus diesem konkreten Bild nicht verallgemeinert werden?"),
    allowModel: z
      .boolean()
      .default(false)
      .describe(
        "Nur bei ausdrücklicher Erlaubnis für das gesamte Bild als externe Modellreferenz. Sonst nur intern betrachten.",
      ),
  });

type Resolver = NonNullable<Parameters<typeof renderPreview>[2]>;
export async function proposeImage(
  core: CreativeDirection,
  input: z.infer<typeof proposalInput>,
  resolve: Resolver,
) {
  const { source, allowModel, avoid, ...data } = input;
  const { brandId, scope } = data;
  await checkLearningTarget(core, data);
  let bytes: Buffer | null | undefined;
  let designId: string, version: string, sourceScope: string | undefined;
  if (source.kind === "reference") {
    const kit = await core.brand(brandId);
    const ref = asExemplars(kit).find((r) => r.id === source.id);
    if (!ref) throw new DirectionError("Vorbilder nur aus dem aktuellen Markensystem auswählen.");
    bytes = await core.catalog.reference?.(brandId, ref.src);
    sourceScope = ref.scope;
    designId = source.id;
    version = "kit";
  } else if (source.kind === "project") {
    const preview = await renderPreview(
      core,
      { brandId, productId: scope.productId, project: source.project, viewId: source.viewId, longEdge: 960 },
      resolve,
    );
    if (preview.info.sourceRevision !== source.revision)
      throw new DirectionError("Andere Projektrevision. Aktuellen Stand erneut sichten.");
    if (
      preview.info.placeholders.length ||
      preview.info.fontSubstitutions.length ||
      preview.info.referenceLayers.length
    )
      throw new DirectionError(
        "Unvollständige Ansicht mit Ersatzschriften, Vorbildern oder Platzhaltern. Stattdessen eine einzelne geeignete Quelle wählen.",
      );
    bytes = preview.png;
    designId = source.project;
    version = source.revision + "/" + source.viewId;
  } else {
    bytes = await resolve(brandId, source.jobId);
    designId = source.jobId;
    version = "job";
  }
  if (!bytes)
    throw new DirectionError(
      "Keine lesbare Bildquelle. Nur verfügbare Vorbilder oder fertige echte Motive verwenden.",
    );
  const jpeg = await sharp(bytes, { limitInputPixels: 32000000 })
    .rotate()
    .resize(768, 768, { fit: "inside", withoutEnlargement: true })
    .flatten({ background: "white" })
    .jpeg({ quality: 84 })
    .toBuffer();
  const digest = await core.memory.freeze(brandId, jpeg);
  const event = await core.memory.record({
    kind: "propose",
    at: new Date().toISOString(),
    data: {
      ...data,
      designId,
      version,
      brandFit: "unknown",
      designQuality: "unknown",
      visual: { source: source.kind, sourceScope, digest, avoid, allowModel },
    },
  });
  return { event, jpeg };
}
