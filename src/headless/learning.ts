import { createHash } from "node:crypto";
import { z } from "zod";
import type { CreativeDirection } from "./creative";
import { inspectBrandSources, intakeInput } from "./identity";
import { labels, learning, roles } from "./learning-schema";
import { DirectionError, eventSchema, feedback, scope, type Entry } from "./memory";

export const proposeLearning = z.strictObject({
  brandId:feedback.shape.brandId,
  version:feedback.shape.version,
  scope,
  parts:intakeInput.shape.parts.describe("Dieselben Abschnitte mit Messwerten und ausdrücklichen Aussagen wie bei der Vorschau."),
  source:learning.shape.source, locator:learning.shape.locator,
  role:z.enum(roles),
  supersedes:learning.shape.supersedes.describe("Nur zur ausdrücklich gewünschten Korrektur einer aktiven Freigabe."),
  save:z.boolean().default(false).describe("Nur auf Wunsch als offenen Vorschlag speichern. Standard ist die Vorschau."),
});

const key = (v:string) => v.trim().normalize("NFC").toLowerCase();

export async function checkLearningTarget(core:CreativeDirection, entry:Pick<Entry,"brandId"|"scope"|"learning">) {
  const kit = await core.brand(entry.brandId);
  if (entry.scope.productId) core.identities.check({brandId:entry.brandId,productId:entry.scope.productId,brief:""});
  const fact = entry.learning;
  if (!fact || fact.strength === "avoid") return;
  const value = key(String(fact.value));
  if (["ground","foreground","accent"].includes(fact.role) &&
      !Object.values(kit.colors).some(c => key(c) === value)) {
    const model = await core.catalog.essence?.(kit.id);
    if (!model?.fixed.colors.some(c => key(c.hex) === value))
      throw new DirectionError("Diese Farbe zuerst im Designprofil prüfen und freigeben.");
  }
  if (fact.role === "family" && ![...Object.values(kit.fonts), ...(kit.additionalFonts ?? [])].some(f => key(f.family) === value)) {
    const model = await core.catalog.essence?.(kit.id);
    if (!model?.fixed.fonts.some(f => key(f.family) === value))
      throw new DirectionError("Diese Schrift zuerst im Designprofil prüfen und freigeben.");
  }
}

// Recompute from the supplied observations. Never trust a client-provided group,
// frequency, significance score or proposed status. A preview has no side effects.
export async function proposeFromDiscovery(core:CreativeDirection, input:z.infer<typeof proposeLearning>) {
  const { brandId, version, parts, scope, source, locator, role, supersedes } = input;
  const output = inspectBrandSources({parts},core.identities);
  const index = parts.findIndex(p => p.source === source && p.locator === locator);
  const part = parts[index];
  if (!part || output.excluded.includes(index) || part.needsPreview)
    throw new DirectionError("Quelle fehlt, ist ausgeschlossen oder braucht noch eine Sichtprüfung.");
  const route = output.parts[index];
  if (route.productIds.length && (route.productIds.length !== 1 || route.brandId !== brandId ||
      route.productIds[0] !== scope.productId)) {
    throw new DirectionError("Die Produktzuordnung ist unklar oder der Geltungsbereich passt nicht zum Motiv.");
  }
  if (route.bucket === "contextual" && (scope.level !== "campaign" || !part.campaign ||
      key(part.campaign) !== key(scope.campaign))) {
    throw new DirectionError("Kampagnenbeleg nur mit passender Kampagne im Motiv und im Geltungsbereich verwenden.");
  }
  const {scopes,isolated} = output.discovery;
  const group = scopes.find(s => s.indices.includes(index)) ?? isolated.find(s => s.index === index);
  const finding = group?.findings.find(f => f.role === role && f.indices.includes(index));
  if (finding?.status === "conflict") throw new DirectionError("Widersprüchliche Angaben zuerst klären.");
  const evidence = finding?.evidence.filter(e => e.index === index);
  if (!finding || !evidence || evidence.length !== 1)
    throw new DirectionError("Genau eine ausdrückliche Aussage mit Begründung zur gemessenen Rolle angeben.");
  const {origin,reason,significance,strength} = evidence[0];
  const value = typeof finding.value === "string" && finding.value.startsWith("#")
    ? finding.value.toUpperCase() : finding.value;
  const fact = learning.parse({role,value,origin,significance,strength,source,locator,frequency:finding.frequency,supersedes});
  await checkLearningTarget(core,{brandId,scope,learning:fact});
  const label = typeof value === "boolean" ? (value ? "Titel mit Kontur" : "Titel ohne Kontur") : labels[role]+" "+value;
  const proposal = strength === "avoid" ? label+" vermeiden." : strength === "fixed" ? label+" verbindlich einsetzen."
    : strength === "strong" ? label+" bevorzugen." : strength === "lean" ? label+" als Tendenz." : label+" als Möglichkeit.";
  const designId = "source/"+createHash("sha256").update(JSON.stringify([source,locator])).digest("hex").slice(0,24);
  const event = eventSchema.parse({kind:"propose",at:new Date().toISOString(),data:{
    brandId, designId, version, scope, learning:fact, why:reason,
    aspect:["ground","foreground","accent"].includes(role) ? "color" : "typography",
    observation:label, proposal,
  }});
  if (!input.save) return { saved:false, preview:event.data };
  const result = await core.memory.record(event);
  return { saved:!result.duplicate,...result };
}
