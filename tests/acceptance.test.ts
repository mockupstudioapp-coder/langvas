import { describe, expect, it } from "vitest";
import testset from "@/data/testset/weihnachtsmarkt.json";
import { checkFactsAgainstTestset, checkRun, reportMarkdown, sameFact, summarize, type TestBriefing } from "@/design-space/review/acceptance";
import { bleedFrom, pdfPageSizeMm, pngSize } from "@/design-space/export/preflight";
import { getBrandKit } from "@/design-system/kits";
import { createJob, runJob } from "@/pipeline/run";
import type { Job, Route } from "@/pipeline/types";

const briefings = testset.briefings as TestBriefing[];

describe("Abnahme: Prüfungen gegen das Testset", () => {
  it("gleiche Fakten trotz anderer Schreibweise, andere Zahl ist ein anderer Fakt", () => {
    expect(sameFact("17.12. · 16 Uhr", "Do, 17. Dezember · 16 Uhr")).toBe(true);
    expect(sameFact("Innenhof Haus B", "Innenhof, Haus B")).toBe(true);
    expect(sameFact("Thursday, December 17 · from 4 pm", "Thu, Dec 17 · from 4 pm")).toBe(true);
    expect(sameFact("10. Dezember", "11. Dezember")).toBe(false);
    expect(sameFact("Mara Kühn · Durchwahl 214", "Mara Kühn · Durchwahl 241")).toBe(false);
  });

  // Testprovider: zeigt, dass die Prüfungen auf allen 10 Briefings durchlaufen
  it("alle 10 Briefings mit dem Testprovider: Fakten, Formate, Freigaben, Prüfschleife", async () => {
    const reports = [];
    for (const b of briefings) {
      const job = await runJob(createJob({ briefing: b.text, kitId: b.kit, formats: b.formats as Job["formats"] }));
      const r = checkRun(job, b, getBrandKit(b.kit));
      expect(r.delivered, b.id).toBe(true);
      expect(r.facts.filter((f) => !f.ok), `${b.id} Fakten`).toEqual([]);
      expect(r.checks.filter((c) => !c.ok), `${b.id} Prüfungen`).toEqual([]);
      reports.push(r);
    }
    const crit = summarize(reports, briefings.length);
    expect(crit.find((c) => c.id === "facts")!.verdict).toBe("ok");
    expect(crit.find((c) => c.id === "deliver")!.verdict).toBe("ok");
    // Ohne Export-Prüfung und ohne Abbruch-Test bleiben diese offen statt grün
    expect(crit.find((c) => c.id === "resume")!.verdict).toBe("open");
    expect(reportMarkdown(reports, briefings.length, new Date(0))).toContain("| wm-09 Nur Story |");
  });

  it("erfundener Kontakt und geänderte Frist fallen auf", async () => {
    const b = briefings.find((x) => x.id === "wm-02")!;
    const job = await runJob(createJob({ briefing: b.text, kitId: b.kit }));
    const design = structuredClone(job.result!.design);
    design.content.contact = { id: "contact", label: "Kontakt", value: "Fragen? Max Muster · Durchwahl 999", protected: true };
    design.content.cta.value = "Jetzt anmelden bis 11.12. →";
    const facts = checkFactsAgainstTestset(design, job.steps.route.output as Route, b);
    expect(facts.find((f) => f.key === "contact")!.ok).toBe(false);
    expect(facts.find((f) => f.key === "deadline")!.ok).toBe(false);
  });

  it("Fakt fehlt auf einem Format: Datum muss auf Poster und Story stehen", async () => {
    const b = briefings[0];
    const job = await runJob(createJob({ briefing: b.text, kitId: b.kit }));
    const design = structuredClone(job.result!.design);
    const story = design.pages.find((p) => p.format === "story-9x16")!;
    for (const l of story.layers) if (l.type === "text" && l.contentRef === "date") l.hidden = true;
    const date = checkFactsAgainstTestset(design, job.steps.route.output as Route, b).find((f) => f.key === "date")!;
    expect(date.ok).toBe(false);
    expect(date.note).toContain("Story");
  });
});

describe("Abnahme: Export-Maße", () => {
  it("liest Blattgröße aus der MediaBox und rechnet den Beschnitt aus", () => {
    // A4 + 2 × 3 mm = 216 × 303 mm
    const w = (216 / 25.4) * 72, h = (303 / 25.4) * 72;
    const pdf = new TextEncoder().encode(`%PDF-1.4\n1 0 obj << /Type /Page /MediaBox [0 0 ${w.toFixed(2)} ${h.toFixed(2)}] >> endobj`);
    const sheet = pdfPageSizeMm(pdf)!;
    expect(sheet).toEqual({ widthMm: 216, heightMm: 303 });
    expect(bleedFrom(sheet, { width: 595.28, height: 841.89 })).toBe(3);
  });

  it("liest PNG-Maße aus dem Kopf", () => {
    const png = new Uint8Array(24);
    const v = new DataView(png.buffer);
    v.setUint32(16, 1080);
    v.setUint32(20, 1920);
    expect(pngSize(png)).toEqual({ width: 1080, height: 1920 });
  });
});
