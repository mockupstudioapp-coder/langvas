import { styleWeight } from "./fonts";
import { researchSchema, checkResearch } from "./research";
import { z } from "zod";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { listAssets } from "@/contract/brand-kit";
import type { Sql } from "@/storage/sql";
import type { CreativeDirection } from "./creative";
import { publishOnce } from "./local-journal";
import { brandId, DirectionError } from "./memory";
import { visualId } from "./visual-store";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const label = z.string().trim().min(1).max(160);
const note = z.string().trim().min(1).max(1000);
const size = z.number().positive().max(100000);
const box = {
  id,
  x: z.number().min(-100000),
  y: z.number().min(-100000),
  rotation: z.number().min(-180).max(180).optional(),
  width: size,
  height: size,
};
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const layer = z.discriminatedUnion("kind", [
  z.strictObject({
    ...box,
    kind: z.literal("text"),
    text: note,
    font: label,
    fallback: z.strictObject({ family: label, style: label }).optional(),
    arc: z
      .strictObject({
        radius: size,
        side: z.enum(["top", "bottom"]),
        turn: z.number().min(-180).max(180).default(0),
      })
      .optional(),
    role: z.enum(["display", "body"]).optional(),
    style: label,
    size,
    color,
    tracking: z.number().min(-20).max(100).default(0),
    outline: z.strictObject({ color, width: size, offset: z.number().nonnegative() }).optional(),
    align: z.enum(["left", "center", "right"]).default("left"),
  }),
  z.strictObject({ ...box, kind: z.literal("fill"), color }),
  z.strictObject({
    ...box,
    kind: z.literal("image"),
    resource: id,
    fit: z.enum(["cover", "contain"]).default("contain"),
  }),
]);
export const projectKey = z.strictObject({ brandId, project: id, productId: brandId.optional() });
type Key = z.infer<typeof projectKey>;
export const snapshot = z.strictObject({
  intent: note,
  research: researchSchema.optional(),
  critique: z
    .array(
      z.strictObject({
        view: id,
        route: id.optional(),
        aspect: label,
        observation: note,
        action: z.enum(["keep", "change", "verify"]),
        reason: note,
      }),
    )
    .max(64)
    .optional()
    .describe("Sichtprüfung des Agenten, getrennt von menschlichen Bewertungen."),
  decisions: z.array(note).max(24).default([]),
  resources: z
    .array(
      z.strictObject({
        id,
        name: label,
        source: z.enum(["original", "concept", "pending"]),
        assetId: label.optional(),
        previewId: label
          .optional()
          .describe(
            "Nur für pending. ID eines Bildvorbilds aus get_creative_direction für die Skizze. Keine Originalfreigabe.",
          ),
        jobId: visualId.optional(),
        layerIndex: z.number().int().min(0).max(5).optional(),
        locator: note.optional().describe("Dauerhafte Referenz im Zielsystem, keine geheimen URLs."),
      }),
    )
    .max(40)
    .default([]),
  views: z
    .array(
      z.strictObject({
        id,
        medium: label,
        colorContext: id
          .optional()
          .describe("Optionale ID aus dem Markenprofil unter colorContexts. Gilt nur für diese Ansicht."),
        width: size,
        height: size,
        layers: z.array(layer).min(1).max(80),
      }),
    )
    .max(16)
    .default([]),
  mandatory: z.array(note).max(32).default([]),
  open: z.array(note).max(32).default([]),
});
type Snapshot = z.infer<typeof snapshot>;
export const projectWrite = projectKey.extend({ expectedRevision: z.number().int().nonnegative(), snapshot });
export const projectFilter = projectKey.omit({ project: true });
export interface Projects {
  list?(key: z.infer<typeof projectFilter>): Promise<{ project: string; revision: number }[]>;
  latest(key: Key): Promise<{ revision: number; snapshot: Snapshot } | null>;
  insert(key: Key, revision: number, data: Snapshot): Promise<boolean>;
}
const scope = (key: Key) => {
  const { brandId, productId, project } = projectKey.parse(key);
  return [brandId, productId ?? "@brand", project].join(".");
};
export function localProjects(home: string): Projects {
  const dir = (key: Key) => join(home, "projects", scope(key));
  return {
    async list(key) {
      const prefix = scope({ ...key, project: "x" }).slice(0, -1);
      const dirs = await readdir(join(home, "projects"), { withFileTypes: true }).catch((e) => {
        if (e.code === "ENOENT") return [];
        throw e;
      });
      const rows = [];
      for (const entry of dirs) {
        if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue;
        const project = entry.name.slice(prefix.length);
        if (!id.safeParse(project).success) continue;
        const current = await this.latest({ ...key, project });
        if (current) rows.push({ project, revision: current.revision });
      }
      return rows.sort((a, b) => a.project.localeCompare(b.project));
    },
    async latest(key) {
      const root = dir(key);
      const names = await readdir(root).catch((e) => {
        if (e.code === "ENOENT") return [] as string[];
        throw e;
      });
      const name = names
        .filter((n) => /^\d{10}\.json$/.test(n))
        .sort()
        .pop();
      if (!name) return null;
      return {
        revision: parseInt(name, 10),
        snapshot: snapshot.parse(JSON.parse(await readFile(join(root, name), "utf8"))),
      };
    },
    insert: (key, n, data) => publishOnce(dir(key), String(n).padStart(10, "0") + ".json", data),
  };
}
export function sqlProjects(sql: Sql): Projects {
  let ready: Promise<unknown> | undefined;
  const ensure = () =>
    (ready ??= sql
      .query(
        "create table if not exists langvas_projects (scope text, revision integer, data jsonb not null, primary key(scope,revision))",
      )
      .catch((e) => {
        ready = undefined;
        throw e;
      }));
  return {
    async list(key) {
      await ensure();
      return sql.query<{ project: string; revision: number }>(
        "select split_part(scope,'.',3) as project,max(revision) as revision from langvas_projects where split_part(scope,'.',1)=$1 and split_part(scope,'.',2)=$2 group by scope order by scope",
        [key.brandId, key.productId ?? "@brand"],
      );
    },
    async latest(key) {
      await ensure();
      const [row] = await sql.query<{ revision: number; data: Snapshot }>(
        "select revision,data from langvas_projects where scope=$1 order by revision desc limit 1",
        [scope(key)],
      );
      return row ? { revision: row.revision, snapshot: snapshot.parse(row.data) } : null;
    },
    async insert(key, n, data) {
      await ensure();
      return (
        (
          await sql.query(
            "insert into langvas_projects values ($1,$2,$3::jsonb) on conflict do nothing returning revision",
            [scope(key), n, JSON.stringify(data)],
          )
        ).length === 1
      );
    },
  };
}

