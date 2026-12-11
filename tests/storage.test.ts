import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { weihnachtsmarkt as seed } from "@/data/designs/weihnachtsmarkt";
import { DesignSchema } from "@/contract/design";
import { createJob } from "@/pipeline/run";
import { databaseUrl, type Sql } from "@/storage/sql";
import { createMemoryStore, createSqlStore, type Store } from "@/storage/store";

const design = DesignSchema.parse({ ...seed, id: "job_test1" });
const record = (title: string) => ({ design: { ...design, title }, history: [], dismissed: [] });

function contract(name: string, make: () => Promise<Store>) {
  describe(name, () => {
    let store: Store;
    beforeAll(async () => {
      store = await make();
      await store.health();
    });

    it("neues Design bekommt Version 1, danach zählt es hoch", async () => {
      const a = await store.putDesign("job_a", record("A"), 0);
      expect(a).toMatchObject({ ok: true, version: 1 });
      const b = await store.putDesign("job_a", record("A2"), 1);
      expect(b).toMatchObject({ ok: true, version: 2 });
      const got = await store.getDesign("job_a");
      expect(got?.design.title).toBe("A2");
      expect(got?.version).toBe(2);
    });

    it("veraltete Version überschreibt nichts und bekommt die aktuelle Fassung", async () => {
      await store.putDesign("job_b", record("B1"), 0);
      await store.putDesign("job_b", record("B2"), 1);
      const stale = await store.putDesign("job_b", record("aus altem Tab"), 1);
      expect(stale.ok).toBe(false);
      if (!stale.ok) {
        expect(stale.current.version).toBe(2);
        expect(stale.current.design.title).toBe("B2");
      }
      // Neu anlegen über ein bestehendes Design (Version 0) ist auch ein Konflikt
      expect((await store.putDesign("job_b", record("neu"), 0)).ok).toBe(false);
      expect((await store.getDesign("job_b"))?.design.title).toBe("B2");
    });

    it("Verlauf und ausgeblendete Hinweise kommen zurück", async () => {
      const history = [{ id: "h1", label: "Headline größer", source: "ai", at: 1, changes: [], undone: false }];
      await store.putDesign("job_c", { design, history: history as never, dismissed: ["k1"] }, 0);
      const got = await store.getDesign("job_c");
      expect(got?.history).toEqual(history);
      expect(got?.dismissed).toEqual(["k1"]);
    });

    it("unbekanntes Design: null", async () => {
      expect(await store.getDesign("job_gibtsnicht")).toBeNull();
    });

    it("Jobs speichern und überschreiben", async () => {
      const job = createJob({ briefing: "Weihnachtsmarkt am 17. Dezember im Innenhof Haus B", kitId: "nordlicht" });
      await store.putJob(job);
      await store.putJob({ ...job, status: "running", log: ["route: ok"] });
      const got = await store.getJob(job.id);
      expect(got?.status).toBe("running");
      expect(got?.log).toEqual(["route: ok"]);
      expect(got?.briefing).toBe(job.briefing);
      expect(await store.getJob("job_nope")).toBeNull();
    });
  });
}

contract("Store mit Postgres (PGlite statt Neon)", async () => {
  const db = new PGlite();
  const sql: Sql = { query: async <T,>(text: string, params: unknown[] = []) => (await db.query(text, params)).rows as T[] };
  return createSqlStore(sql);
});
contract("Store im Speicher (lokal ohne Datenbank)", async () => createMemoryStore());

describe("Datenbank finden", () => {
  it("nimmt DATABASE_URL, sonst POSTGRES_URL oder eine Variable mit Präfix", () => {
    expect(databaseUrl({ DATABASE_URL: "postgres://a", POSTGRES_URL: "postgres://b" })?.name).toBe("DATABASE_URL");
    expect(databaseUrl({ POSTGRES_URL: "postgresql://b" })?.name).toBe("POSTGRES_URL");
    expect(databaseUrl({ STORAGE_DATABASE_URL_UNPOOLED: "postgres://x", STORAGE_DATABASE_URL: "postgres://c" })?.name).toBe("STORAGE_DATABASE_URL");
    expect(databaseUrl({ DATABASE_URL: "" })).toBeNull();
    expect(databaseUrl({ DATABASE_URL: "mysql://nope" })).toBeNull();
  });
});
