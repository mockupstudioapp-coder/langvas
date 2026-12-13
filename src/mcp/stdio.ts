import { localDirectorClaim } from "@/headless/director-claims";
import { localPreviewWriter } from "./preview-writer";
import { astraDirector } from "@/headless/astra";
import { localStudies } from "./studies";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createMcp } from "./server";
import { localCore, localHome } from "./local";
import { localVisualStore } from "@/headless/local-journal";
import { visualQueue } from "@/headless/visual-queue";

async function start() {
  const generate = astraDirector();
  const server = createMcp(await localCore(), process.argv.includes("--review"), visualQueue(localVisualStore(localHome())),
    process.env.LANGVAS_FIGMA_TOKEN?.trim(), localStudies(localHome()), localPreviewWriter(process.env.LANGVAS_PREVIEW_DIR),
    generate ? { generate, claim: localDirectorClaim(localHome()) } : undefined);
  await server.connect(new StdioServerTransport());
}

start().catch(() => {
  console.error("Langvas konnte nicht starten. Bitte lokale Brand Kits und Schreibrechte für LANGVAS_HOME prüfen.");
  process.exitCode = 1;
});
