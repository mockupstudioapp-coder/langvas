import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import sample from "../examples/hafenkaffee.essence.json";
import { BrandEssenceSchema } from "@/contract/brand-essence";
import { essenceToKit } from "@/design-system/extract/to-kit";
import { figmaHandoff } from "@/headless/figma-handoff";
import { fontAudit } from "@/headless/fonts";
import { inspectProject, snapshot } from "@/headless/projects";
import { localCore } from "@/mcp/local";
import { profileKit } from "@/onboarding/publish";

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "lv-fonts-")); });
afterEach(async () => { await rm(root, { force: true, recursive: true }); });

it("erhält weitere Schriftrollen und prüft nur im Entwurf verwendete Schnitte bei der Übergabe", async () => {
  const model = BrandEssenceSchema.parse(sample);
  const brandId = model.id;
  const original = essenceToKit(model, brandId, "brand");
  expect(original.additionalFonts).toBeUndefined();
  const extra = { family: "Hafen Grotesk", role: "Akzent", weights: [900] };
  model.fixed.fonts.push({ ...extra, origin: { ...model.fixed.fonts[0].origin, method: "confirmed" } });
  const kit = essenceToKit(model, brandId, "brand");
  expect(kit.fonts).toEqual(original.fonts);
  expect(kit.additionalFonts).toEqual([extra]);
  const core = await localCore(root);
  await core.catalog.install!(kit);
  const audit = await fontAudit(core, { brandId, target: [{ family: extra.family, style: "Black" }] });
  expect(audit.requirements.some(r => r.family === extra.family)).toBe(false);
  expect(audit.additionalFonts).toMatchObject([{ role: "Akzent", weight: 900, local: "missing", target: "available" }]);

  const key = { brandId, project: "abend" };
  const draft = (font: string, style: string) => snapshot.parse({
    intent: "Eine prägnante Einladung",
    views: [{ id: "front", medium: "Karte", width: 100, height: 80, layers: [{
      id: "title", kind: "text", text: "Ahoi", x: 5, y: 5, width: 90, height: 20,
      role: "display", font, style, size: 12, color: model.fixed.colors[0].hex,
    }] }],
  });
  expect((await inspectProject(core, key, draft(kit.fonts.display.family, "Bold"))).issues).toEqual([]);
  await core.projects!.insert(key, 1, draft(extra.family, "Black"));
  const hand = await figmaHandoff(core, { ...key, unit: "px", expectedRevision: 1 });
  expect(hand.issues).toEqual([]);
  expect(hand.fonts).toEqual(["Hafen Grotesk Black"]);
  expect((await inspectProject(core, key, draft(extra.family, "Regular"))).issues)
    .toEqual([expect.stringContaining("Schriftschnitt prüfen")]);
  expect((await inspectProject(core, key, draft("Fremde Schrift", "Black"))).issues.join(" "))
    .toContain("Ersatzschrift prüfen");
});

it("übernimmt aus dem Onboarding nur bestätigte Alternativen und erfindet kein Schriftgewicht", async () => {
  type Item = Parameters<typeof profileKit>[2][number];
  const item = (subject: string, role: string, kind: Item["fact"]["kind"] = "confirmed"): Item => ({
    key: subject, kind, aspect: subject.startsWith("color:") ? "color" : "typography",
    observation: subject, proposal: subject, why: "Markenleitfaden",
    fact: {
      workspace: "hafen", key: subject, dimension: subject.startsWith("color:") ? "color" : "typography",
      kind, subject, role, basis: ["stated"], confidence: "high", evidence: [], decisionIds: [],
    },
  });
  const { kit } = profileKit("Hafen", "hafen", [
    item("color:#FE1100", "accent"), item("font:fraunces", "title"), item("font:inter", "body"),
    item("font:hafen grotesk", "accent"), item("font:test", "accent", "tendency"),
  ]);
  expect(kit?.additionalFonts).toEqual([{ family: "Hafen Grotesk", role: "accent", weights: [] }]);
  const core = await localCore(root);
  await core.catalog.install!(kit!);
  const audit = await fontAudit(core, { brandId: "hafen", target: [{ family: "Hafen Grotesk", style: "Regular" }] });
  expect(audit.additionalFonts).toMatchObject([{ family: "Hafen Grotesk", weight: null, target: "unknown" }]);
});
