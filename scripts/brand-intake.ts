import { readParts } from "@/mcp/intake";
import { configuredIdentities, inspectBrandSources, intakeInput } from "@/headless/identity";
import { DirectionError } from "@/headless/memory";

async function run() {
  const map = configuredIdentities();
  const inputs = [...new Set(process.argv.slice(2))];
  if (!inputs.length) throw new DirectionError("Dateien oder URLs als Argumente übergeben.");
  // A single unreadable file must not discard the other inputs.
  const sections = [];
  for (const [index,input] of inputs.entries()) {
    try {
      const parts = await readParts(input);
      if (!parts.length) throw new DirectionError("Keine Abschnitte gefunden.");
      for (let offset=0; offset<parts.length; offset+=2000) {
        const batch = intakeInput.parse({ parts: parts.slice(offset,offset+2000) });
        sections.push({ index, parts: batch.parts, preview: inspectBrandSources(batch, map) });
      }
    } catch (e) {
      sections.push({ index, error: e instanceof DirectionError ? e.message : "Quelle nicht lesbar. Bitte Vorschau prüfen." });
      process.exitCode = 1;
    }
  }
  console.log(JSON.stringify({ sections }, null, 2));
}
run().catch(e => {
  console.error(e instanceof DirectionError ? e.message : "Produktzuordnung prüfen.");
  process.exitCode = 1;
});
