import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, extname } from "node:path";
import { readFace, fontAudit } from "@/headless/fonts";
import { localCore, localHome } from "@/mcp/local";
import { brandId } from "@/headless/memory";

async function run() {
  const id = brandId.parse(process.argv[2]),
    path = process.argv[3];
  const core = await localCore();
  await core.brand(id);
  const ext = extname(path).toLowerCase();
  if (![".otf", ".ttf", ".woff", ".woff2"].includes(ext) || (await stat(path)).size > 16 * 1024 * 1024) throw Error();
  const bytes = await readFile(path);
  const face = readFace(bytes);
  const dir = join(localHome(), "fonts", id);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const dest = join(dir, face.sha256 + ext);
  await writeFile(dest, bytes, { flag: "wx", mode: 0o600 }).catch(async (e) => {
    if (e.code !== "EEXIST" || !(await readFile(dest)).equals(bytes)) throw e;
  });
  const audit = await fontAudit(core, { brandId: id });
  console.log(JSON.stringify({ face, requirements: audit.requirements }, null, 2));
}
run().catch(() => {
  console.error("Import fehlgeschlagen. Marke, Einzelschrift und LANGVAS_HOME prüfen.");
  process.exitCode = 1;
});
