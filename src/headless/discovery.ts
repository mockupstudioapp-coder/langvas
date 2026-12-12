import { z } from "zod";
import { SignificanceSchema } from "@/contract/brand-essence";
import { DirectionError } from "./memory";
import type { Visual, visualGroups } from "./visual-groups";

const roles = ["family","weight","outline","ground","foreground","accent"] as const;
type Role = typeof roles[number];
const labels: Record<Role,string> = {
  family:"Titelschrift", weight:"Schriftgewicht", outline:"Titelkontur",
  ground:"Grundfläche", foreground:"Titelfarbe", accent:"Akzentfarbe",
};

export const meaning = z.strictObject({
  role:z.enum(roles),
  significance:SignificanceSchema,
  strength:z.enum(["fixed","strong","lean","option","avoid"]).optional(),
  origin:z.enum(["person","guideline"]),
  reason:z.string().trim().min(1).max(500),
}).describe("Nur explizite Angaben einer Person oder eines Leitfadens zur gemessenen Rolle dieses Motivs. Keine Schätzung aus Häufigkeit.");

type Input = { visual?:Visual; campaign?:string; meanings?:z.infer<typeof meaning>[] };
type Route = { productIds:string[]; brandId?:string; bucket:string };
type Groups = ReturnType<typeof visualGroups>;
type Question = { kind:string; question:string; indices:number[]; options:string[] };

function measure(inputs:Input[], indices:number[], trace:Map<number,number>) {
  return roles.flatMap(role => {
    const known = new Set<number>();
    const values = new Map<string,{ value:string|number|boolean; indices:number[]; examples:Set<number> }>();
    for (const i of indices) {
      const value = inputs[i].visual?.[role];
      if (value === undefined) continue;
      const key = String(value).normalize("NFKC").toLowerCase();
      const item = values.get(key) ?? { value, indices:[], examples:new Set<number>() };
      const example = trace.get(i)!;
      known.add(example);
      item.examples.add(example);
      item.indices.push(i);
      values.set(key,item);
    }
    return [...values.values()].map(item => {
      const evidence = item.indices.flatMap(i => (inputs[i].meanings ?? [])
        .filter(m => m.role === role).map(m => ({ index:i,...m })));
      const importance = new Set(evidence.map(e => e.significance));
      const strengths = new Set(evidence.flatMap(e => e.strength ?? []));
      const conflict = importance.size > 1 || strengths.size > 1;
      return { role, value:item.value, indices:item.indices, frequency:{ observed:item.examples.size, measured:known.size },
        significance:conflict ? undefined : evidence[0]?.significance,
        strength:conflict ? undefined : strengths.values().next().value,
        status:conflict ? "conflict" : evidence.length ? "declared" : "observed", evidence };
    });
  });
}

