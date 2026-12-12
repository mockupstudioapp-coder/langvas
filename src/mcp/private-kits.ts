import sharp from "sharp";
import { z } from "zod";
import { BrandKitSchema, listAssets, type BrandKit } from "@/contract/brand-kit";
import type { Sql } from "@/storage/sql";
import type { Catalog } from "@/headless/creative";
import { brandId } from "@/headless/memory";

const file = z.string().regex(/^[\w-]{1,90}\.(?:jpg|jpeg|png|webp)$/i);
const payload = z.strictObject({
  kit: BrandKitSchema.extend({ id: brandId, isDesignSystem: z.literal(true).default(true) }),
  images: z.record(file, z.base64()).default({}),
});

// This table is deliberately separate from the public editor and its asset URLs.
function ensure(sql: Sql) {
  return sql.query(`create table if not exists langvas_private_kits (
    id text primary key, kit jsonb not null, images jsonb not null
  )`);
}

export async function validateKit(raw: unknown) {
  const { kit, images } = payload.parse(raw);
  const refs = new Set(kit.examples.filter((e) => e.focus?.length && e.src).map((e) => e.src));
  const names = Object.keys(images);
  if (names.length > 16 || names.length !== refs.size || listAssets(kit).some((a) => a.src))
    throw Error("Ungültige Quellen");
  for (const name of names) {
    if (!refs.has(name)) throw Error("Unbekannte Referenz");
    const picture = sharp(Buffer.from(images[name], "base64"), {
      limitInputPixels: 16_000_000,
      failOn: "error",
    });
    const { format, pages } = await picture.metadata();
    if (!format || !["jpeg", "png", "webp"].includes(format) || (pages ?? 1) !== 1) throw Error("Bildformat");
    await picture.clone().resize(16, 16).raw().toBuffer();
  }
  return { kit, images };
}

export async function installKit(
  sql: Sql,
  aliases: ReadonlyMap<string, string>,
  bundle: Awaited<ReturnType<typeof validateKit>>,
) {
  const { kit, images } = bundle;
  if (aliases.has(kit.id)) return "conflict";
  await ensure(sql);
  const args = [kit.id, JSON.stringify(kit), JSON.stringify(images)];
  const rows = await sql.query(
    "insert into langvas_private_kits(id,kit,images) values ($1,$2::jsonb,$3::jsonb) on conflict do nothing returning id",
    args,
  );
  if (rows.length) return "created";
  const same = await sql.query(
    "select id from langvas_private_kits where id=$1 and kit=$2::jsonb and images=$3::jsonb",
    args,
  );
  return same.length ? "unchanged" : "conflict";
}

export function privateCatalog(sql: Sql, published: Catalog, aliases: ReadonlyMap<string, string>): Catalog {
  // Requests are stateless. Cache lookups for one MCP call only.
  let ready: Promise<unknown> | undefined;
  const init = () => (ready ??= ensure(sql));
  const kits = new Map<string, Promise<BrandKit | null>>();
  const get = async (id: string) => {
    if (aliases.has(id)) return published.get(id);
    await init();
    const [row] = await sql.query<{ kit: unknown }>("select kit from langvas_private_kits where id=$1", [id]);
    return row ? BrandKitSchema.parse(row.kit) : null;
  };
  return {
    async list() {
      await init();
      const saved = await sql.query<{ id: string; name: string }>(
        "select id,kit->>'name' as name from langvas_private_kits order by id",
      );
      const visible = aliases.size ? await published.list() : [];
      return [...visible, ...saved.filter((row) => !aliases.has(row.id))];
    },
    get(id) {
      if (!kits.has(id)) kits.set(id, get(id));
      return kits.get(id)!;
    },
    async reference(id, src) {
      if (aliases.has(id)) return published.reference?.(id, src) ?? null;
      const kit = await this.get(id);
      if (!kit?.examples.some((e) => e.src === src && e.focus?.length)) return null;
      const [row] = await sql.query<{ image: string | null }>(
        "select images ->> $2::text as image from langvas_private_kits where id=$1",
        [id, src],
      );
      return row?.image ? Buffer.from(row.image, "base64") : null;
    },
    async assetImage(id, src) {
      return aliases.has(id) ? (published.assetImage?.(id, src) ?? null) : null;
    },
    async essence(id) {
      return aliases.has(id) ? (published.essence?.(id) ?? null) : null;
    },
    async install(kit) {
      const state = await installKit(sql, aliases, await validateKit({ kit, images: {} }));
      kits.delete(kit.id);
      return state;
    },
  };
}
