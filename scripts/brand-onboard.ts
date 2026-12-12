/**
 * Local onboarding without an agent: reads files, folders or URLs into a brand workspace,
 * then prints what Langvas understood, what is open and the brand context for a brief.
 * Uses the same MCP tools an agent would call. No model calls, nothing leaves the machine
 * except reading the URLs you pass.
 *
 *   npm run brand:onboard -- <workspace> [paths or URLs ...] [--name "Marke"] [--brief "Aufgabe"] [--scope id] [--status legacy] [--json]
 *
 * Data lands in LANGVAS_HOME (default ~/.langvas), never in the repository.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMcp } from "@/mcp/server";
import { localCore } from "@/mcp/local";

const argv = process.argv.slice(2);
const flags: Record<string, string | true> = {};
const rest: string[] = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith("--")) { const next = argv[i + 1]; if (next && !next.startsWith("--")) { flags[a.slice(2)] = next; i++; } else flags[a.slice(2)] = true; }
  else rest.push(a);
}
const [workspace, ...inputs] = rest;
if (!workspace) {
  console.log("Aufruf: npm run brand:onboard -- <workspace> [Pfade oder URLs ...] [--name Marke] [--brief Aufgabe] [--scope id] [--status legacy|draft|external|reference|current] [--json]");
  process.exit(1);
}

async function main() {
  const core = await localCore();
  const server = createMcp(core);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "brand-onboard", version: "1.0" });
  await client.connect(b);
  const call = async (name: string, args: Record<string, unknown>) => {
    const out = await client.callTool({ name, arguments: args });
    if (out.isError) throw new Error((out.content as { text?: string }[]).map(c => c.text).join(" "));
    return out;
  };
  const json = flags.json === true;
  const text = (out: Awaited<ReturnType<typeof call>>) => (out.content as { type: string; text?: string }[]).filter(c => c.type === "text").map(c => c.text).join("\n");

  if (inputs.length) {
    const r = await call("ingest_brand_sources", {
      workspace, paths: inputs.filter(i => !/^https?:/.test(i)), urls: inputs.filter(i => /^https?:/.test(i)),
      ...(typeof flags.name === "string" ? { name: flags.name } : {}), ...(typeof flags.scope === "string" ? { scopeId: flags.scope } : {}),
      ...(typeof flags.status === "string" ? { status: flags.status } : {}),
    });
    const sc = r.structuredContent as { written: number; skipped: number; sources: { title: string; kind: string; status: string; support: string; findings: number; note?: string }[]; failed: { input: string; reason: string }[] };
    console.log(json ? JSON.stringify(sc, null, 2) : [
      "Eingelesen: " + sc.sources.length + " Quellen, " + sc.written + " neue Einträge, " + sc.skipped + " schon bekannt.",
      ...sc.sources.map(x => "  - " + x.title + " [" + x.kind + ", " + x.status + ", " + x.support + "] " + x.findings + " Befunde" + (x.note ? " (" + x.note + ")" : "")),
      ...sc.failed.map(f => "  ! " + f.input + ": " + f.reason),
    ].join("\n"));
  }
  const overview = await call("get_brand_understanding", { workspace, ...(typeof flags.scope === "string" ? { scopeId: flags.scope } : {}) });
  console.log(json ? JSON.stringify(overview.structuredContent, null, 2) : summary(overview.structuredContent as Overview));
  if (typeof flags.brief === "string") {
    const ctx = await call("get_brand_context", { workspace, brief: flags.brief, view: json ? "json" : "markdown", includeImages: false });
    console.log(json ? JSON.stringify(ctx.structuredContent, null, 2) : text(ctx));
  }
  await client.close();
}

type Overview = {
  workspace: { name: string; revision: number };
  architecture: { id: string; name: string; category?: string; parentId: string | null; inherits: Record<string, string>; sources: number; inheritanceHints?: { dimension: string; suggested: string }[] }[];
  sources: { byStatus: Record<string, number>; bySupport: Record<string, number> };
  knowledge: { scopeId: string; kinds: Record<string, number>; signatures: { subject: string; role?: string }[]; binding: unknown[]; philosophy: { stated: number; hypotheses: number };
    conflicts: { summary: string }[]; publish?: { ready: boolean; missing: string[] } }[];
  questions: { ask: { question: string; options: string[]; assumedMeanwhile: string }[]; deferred: unknown[] };
  references: { total: number };
};

function summary(o: Overview) {
  const out = ["", "# " + o.workspace.name + " (Stand " + o.workspace.revision + ")", "", "Quellen nach Status: " + Object.entries(o.sources.byStatus).map(([k, v]) => k + " " + v).join(", ") +
    ". Lesetiefe: " + Object.entries(o.sources.bySupport).map(([k, v]) => k + " " + v).join(", ") + ". Referenzen: " + o.references.total + ".", "", "## Bereiche"];
  for (const a of o.architecture) {
    const k = o.knowledge.find(x => x.scopeId === a.id);
    out.push("- " + a.name + (a.category ? " (" + a.category + ")" : "") + (a.parentId ? ", erbt: " + (Object.entries(a.inherits).map(([d, m]) => d + "=" + m).join(" ") || "unklar") : "") +
      (k ? ". " + Object.entries(k.kinds).map(([kk, v]) => kk + " " + v).join(", ") + "; Haltung belegt " + k.philosophy.stated + ", Hypothesen " + k.philosophy.hypotheses : ""));
    for (const s of k?.signatures ?? []) out.push("    Signatur: " + s.subject + (s.role ? " als " + s.role : ""));
    for (const c of k?.conflicts ?? []) out.push("    Widerspruch: " + c.summary);
    for (const h of a.inheritanceHints ?? []) out.push("    Vererbung " + h.dimension + ": Belege sprechen für " + h.suggested);
    if (k?.publish) out.push("    Als Profil nutzbar: " + (k.publish.ready ? "ja" : "noch nicht, es fehlt " + k.publish.missing.join(", ")));
  }
  out.push("", "## Fragen (höchstens drei)");
  for (const q of o.questions.ask) out.push("- " + q.question + (q.options.length ? " [" + q.options.join(" | ") + "]" : "") + " Bis dahin: " + q.assumedMeanwhile);
  if (o.questions.deferred.length) out.push("  (" + o.questions.deferred.length + " weitere zurückgestellt)");
  return out.join("\n");
}

main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
