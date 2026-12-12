import { PGlite } from "@electric-sql/pglite";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Sql } from "@/storage/sql";
import { POST as provision } from "@/app/api/mcp/kits/route";
import { serveMcp } from "@/mcp/http";
import { installKit, validateKit } from "@/mcp/private-kits";
import { workspace } from "@/mcp/workspace";
import { sqlVisualStore } from "@/headless/visual-store";
import kiosk from "../examples/kiosk.json";

const agent = "a".repeat(36),
  reviewer = "b".repeat(36);
afterEach(() => vi.unstubAllEnvs());

describe("Private Vercel workspace", () => {
  it("limits the import to a separate operator, without browser requests or oversized JSON", async () => {
    const send = (token: string, origin?: string, length?: string) =>
      provision(
        new Request("https://example.org/api/mcp/kits", {
          method: "POST",
          headers: {
            authorization: "Bearer " + token,
            "content-type": "application/json",
            ...(origin ? { origin } : {}),
            ...(length ? { "content-length": length } : {}),
          },
          body: "{}",
        }),
      );
    vi.stubEnv("LANGVAS_MCP_TOKEN", agent);
    vi.stubEnv("LANGVAS_MCP_REVIEW_TOKEN", agent);
    expect((await send(agent)).status).toBe(404);
    vi.stubEnv("LANGVAS_MCP_REVIEW_TOKEN", reviewer);
    expect((await send(agent)).status).toBe(403);
    expect((await send(reviewer, "https://example.org")).status).toBe(403);
    expect((await send(reviewer, undefined, "4100000")).status).toBe(413);
    expect((await send(reviewer)).status).toBe(400);
  });

  it("keeps profiles and pictures scoped and preserves a revision through rendering and handoff", async () => {
    const db = new PGlite();
    try {
      const sql: Sql = {
        query: async <T>(str: string, params = []) => (await db.query(str, params)).rows as T[],
      };
      const image = (
        await sharp({ create: { width: 8, height: 8, channels: 4, background: "#87cd51" } })
          .png()
          .toBuffer()
      ).toString("base64");
      const kit = { ...kiosk, examples: [{ ...kiosk.examples[2], src: "label.png" }] };
      const images = { "label.png": image };
      await expect(validateKit({ kit, images: { "../x.png": image } })).rejects.toThrow();
      await expect(validateKit({ kit, images: { "label.png": "ZmFrZQ==" } })).rejects.toThrow();
      const data = await validateKit({ kit, images });
      const alias = new Map([["kiosk", "ds-alias"]]);
      expect(await installKit(sql, alias, data)).toBe("conflict");
      expect(await installKit(sql, new Map(), data)).toBe("created");
      expect(await installKit(sql, new Map(), data)).toBe("unchanged");
      expect(await installKit(sql, new Map(), { ...data, kit: { ...data.kit, name: "Another" } })).toBe(
        "conflict",
      );
      expect(await workspace(sql, new Map()).core.catalog.reference!("other", "label.png")).toBeNull();
      expect(await workspace(sql, new Map()).core.catalog.reference!("kiosk", "label.png")).toEqual(
        Buffer.from(image, "base64"),
      );
      const call = async (name: string, args: object) => {
        const req = new Request("https://example.org/api/mcp", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            authorization: "Bearer " + agent,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 2,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        });
        const res = await serveMcp(req, { agent, reviewer }, () =>
          workspace(sql, new Map(), { LANGVAS_MCP_VISUALS: "mock" }),
        );
        expect(res.status).toBe(200);
        return (await res.json()).result;
      };
      const brandId = "kiosk",
        key = { brandId, project: "new-retail" };
      const jobId = "0".repeat(64);
      const store = sqlVisualStore(sql);
      const job = {
        status: "ready" as const,
        url: "data:image/png;base64," + image,
        width: 8,
        height: 8,
        costUsd: 0,
      };
      await store.putOnce({ mode: "mock", brandId: "other", jobId }, job);
      const box = { x: 0, y: 0, width: 20, height: 30 };
      const snapshot = {
        intent: "Retail",
        resources: [{ id: "hero", source: "concept", name: "Motiv", jobId }],
        views: [
          {
            id: "shelf",
            medium: "Display",
            width: 25.4,
            height: 51,
            layers: [
              { ...box, id: "background", kind: "image", resource: "hero" },
              {
                ...box,
                id: "title",
                kind: "text",
                font: "Inter",
                style: "Regular",
                size: 5,
                color: "#172221",
                text: "Hallo",
                tracking: -1,
                outline: { width: 1, offset: 2, color: "#203CEB" },
              },
            ],
          },
        ],
      };
      expect((await call("get_project", key)).structuredContent.revision).toBe(0);
      expect(
        (await call("save_project", { ...key, snapshot, expectedRevision: 0 })).structuredContent.saved,
      ).toBe(true);
      expect((await call("save_project", { ...key, snapshot, expectedRevision: 0 })).isError).toBe(true);
      expect((await call("list_projects", { brandId })).structuredContent.projects).toEqual([
        { project: key.project, revision: 1 },
      ]);
      expect(
        (await call("preview_project", { ...key, longEdge: 320 })).structuredContent.placeholders,
      ).toHaveLength(1);
      await store.putOnce({ mode: "mock", brandId, jobId }, job);
      const picture = await call("preview_project", { ...key, longEdge: 320 });
      expect(picture.structuredContent).toMatchObject({ placeholders: [], saved: false, sourceRevision: 1 });
      expect(picture.content[1].mimeType).toBe("image/png");
      expect((await call("prepare_figma_handoff", { ...key, unit: "mm", expectedRevision: 2 })).isError).toBe(
        true,
      );
      const hand = (await call("prepare_figma_handoff", { ...key, unit: "mm", expectedRevision: 1 }))
        .structuredContent;
      expect(hand).toMatchObject({
        figmaWritten: false,
        sourceRevision: 1,
        fonts: ["Inter Regular"],
        snapshot: { views: [{ width: 96 }] },
      });
      expect(hand.snapshot.views[0].layers[1]).toMatchObject({
        size: 18.898,
        tracking: -1,
        outline: { width: 3.78, offset: 7.559 },
      });
    } finally {
      await db.close();
    }
  }, 30000);
});
