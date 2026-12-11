import { z } from "zod";

export const objectRole = z.enum(["background", "product", "type", "decoration", "subject", "unknown"]);
export type ObjectRole = z.infer<typeof objectRole>;
const unit = z.number().min(0).max(1);
export const objectInfo = z.object({
  role: objectRole,
  origin: z.enum(["demo", "import", "fal"]),
  // Bounds in the original transparent bitmap, independent of page transforms.
  bounds: z.object({ x: unit, y: unit, w: unit, h: unit }).nullable(),
  coverage: unit,
});
