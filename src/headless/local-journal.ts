import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { brandId, type Event, type Journal } from "./memory";

/** Publish a complete file exclusively, including when two stdio clients share a home. */
export function localJournal(home: string): Journal {
  const dir = (brand: string) => join(home, "memory", brandId.parse(brand));
  return {
    async read(brand) {
      const root = dir(brand);
      const files = await readdir(root).catch(e => {
        if (e.code === "ENOENT") return [] as string[];
        throw e;
      });
      const names = files.filter(f => /^\d{10}\.json$/.test(f)).sort();
      const events: Event[] = [];
      for (const [i, name] of names.entries()) {
        if (parseInt(name, 10) !== i + 1) throw Error("Unvollständiges Markenjournal");
        events.push(JSON.parse(await readFile(join(root, name), "utf8")));
      }
      return events;
    },
    async append(brand, revision, event) {
      const root = dir(brand);
      await mkdir(root, { recursive: true, mode: 0o700 });
      const tmp = join(root, randomUUID() + ".tmp");
      await writeFile(tmp, JSON.stringify(event), { flag: "wx", mode: 0o600 });
      try {
        await link(tmp, join(root, String(revision).padStart(10, "0") + ".json"));
        return true;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
        throw e;
      } finally { await unlink(tmp); }
    },
  };
}
