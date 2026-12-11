import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createMcp } from "./server";
import { localCore } from "./local";

async function start() {
  const server = createMcp(await localCore(), process.argv.includes("--review"));
  await server.connect(new StdioServerTransport());
}

start().catch(() => {
  console.error("Langvas konnte nicht starten. Bitte lokale Brand Kits und Schreibrechte für LANGVAS_HOME prüfen.");
  process.exitCode = 1;
});
