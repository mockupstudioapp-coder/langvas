import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { publishOnce } from "@/headless/local-journal";
import { brandId, DirectionError } from "@/headless/memory";
import { analyzeStudy, studyId, studyInput, type Study } from "@/headless/synthesis";

const digest = (data: Study) => createHash("sha256").update(JSON.stringify(data)).digest("hex");

export function localStudies(home: string) {
  const dir = (brand: string) => join(home, "studies", brandId.parse(brand));
  async function get(brand: string, id: string) {
    const path = join(dir(brand), studyId.parse(id) + ".json");
    try {
      const data = studyInput.parse(JSON.parse(await readFile(path, "utf8")));
      if (data.brandId === brand && digest(data) === id) return data;
    } catch { /* Do not expose private paths or file contents. */ }
    throw new DirectionError("Studie für diese Marke fehlt oder wurde verändert.");
  }
  return {
    get,
    async save(raw: Study) {
      const data = studyInput.parse(raw);
      const { contexts } = analyzeStudy(data);
      const id = digest(data);
      const created = await publishOnce(dir(data.brandId), id + ".json", data);
      if (!created) await get(data.brandId, id);
      return { brandId: data.brandId, studyId: id, contexts, created };
    },
    async list(brand: string) {
      const names = await readdir(dir(brand)).catch(err => {
        if (err.code === "ENOENT") return [] as string[];
        throw err;
      });
      return names.filter(n => /^[a-f0-9]{64}\.json$/.test(n)).sort().map(n => n.slice(0, -5));
    },
  };
}

export type Studies = ReturnType<typeof localStudies>;
