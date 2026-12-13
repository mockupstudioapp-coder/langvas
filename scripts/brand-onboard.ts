import { basename, extname, join, relative } from "node:path";
import { lstat, readdir, readFile, stat } from "node:fs/promises";
import { readParts } from "@/mcp/intake";
import { localHome } from "@/mcp/local";
import { DirectionError } from "@/headless/memory";
import { Onboarding } from "@/onboarding/session";
import { localOnboarding } from "@/onboarding/store";
import { formatOf } from "@/onboarding/formats";
import type { SourceInput } from "@/onboarding/schema";

/**
 * Local, user-invoked import into an onboarding case file:
 *   npm run brand:onboard -- <workspace> "<Name>" <ordner|datei|url> …
 * Reads what Langvas can read itself (PDF, AI with PDF compatibility, PNG/JPEG/WebP,
 * websites, Figma with LANGVAS_FIGMA_TOKEN). Everything else is registered honestly as
 * not read. File dates come from the file system and are labelled as such.
 */
const readable = /\.(pdf|ai|png|jpe?g|webp|study\.json)$/i;

async function* walk(input: string, root: string): AsyncGenerator<string> {
  if (/^https?:\/\//i.test(input)) { yield input; return; }
  const meta = await lstat(input);
  if (meta.isSymbolicLink()) return;
  if (meta.isFile()) { yield input; return; }
  if (!meta.isDirectory() || relative(root, input).split("/").length > 20) return;
  for (const entry of (await readdir(input, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
    yield* walk(join(input, entry.name), root);
  }
}

async function run() {
  const [workspaceId, name, ...inputs] = process.argv.slice(2);
  if (!workspaceId || !name || !inputs.length) throw new DirectionError("Aufruf: npm run brand:onboard -- <workspace> \"<Name>\" <Ordner, Datei oder URL> …");
  const ob = new Onboarding(localOnboarding(localHome()));
  await ob.start({ workspaceId, name });
  const reports: unknown[] = [];
  for (const root of inputs) {
    for await (const file of walk(root, root)) {
      const web = /^https?:/i.test(file);
      const rel = web ? file : relative(root, file) || basename(file);
      const folders = web ? [] : relative(root, file).split("/").slice(0, -1);
      const kind = web ? "website" : /\.ai$/i.test(file) ? "illustrator" : /\.pdf$/i.test(file) ? "pdf" : /\.(png|jpe?g|webp)$/i.test(file) ? "image" : "other";
      const base: Omit<SourceInput, "parts"> = { id: (web ? "web/" : "file/") + rel.replace(/[^A-Za-z0-9_.:;/-]/g, "_").slice(0, 120), kind, title: basename(rel).slice(0, 160),
        locator: web ? file : rel, format: web ? undefined : extname(file).slice(1).toLowerCase() || undefined };
      if (!web) {
        const m = await stat(file);
        base.dates = [{ value: m.mtime.toISOString().slice(0, 10), basis: "file-metadata", meaning: "modified" }];
      }
      if (!web && !readable.test(file)) {
        reports.push({ file: rel, ...formatOf(base).info, registered: true });
        await ob.addSources({ workspaceId, sources: [{ ...base, kind: formatOf(base).format === "unknown" ? "other" : base.kind, parts: [] }] });
        continue;
      }
      try {
        const parts = await readParts(file);
        const image = !web && kind === "image" ? (await readFile(file)).toString("base64") : undefined;
        for (let i = 0; i < parts.length; i += 300) {
          const out = await ob.addSources({ workspaceId, sources: [{ ...base, complete: i + 300 >= parts.length, parts: parts.slice(i, i + 300).map((p, n) => ({
            id: String(p.locator).replace(/[^A-Za-z0-9_.:;/-]/g, "_").slice(0, 120) || "teil-" + (i + n), locator: p.locator.slice(0, 512),
            path: [...folders, ...(p.path ?? [])].slice(0, 24), text: (p.text ?? "").slice(0, 4000), ...(p.visual ? { visual: p.visual } : {}),
            ...(image && image.length < 400_000 ? { image } : {}),
          })) }] });
          reports.push(...out.sources);
        }
      } catch (e) {
        reports.push({ file: rel, error: e instanceof DirectionError ? e.message : "Quelle nicht lesbar." });
        process.exitCode = 1;
      }
    }
  }
  const { data } = await ob.review({ workspaceId, sections: ["architecture", "questions"], questionLimit: 5, includeImages: false });
  console.log(JSON.stringify({ reports, review: data }, null, 2));
}
run().catch(e => {
  console.error(e instanceof DirectionError ? e.message : String(e));
  process.exitCode = 1;
});
