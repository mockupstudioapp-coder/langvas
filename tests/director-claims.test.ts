import { PGlite } from "@electric-sql/pglite";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { localDirectorClaim, sqlDirectorClaim, type DirectorClaim } from "@/headless/director-claims";

const first = "ab12".repeat(16);
const second = "cd34".repeat(16);

async function compete(open: () => DirectorClaim) {
  const a = open(), b = open();
  for (const id of ["../private", first.toUpperCase(), first.slice(1), first + "0", "z".repeat(64)]) {
    await expect(a(id)).rejects.toThrow();
  }
  const claims = await Promise.all([a(first), b(first), a(first), b(first)]);
  expect(claims.filter(Boolean)).toHaveLength(1);
  expect(await open()(first)).toBe(false);
  expect(await b(second)).toBe(true);
  expect(await a(second)).toBe(false);
}

it("reserviert pro lokaler Vorschau nur einen Aufruf und veröffentlicht ausschließlich geschützte Prüfsummen", async () => {
  const home = await mkdtemp(join(tmpdir(), "lv-director-"));
  try {
    await compete(() => localDirectorClaim(home));
    const dir = join(home, "director-claims");
    expect((await stat(dir)).mode & 0o077).toBe(0);
    expect((await readdir(dir)).sort()).toEqual([first + ".json", second + ".json"]);
    for (const id of [first, second]) {
      const file = join(dir, id + ".json");
      expect((await stat(file)).mode & 0o077).toBe(0);
      expect(JSON.parse(await readFile(file, "utf8"))).toBe(id);
    }
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it("reserviert über mehrere SQL-Clients genau einmal und speichert nur die Prüfsumme", { timeout: 30000 }, async () => {
  const db = new PGlite();
  try {
    await compete(() => sqlDirectorClaim({
      query: async <T>(text: string, params?: unknown[]) => (await db.query<T>(text, params)).rows,
    }));
    expect((await db.query("select * from langvas_director_claims order by id")).rows).toEqual([
      { id: first }, { id: second },
    ]);
  } finally {
    await db.close();
  }
});
