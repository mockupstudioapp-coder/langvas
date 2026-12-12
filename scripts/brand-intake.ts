import { basename, join } from "node:path";
import { lstat, readdir } from "node:fs/promises";
import { readParts } from "@/mcp/intake";
import { configuredIdentities, inspectBrandSources, intakeInput } from "@/headless/identity";
import { DirectionError } from "@/headless/memory";

async function* files(input: string, folders: string[] = []): AsyncGenerator<{ input: string; folders: string[] }> {
  if (/^https?:\/\//i.test(input)) { yield { input, folders }; return; }
  const meta = await lstat(input);
  if (meta.isSymbolicLink()) return;
  if (meta.isFile()) { yield { input, folders }; return; }
  if (!meta.isDirectory()) return;
  if (folders.length >= 20) throw new DirectionError("Tief verschachtelten Ordner separat prüfen.");
  const entries = await readdir(input,{ withFileTypes:true });
  for (const entry of entries.sort((a,b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
    if (entry.isDirectory() || (entry.isFile() && /\.(pdf|ai|png|jpe?g|webp|study\.json)$/i.test(entry.name))) {
      yield* files(join(input,entry.name),[...folders,basename(input)]);
    }
  }
}

async function run() {
  const map = configuredIdentities();
  const inputs = [...new Set(process.argv.slice(2))];
  if (!inputs.length) throw new DirectionError("Dateien, Ordner oder URLs als Argumente übergeben.");
  const sections: Record<string,unknown>[] = [];
  const comparisons: ReturnType<typeof inspectBrandSources>[] = [];
  const seen = new Set<string>();
  type Part = ReturnType<typeof intakeInput.parse>["parts"][number];
  let pending: Part[] = [];
  function flush() {
    if (!pending.length) return;
    comparisons.push(inspectBrandSources({ parts:pending },map));
    pending = [];
  }
  function failed(index: number, input: string, e: unknown) {
    sections.push({ index, file:/^https?:/i.test(input) ? undefined : input,
      error:e instanceof DirectionError ? e.message : "Quelle nicht lesbar. Bitte Vorschau prüfen." });
    process.exitCode = 1;
  }
  for (const [index,root] of inputs.entries()) {
    try {
      let found = false;
      for await (const { input, folders } of files(root)) {
        found = true;
        try {
          const parts = await readParts(input);
          if (!parts.length) throw new DirectionError("Keine Abschnitte gefunden.");
          for (let offset=0; offset<parts.length; offset+=2000) {
            const batch = intakeInput.parse({ parts:parts.slice(offset,offset+2000).map(p => ({
              ...p, path:[...folders,...p.path ?? []],
            })) });
            sections.push({ index, parts:batch.parts, preview:inspectBrandSources(batch,map) });
            for (const part of batch.parts) {
              const key = JSON.stringify([part.source,part.locator]);
              if (seen.has(key)) continue;
              seen.add(key);
              pending.push(part);
              if (pending.length === 2000) flush();
            }
          }
        } catch (e) { failed(index,input,e); }
      }
      if (!found) throw new DirectionError("Keine unterstützten Dateien gefunden.");
    } catch (e) { failed(index,root,e); }
  }
  flush();
  console.log(JSON.stringify({ sections, comparisons }, null, 2));
}
run().catch(e => {
  console.error(e instanceof DirectionError ? e.message : "Produktzuordnung prüfen.");
  process.exitCode = 1;
});
