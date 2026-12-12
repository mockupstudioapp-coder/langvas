import { afterEach, it, expect, vi } from "vitest";
import sharp from "sharp";
import { agentGuide } from "@/headless/agent-guide";
import { resultImage } from "@/mcp/image-result";
afterEach(() => vi.restoreAllMocks());
it("unterscheidet Simulation und Modell, gibt nur den konfigurierten Ablauf an", () => {
  expect(agentGuide("mock", true).images).toMatchObject({
    generationAvailable: false,
    simulated: true,
  });
  expect(agentGuide("fal", false).images).toMatchObject({
    generationAvailable: true,
    provider: "fal",
    steps: expect.arrayContaining(["get_visual"]),
  });
  expect(agentGuide("preview", false).sources).not.toHaveProperty("project");
});
it("liefert das sichtbare Motiv aus einem Provider-Ergebnis ohne Browser oder Weiterleitung von Schlüsseln", async () => {
  const bytes = await sharp({
    create: { width: 32, height: 32, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  const net = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response(new Uint8Array(bytes)));
  for (const url of [
    "https://fal.media.invalid/demo",
    "https://invalid.test/",
    "https://name@fal.media/probe",
    "http://fal.media/demo",
  ])
    expect(await resultImage(url)).toBeUndefined();
  expect(net).not.toHaveBeenCalled();
  const img = await resultImage("https://v3.fal.media/image.png");
  expect(img?.mimeType).toBe("image/jpeg");
  expect(net.mock.calls[0][1]).not.toHaveProperty("headers");
  expect(net.mock.calls[0][1]?.redirect).toBe("error");
});
