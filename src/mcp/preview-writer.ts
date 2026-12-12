import { createHash } from "node:crypto";
import { publishBytes } from "@/headless/local-journal";
import type { PreviewWriter } from "@/headless/preview";

// Configured by the local host only. No path, URL or file name is accepted from a tool.
export function localPreviewWriter(dir?: string): PreviewWriter | undefined {
  if (!dir?.trim()) return;
  return async ({ info, png, snapshot }) => {
    const json = Buffer.from(JSON.stringify(snapshot, null, 2) + "\n");
    const version = createHash("sha256").update(json).update(png).digest("hex").slice(0, 16);
    const name = info.project + "-" + info.viewId + "-" + version;
    const files = { png: name + ".png", json: name + ".json" };
    await publishBytes(dir, files.json, json);
    await publishBytes(dir, files.png, png);
    return files;
  };
}