function unique<T extends { id: string }>(items: T[]) {
  if (new Set(items.map((x) => x.id)).size !== items.length)
    throw new DirectionError("Doppelte ID im Projekt.");
}
// Coordinates are anchored at the top left. Positive angles rotate counterclockwise, as in outlineText.
export function crossesFrame(l: z.infer<typeof layer>, v: { width: number; height: number }) {
  const rad = (-(l.rotation ?? 0) * Math.PI) / 180;
  const cos = Math.cos(rad),
    sin = Math.sin(rad);
  return [0, l.width].some((x) =>
    [0, l.height].some((y) => {
      const px = l.x + x * cos - y * sin,
        py = l.y + x * sin + y * cos;
      return px < -1e-6 || py < -1e-6 || px > v.width + 1e-6 || py > v.height + 1e-6;
    }),
  );
}
export async function inspectProject(core: CreativeDirection, key: Key, raw: Snapshot, reading = false) {
  const kit = await core.brand(key.brandId);
  const product = core.identities.check({ ...key, brief: raw.intent });
  if (product && !key.productId)
    throw new DirectionError(
      "Dieses Projekt mit productId öffnen, damit getrennte Produktsprachen erhalten bleiben.",
    );
  const data = snapshot.parse(raw);
  if (data.research) checkResearch(data.research);
  unique(data.resources);
  unique(data.views);
  for (const item of data.critique ?? []) {
    if (
      !data.views.some((v) => v.id === item.view) ||
      (item.route && !data.research?.routes.some((r) => r.id === item.route))
    )
      throw new DirectionError(
        "Kritik muss auf eine vorhandene Ansicht und gegebenenfalls Richtung verweisen.",
      );
  }
  const issues = [...data.open];
  const assets = listAssets(kit);
  const additionalFonts = kit.additionalFonts ?? [];
  const families = new Set([...Object.values(kit.fonts), ...additionalFonts].map(f => f.family));
  for (const r of data.resources) {
    if (r.previewId && (r.source !== "pending" || r.jobId || r.locator))
      throw new DirectionError("Vorschau nur für eine offene Ressource ohne eigene Bildquelle verwenden.");
    if (r.layerIndex !== undefined && (!r.jobId || r.source !== "concept"))
      throw new DirectionError("Ebenenindex braucht einen Konzeptauftrag.");
    if (r.source === "original") {
      const available = assets.some((a) => a.id === r.assetId && a.approval === "approved" && a.src);
      if (reading && !available) {
        issues.push("Original nicht mehr verfügbar · " + r.name);
        r.source = "pending";
        delete r.assetId;
        continue;
      }
      if (r.jobId || r.locator || !available)
        throw new DirectionError("Original nur über eine verfügbare, freigegebene Markenasset-ID einbinden.");
    } else {
      if (r.assetId) throw new DirectionError("Entwürfe sind keine Markenassets.");
      if (r.source === "pending" || (!r.jobId && !r.locator)) issues.push("Quelle offen · " + r.name);
    }
  }
  for (const v of data.views) {
    unique(v.layers);
    const context = kit.colorContexts?.find((c) => c.id === v.colorContext);
    if (v.colorContext && !context) issues.push(v.id + " · Farbkontext unbekannt · " + v.colorContext);
    const palette = new Set(
      [...Object.values(kit.colors), ...Object.values(context?.colors ?? {})].map((c) => c.toLowerCase()),
    );
    for (const l of v.layers) {
      if (l.kind === "image" && !data.resources.some((r) => r.id === l.resource))
        throw new DirectionError("Unbekannte Bildreferenz.");
      if (crossesFrame(l, v)) issues.push(v.id + " · Beschnitt prüfen · " + l.id);
      if (l.kind === "text" && !families.has(l.font))
        issues.push(v.id + " · Ersatzschrift prüfen · " + l.font);
      if (l.kind === "text") {
        if (l.arc && (Array.from(l.text).length > 80 || l.text.includes("\n") || l.rotation))
          throw new DirectionError("Bogentext auf eine kurze Zeile begrenzen und mit turn drehen.");
        if (l.fallback)
          issues.push(
            v.id +
              " · Falls " +
              l.font +
              " " +
              l.style +
              " fehlt, Ersatz prüfen · " +
              l.fallback.family +
              " " +
              l.fallback.style,
          );
        const defaults = l.role ? [kit.fonts[l.role]] : Object.values(kit.fonts);
        const weight = styleWeight(l.style);
        if (weight === null || ![...defaults, ...additionalFonts].some(f => f.family === l.font && f.weights.includes(weight)))
          issues.push(v.id + " · Schriftschnitt prüfen · " + l.font + " " + l.style);
      }
      const colors =
        l.kind === "image" ? [] : [l.color, ...(l.kind === "text" && l.outline ? [l.outline.color] : [])];
      for (const value of colors)
        if (!palette.has(value.toLowerCase())) issues.push(v.id + " · Farbabweichung prüfen · " + value);
    }
    for (const text of data.mandatory)
      if (!v.layers.some((l) => l.kind === "text" && l.text.includes(text)))
        issues.push(v.id + " · Pflichttext fehlt · " + text);
  }
  return {
    schema: "langvas.project/v1",
    status: "draft",
    ...key,
    snapshot: data,
    issues: [...new Set(issues)],
    checks: [
      "Sichtprüfung am Zielort und Lesbarkeit",
      "Originale und Quellen verifizieren",
      "Keine automatische Markenfreigabe",
    ],
  };
}
