import { describe, expect, it, vi } from "vitest";
import { decompose } from "@/design-space/image-layout/decompose";
import { NB3, type FalClient } from "@/design-space/image-layout/fal";

const input = { image: "data:image/jpeg;base64,AA", count: 3 };
function fixture(urls = ["https://img.test/back", "https://img.test/middle", "https://img.test/top"]) {
  const job = { endpoint: NB3.decompose, submittedAt: Date.now(), statusUrl: "status", responseUrl: "result" };
  const submit = vi.fn(async () => job);
  let polls = 0;
  const client: FalClient = {
    name: "mock", submit,
    async poll<T>() {
      if (++polls === 1) return { done: false, pending: job };
      return { done: true, costUsd: 0.12, ms: 800, data: { layers: urls.map(url => ({ url })) } as T };
    },
  };
  return { client, submit, urls };
}

describe("Ebenen-Probe", () => {
  it("wartet ohne neue Bestellung und behält die Reihenfolge ab Hintergrund", async () => {
    const { client, submit, urls } = fixture();
    const { ticket } = await decompose(client, "test", input);
    expect(submit).toHaveBeenCalledWith("google/nano-banana-3/layer-decomposition", {
      image_url: input.image, num_layers: 3, aspect_ratio: "auto", resolution: "2K",
    });
    const resume = { ticket: ticket! };
    expect(await decompose(client, "test", resume)).toEqual(resume);
    expect(await decompose(client, "test", resume)).toEqual({ urls, cost: 0.12, ms: 800 });
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("weist ungültige Ebenenzahl und fremde Aufträge ab", async () => {
    const { client, submit } = fixture();
    await expect(decompose(client, "test", { ...input, count: 7 })).rejects.toThrow();
    expect(submit).not.toHaveBeenCalled();
    const { ticket } = await decompose(client, "test", input);
    await expect(decompose(client, "other", { ticket: ticket! })).rejects.toThrow("Ungültig");
  });

  it("verwirft unvollständige Ergebnisse", async () => {
    const { client } = fixture(["https://img.test/back"]);
    const { ticket } = await decompose(client, "test", input);
    await decompose(client, "test", { ticket: ticket! });
    await expect(decompose(client, "test", { ticket: ticket! })).rejects.toThrow();
  });
});
