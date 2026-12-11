import { z } from "zod";
import { DesignSchema } from "@/contract/design";
import { editMessages, EditOutputSchema, mockEdit, toChanges } from "@/design-space/ai/edit";
import { getBrandKit } from "@/design-system/kits";
import { FalLlm } from "@/pipeline/providers";
import { ensureDsKit } from "@/design-system/extract/kit-store";
import { serverStore } from "@/storage/store";

export const maxDuration = 120;

const Body = z.object({
  design: DesignSchema,
  instruction: z.string().min(2).max(500),
  selection: z.object({ pageId: z.string(), layerId: z.string() }).nullable().optional(),
  allowFacts: z.boolean().optional(),
});

/** KI-Edit: Vorschlag der KI → geprüfte Changes. Der Editor bucht sie als einen Verlaufseintrag. */
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return Response.json({ error: parsed.error.message }, { status: 400 });
  const { design, ...edit } = parsed.data;
  await ensureDsKit(design.brandKit, serverStore().store);
  const kit = getBrandKit(design.brandKit);
  const key = process.env.FAL_KEY;
  try {
    const out = key
      ? await new FalLlm(key).json({ role: "editor", messages: editMessages(design, kit, edit), schema: EditOutputSchema, schemaName: "edit" })
      : mockEdit(design, kit, edit);
    return Response.json({ ...toChanges(design, kit, out, edit), provider: key ? "fal-openrouter" : "mock" });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
