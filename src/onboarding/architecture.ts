import { z } from "zod";
import type { CreativeDirection } from "@/headless/creative";
import { Identities, portfolio } from "@/headless/identity";
import { brandId, DirectionError } from "@/headless/memory";
import { nodeId, workspaceId, type NodeInput } from "./schema";
import type { Onboarding } from "./session";
import { hash } from "./state";

export const architectureInput = z.strictObject({
  workspaceId,
  bindings: z.array(z.strictObject({ nodeId, brandId: brandId.optional() })).max(250),
  save: z.boolean().default(false),
  previewId: z.string().optional(),
});

const snapshot = z.strictObject({
  revision: z.number().int().nonnegative(),
  groups: z.array(z.strictObject({ workspaceId, products: portfolio })),
  // A retired product ID may still occur in approved memory or old projects.
  owners: z.array(z.strictObject({ id: nodeId, workspaceId })),
});
type Snapshot = z.infer<typeof snapshot>;

async function current(core: CreativeDirection) {
  return snapshot.parse((await core.onboarding?.latestArchitecture?.()) ?? { revision: 0, groups: [], owners: [] });
}

function resolve(core: CreativeDirection, data: Snapshot) {
  return new Identities(portfolio.parse([...core.baseIdentities.products, ...data.groups.flatMap(g => g.products)]));
}

export async function refreshArchitecture(core: CreativeDirection) {
  if (core.onboarding?.latestArchitecture) core.identities = resolve(core, await current(core));
}

export async function publishArchitecture(
  onboarding: Onboarding, core: CreativeDirection, raw: z.input<typeof architectureInput>, review: boolean,
) {
  const input = architectureInput.parse(raw);
  if (input.save && !review) throw new DirectionError("Nur im Review kann die Markenarchitektur veröffentlicht werden.");
  const ws = input.workspaceId;
  const file = await onboarding.load(ws);
  if (!file.name) throw new DirectionError("Unbekannte Onboarding-Akte.");
  const before = await current(core);
  const nodes = new Map<string, NodeInput>();
  for (const d of file.decisions)
    if (!d.revoked && d.decision.type === "node") nodes.set(d.decision.node.id, d.decision.node);
  const owners = new Map(before.owners.map(o => [o.id, o.workspaceId]));
  const products = portfolio.parse(input.bindings.map(b => {
    const n = nodes.get(b.nodeId);
    if (!n || n.active === false) throw new DirectionError("Unbekannter oder inaktiver Knoten: " + b.nodeId);
    if (owners.has(n.id) && owners.get(n.id) !== ws)
      throw new DirectionError("Produkt-ID ist für eine andere Organisation reserviert.");
    owners.set(n.id, ws);
    return { id: n.id, name: n.name, aliases: n.aliases, parentId: n.parentId, brandId: b.brandId };
  }));
  const byId = new Map(products.map(p => [p.id, p]));
  for (const p of products)
    if (p.parentId && !byId.has(p.parentId))
      throw new DirectionError("Übergeordneten Knoten mit aufnehmen: " + p.parentId);
  new Identities(products);
  for (const p of products) {
    if (!p.brandId || !nodes.get(p.id)?.ownIdentity) continue;
    let parent = p.parentId;
    while (parent) {
      const ancestor = byId.get(parent)!;
      if (ancestor.brandId === p.brandId)
        throw new DirectionError("Eigenständige Designsprache braucht ein separates Profil: " + p.id);
      parent = ancestor.parentId;
    }
  }
  const previous = before.groups.find(g => g.workspaceId === ws)?.products ?? [];
  const groups = before.groups.filter(g => g.workspaceId !== ws);
  if (products.length) groups.push({ workspaceId: ws, products });
  const next = {
    revision: before.revision + 1, groups,
    owners: Array.from(owners, ([id, workspaceId]) => ({ id, workspaceId })),
  };
  const identities = resolve(core, next);
  for (const id of new Set(products.map(p => p.brandId))) if (id) await core.brand(id);
  const previewId = hash([ws, file.revision, before, products, core.baseIdentities.products]);
  const result = { workspaceId: ws, previous, products, previewId };
  if (!input.save) return { ...result, saved: false, revision: before.revision };
  if (input.previewId !== previewId || !(await onboarding.journal.appendArchitecture?.(next.revision, next)))
    throw new DirectionError("Vorschau fehlt oder ist veraltet. Bitte Zuordnung erneut prüfen.");
  core.identities = identities;
  return { ...result, saved: true, revision: next.revision };
}