export function discover(inputs:Input[], routes:Route[], groups:Groups, names:Map<string,string>) {
  const questions: Question[] = [];
  const asked = new Set<string>();
  function ask(key:string,q:Question) {
    if (asked.has(key)) return;
    asked.add(key);
    questions.push(q);
  }
  const subject = (ids:string[]) => ids.map(id => names.get(id) ?? id).join(" / ");
  const sample = (indices:number[]) => indices.slice(0,3);
  const isolated = groups.isolated.filter(i => inputs[i].meanings?.length).map(index => ({
    index, findings:measure(inputs,[index],new Map([[index,index]])),
  }));
  const scopes = groups.groups.flatMap((group,groupIndex) => {
    const trace = new Map<number,number>();
    group.exampleIndices.forEach((list,id) => list.forEach(i => trace.set(i,id)));
    // A shared look is safe to compare. Interpretations stay with their own product and context.
    const subsets = new Map<string,number[]>();
    for (const i of group.indices) {
      const r = routes[i];
      const key = JSON.stringify([r.brandId,r.productIds,r.bucket === "contextual",inputs[i].campaign,r.productIds.length > 1 ? i : null]);
      const list = subsets.get(key) ?? [];
      list.push(i);
      subsets.set(key,list);
    }
    const clear = group.indices.filter(i => routes[i].productIds.length === 1);
    const products = [...new Set(clear.map(i => routes[i].productIds[0]))].sort();
    const label = subject(products);
    const ambiguous = group.indices.filter(i => routes[i].productIds.length > 1);
    if (ambiguous.length) ask("ambiguous/"+groupIndex,{ kind:"ambiguous",indices:sample(ambiguous),
      question:"Welches Produkt bestimmt die Gestaltung dieser Motive?",
      options:["Einzelnes Produkt zuordnen","Gemeinsame Aktion","Offenlassen"] });
    if (products.length > 1) {
      const witnesses = products.map(id => clear.find(i => routes[i].productIds[0] === id)!);
      ask("shared/"+products.join(","),{ kind:"shared-style", indices:witnesses,
        question:"Welche Gestaltung teilen sich "+label+" tatsächlich?",
        options:["Ein gemeinsames Profil","Nur einzelne Elemente","Eigenständige Profile","Zuordnung prüfen"] });
    }
    return [...subsets.values()].map(indices => {
      const {brandId,productIds,bucket} = routes[indices[0]];
      return { groupIndex, indices, brandId, productIds, campaign:inputs[indices[0]].campaign, contextual:bucket === "contextual",
        examples:new Set(indices.map(i => trace.get(i))).size, findings:measure(inputs,indices,trace) };
    });
  });

  // One comparison per product/profile, never a new profile just for a second style.
  const bySubject = new Map<string,typeof scopes>();
  for (const s of scopes) {
    const keys = s.productIds.length === 1 ? ["product/"+s.productIds[0]] : [];
    if (s.brandId && s.productIds.length <= 1) keys.push("brand/"+s.brandId);
    for (const key of keys) {
      const list = bySubject.get(key) ?? [];
      list.push(s);
      bySubject.set(key,list);
    }
  }
  for (const s of [...scopes,...isolated]) {
    for (const f of s.findings.filter(f => f.status === "conflict")) {
      ask("conflict/"+f.indices[0]+"/"+f.role,{ kind:"conflict", indices:f.evidence.map(e => e.index),
        question:"Die Angaben für "+labels[f.role]+" ("+f.value+") widersprechen sich. Welche gilt hier?",
        options:["Leitfaden prüfen","Geltungsbereiche trennen","Offenlassen"] });
    }
  }
  for (const [key,list] of bySubject) {
    const styles = new Set(list.map(s => s.groupIndex));
    if (styles.size < 2) continue;
    const product = key.startsWith("product/");
    const id = key.split("/")[1];
    if (!product && list.every(s => s.productIds.length === 1 && s.productIds[0] === list[0].productIds[0])) continue;
    const label = product ? names.get(id) : "Profil "+id;
    const examples = [...styles].map(g => list.find(s => s.groupIndex === g)!);
    const witnesses = examples.map(s => s.indices[0]);
    const families = [...new Set(examples.flatMap(s => s.findings.filter(f => f.role === "family").map(f => f.value)))];
    const cue = families.length > 1 ? " mit unterschiedlichen Titelschriften ("+families.slice(0,3).join(", ")+")" : "";
    ask(key,{ kind:"different-styles", indices:witnesses,
      question:"Für "+label+" sehe ich "+styles.size+" Stile"+cue+". Wann gilt welcher?",
      options:["Kampagne oder Saison","Unterschiedliche Medien","Frühere Gestaltung","Eigene Produktprofile","Offenlassen"] });
  }

  for (const [i,g] of groups.groups.entries()) {
    if (g.indices.every(n => routes[n].productIds.length > 1)) continue;
    const label = subject(g.productIds) || "Stil "+(i+1);
    if (g.examples === 1) {
      ask("template/"+i,{ kind:"single-example",indices:sample(g.indices),
        question:"Die Varianten für "+label+" scheinen auf eine Vorlage zurückzugehen. Wo gilt diese Gestaltung?",
        options:["Nur für diese Aktion","Auch in anderen Anwendungen","Weiteres Beispiel prüfen"] });
    } else if (!g.productIds.length || (g.productIds.length === 1 && !g.brandIds.length)) {
      ask("owner/"+(g.productIds[0] ?? i),{ kind:"unassigned",indices:sample(g.indices),
        question:"Zu welchem Designprofil gehört "+label+"?",
        options:["Bestehendes Profil","Eigenes Profil","Kampagnenvariante","Offenlassen"] });
    }
  }
  for (const s of scopes) {
    if (s.examples < 2 || s.productIds.length > 1) continue;
    const accent = s.findings.find(f => f.role === "accent" && f.status === "observed");
    if (!accent) continue;
    const label = subject(s.productIds) || "Stil "+(s.groupIndex+1);
    ask("accent/"+s.indices[0],{ kind:"significance",indices:sample(accent.indices),
      question:"Woran würde man "+label+" ohne die Akzentfarbe "+accent.value+" noch erkennen? Welche Rolle spielt sie?",
      options:["Markenzeichen","Wichtig für den Grundstil","Unterstützend","Nur für diese Aktion","Unklar"] });
  }
  const priority = ["conflict","ambiguous","different-styles","shared-style","single-example","unassigned","significance"];
  questions.sort((a,b) => priority.indexOf(a.kind)-priority.indexOf(b.kind));
  return { scopes, isolated, questions:questions.slice(0,3), deferred:questions.slice(3),
    policy:"Vorschau je Stil und Produkt. Die Häufigkeit zählt nur gemessene Beispiele. Bedeutung und Verbindlichkeit erfordern eigene Belege. Keine automatische Übernahme." };
}

export function validateMeanings(part: Input) {
  for (const m of part.meanings ?? []) {
    if (part.visual?.[m.role] === undefined) throw new DirectionError("Bedeutung ohne Messwert für "+labels[m.role]+".");
  }
}
