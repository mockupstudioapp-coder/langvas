import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { rememberedImage, brandId, type JournalEvent, type Journal } from "./memory";
import { stage, visualKey, visualRecord, type VisualKey, type VisualStore } from "./visual-store";

/** Publish a complete file exclusively, including when two stdio clients share a home. */
export async function publishOnce(root: string, name: string, value: unknown) {
  return publishBytes(root, name, Buffer.from(JSON.stringify(value)));
}

export async function publishBytes(root: string, name: string, bytes: Buffer) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const tmp = join(root, randomUUID() + ".tmp");
  await writeFile(tmp, bytes, { flag: "wx", mode: 0o600 });
  try {
    await link(tmp, join(root, name));
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw e;
  } finally { await unlink(tmp); }
}

export function localVisualStore(home: string): VisualStore {
  const dir = (input: VisualKey) => {
    const key = visualKey.parse(input);
    return join(home, "visuals", key.brandId, key.mode, key.jobId);
  };
  return {
    async latest(key) {
      const root = dir(key);
      for (const n of [2, 1, 0]) {
        try {
          return visualRecord.parse(JSON.parse(await readFile(join(root, n + ".json"), "utf8")));
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        }
      }
      return null;
    },
    putOnce: (key, entry) => publishOnce(dir(key), stage(entry) + ".json", entry),
  };
}

export function localJournal(home: string): Journal {
  const dir = (brand: string) => join(home, "memory", brandId.parse(brand));
  return {
    saveImage:(brand,digest,bytes)=>publishBytes(dir(brand),rememberedImage.shape.digest.parse(digest)+".jpg",bytes),
    async readImage(brand,digest){
      return readFile(join(dir(brand),rememberedImage.shape.digest.parse(digest)+".jpg")).catch(e=>{
        if(e.code==="ENOENT")return null;
        throw e;
      });
    },
    async read(brand) {
      const root = dir(brand);
      const files = await readdir(root).catch(e => {
        if (e.code === "ENOENT") return [] as string[];
        throw e;
      });
      const names = files.filter(f => /^\d{10}\.json$/.test(f)).sort();
      const events: JournalEvent[] = [];
      for (const [i, name] of names.entries()) {
        if (parseInt(name, 10) !== i + 1) throw Error("Unvollständiges Markenjournal");
        events.push(JSON.parse(await readFile(join(root, name), "utf8")));
      }
      return events;
    },
    append: (brand, revision, event) => publishOnce(dir(brand), String(revision).padStart(10, "0") + ".json", event),
  };
}
