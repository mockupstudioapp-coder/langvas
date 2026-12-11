import { neon } from "@neondatabase/serverless";

/** Kleinste gemeinsame Schnittstelle: Neon (live) und PGlite (Tests) sprechen beide Postgres. */
export interface Sql {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}

/**
 * Welche Umgebungsvariable die Datenbank nennt. Die Neon-Integration in Vercel setzt
 * DATABASE_URL (und POSTGRES_URL); mit eigenem Präfix heißt sie z. B. STORAGE_DATABASE_URL.
 * Gibt nur den Namen preis, nie den Wert.
 */
export function databaseUrl(env: Record<string, string | undefined> = process.env): { name: string; url: string } | null {
  const preferred = ["DATABASE_URL", "POSTGRES_URL", "NEON_DATABASE_URL"];
  const names = [...preferred, ...Object.keys(env).filter((k) => /_DATABASE_URL$/.test(k) && !/UNPOOLED|UNAUTHENTICATED/.test(k)).sort()];
  for (const name of names) {
    const url = env[name];
    if (url && /^postgres(ql)?:\/\//.test(url)) return { name, url };
  }
  return null;
}

export function neonSql(url: string): Sql {
  const sql = neon(url);
  return { query: async <T,>(text: string, params: unknown[] = []) => (await sql.query(text, params)) as T[] };
}
