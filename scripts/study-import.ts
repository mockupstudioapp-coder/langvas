import { readFile } from "node:fs/promises";
import { studyInput } from "@/headless/synthesis";
import { localHome } from "@/mcp/local";
import { localStudies } from "@/mcp/studies";

async function run() {
  const path = process.argv[2];
  if (!path) throw Error();
  const data = studyInput.parse(JSON.parse(await readFile(path, "utf8")));
  const result = await localStudies(localHome()).save(data);
  console.log(JSON.stringify(result, null, 2));
}
run().catch(() => {
  console.error("Import fehlgeschlagen. JSON-Datei, Messdaten und Schreibrechte in LANGVAS_HOME prüfen.");
  process.exitCode = 1;
});
