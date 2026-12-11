import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DocumentError, extractDocument, tidy } from "@/design-space/briefing/extract";
import { briefingInput, factSources, factSupport, quoteFor, unsupportedFacts } from "@/design-space/briefing/sources";
import { createJob, runJob } from "@/pipeline/run";
import type { Route } from "@/pipeline/types";
import type { LlmProvider } from "@/pipeline/providers";
import { MockLlm } from "@/pipeline/mock";
import { getBrandKit } from "@/design-system/kits";

const fixture = (f: string) => new Uint8Array(readFileSync(path.join(import.meta.dirname, "fixtures", f)));

describe("Briefing-Dokument lesen", () => {
  it("Word (.docx)", async () => {
    const doc = await extractDocument("briefing.docx", "", fixture("briefing.docx"));
    expect(doc.kind).toBe("docx");
    expect(doc.text).toContain("am Donnerstag, 17.12., ab 16:00 Uhr feiern wir im Innenhof von Haus B.");
    expect(doc.text.split("\n").length).toBeGreaterThanOrEqual(5);
    expect(doc.truncated).toBe(false);
  });

  it("PDF", async () => {
    const doc = await extractDocument("briefing.pdf", "application/pdf", fixture("briefing.pdf"));
    expect(doc.kind).toBe("pdf");
    expect(doc.text).toContain("Innenhof von Haus B");
    expect(doc.text).toContain("anna.berg@nordlicht.example");
  });

  it("Text", async () => {
    const doc = await extractDocument("briefing.txt", "text/plain", fixture("briefing.txt"));
    expect(doc.text.startsWith("Weihnachtsmarkt im Werk Nord")).toBe(true);
  });

  it("PDF ohne Text (Scan) sagt, was los ist", async () => {
    await expect(extractDocument("scan.pdf", "application/pdf", fixture("scan.pdf"))).rejects.toThrow(/Scan/);
  });

  it("alte Word-Datei und fremde Formate werden abgelehnt", async () => {
    await expect(extractDocument("alt.doc", "application/msword", new Uint8Array([1, 2, 3]))).rejects.toThrow(/\.docx/);
    await expect(extractDocument("bild.png", "image/png", new Uint8Array([1, 2, 3]))).rejects.toBeInstanceOf(DocumentError);
  });

  it("sehr lange Dokumente werden gekürzt", async () => {
    const long = new TextEncoder().encode("Zeile mit Text.\n".repeat(3000));
    const doc = await extractDocument("lang.txt", "text/plain", long);
    expect(doc.truncated).toBe(true);
    expect(doc.text.length).toBe(20_000);
    expect(doc.chars).toBeGreaterThan(20_000);
  });

  it("räumt Leerzeichen auf und behält Zeilen", () => {
    expect(tidy("a  \t b\r\n\r\n\r\n\r\nc d")).toBe("a b\n\nc d");
  });
});

describe("Fakten mit Quelle", () => {
  const src = "am Donnerstag, 17.12., ab 16:00 Uhr feiern wir im Innenhof von Haus B.\nAnmeldung bitte bis 10. Dezember bei Anna Berg (anna.berg@nordlicht.example).";

  it("andere Schreibweise zählt als gefunden", () => {
    expect(factSupport("Do, 17. Dezember · ab 16 Uhr", src)).toBe(true);
    expect(factSupport("Innenhof Haus B", src)).toBe(true);
    expect(factSupport("10.12.", src)).toBe(true);
    expect(factSupport("anna.berg@nordlicht.example", src)).toBe(true);
  });

  it("ergänzter Wochentag zählt nicht als Inhalt", () => {
    expect(factSupport("Do, 17. Dezember", "Wir feiern am 17. Dezember.")).toBe(true);
  });

  it("falsche Zahl oder fremder Ort fällt auf", () => {
    expect(factSupport("Do, 18. Dezember · ab 16 Uhr", src)).toBe(false);
    expect(factSupport("Do, 17. Dezember · ab 17 Uhr", src)).toBe(false);
    expect(factSupport("Kantine", src)).toBe(false);
    expect(factSupport("", src)).toBe(false);
  });

  it("Zitat: die passende Zeile", () => {
    expect(quoteFor("Do, 17. Dezember · ab 16 Uhr", src)).toBe("am Donnerstag, 17.12., ab 16:00 Uhr feiern wir im Innenhof von Haus B.");
  });

  it("Briefing geht vor Dokument, fehlende Fakten werden markiert", () => {
    const sources = factSources(
      { date: "Do, 17. Dezember · ab 16 Uhr", place: "Innenhof Haus B", deadline: "10.12.", contact: "Max Muster" },
      "Weihnachtsmarkt am 17. Dezember ab 16 Uhr, Details im Dokument.",
      { name: "Einladung.docx", text: src },
    );
    expect(sources.date).toMatchObject({ from: "briefing", label: "Briefing" });
    expect(sources.place).toMatchObject({ from: "document", label: "Einladung.docx" });
    expect(sources.deadline?.from).toBe("document");
    expect(sources.contact).toEqual({ from: null, label: "nicht gefunden" });
    expect(unsupportedFacts(sources)).toEqual(["contact"]);
  });

  it("Modelle lesen Briefing und Dokument", () => {
    expect(briefingInput({ briefing: "Poster bitte.", document: { name: "a.txt", text: "Inhalt" } })).toBe("Poster bitte.\n\nAngehängtes Dokument „a.txt“:\nInhalt");
    expect(briefingInput({ briefing: "", document: { name: "a.txt", text: "Inhalt" } })).toBe("Angehängtes Dokument „a.txt“:\nInhalt");
    expect(briefingInput({ briefing: "Nur Text" })).toBe("Nur Text");
  });
});

describe("Pipeline mit Dokument", () => {
  const document = {
    name: "Einladung Weihnachtsmarkt.docx",
    text: "Weihnachtsmarkt im Werk Nord\nam Donnerstag, 17. Dezember, ab 16 Uhr im Innenhof Haus B.\nGlühwein, Waffeln, Chor.\nAnmeldung bis 10.12.",
  };

  it("Fakten aus dem Dokument, Quelle am Inhalt", async () => {
    const job = await runJob(createJob({ briefing: "Bitte Poster und Story für unseren Weihnachtsmarkt.", document, kitId: "nordlicht" }));
    expect(job.status === "done" || job.status === "needs_review").toBe(true);
    const route = job.steps.route.output as Route;
    expect(route.facts.place).toBe("Innenhof Haus B");
    expect(route.sources?.date).toMatchObject({ from: "document", label: document.name });
    expect(route.sources?.place?.from).toBe("document");
    const content = job.result!.design.content;
    expect(content.date.source).toBe(document.name);
    expect(content.place.source).toBe(document.name);
    expect(content.cta?.source).toBe(document.name);
    expect(content.headline.source).toBeUndefined();
  });

  it("nur Dokument, ohne Briefing-Text", async () => {
    const job = await runJob(createJob({ briefing: "", document, kitId: "neutral" }));
    expect(job.status === "done" || job.status === "needs_review").toBe(true);
    expect((job.steps.route.output as Route).sources?.date?.from).toBe("document");
  });

  it("erfundener Fakt wird als nicht gefunden markiert, Job läuft weiter", async () => {
    const kit = getBrandKit("nordlicht");
    const base = new MockLlm({ briefing: document.text, kit });
    const llm: LlmProvider = {
      name: "fake",
      async json(call) {
        if (call.role === "router") {
          const r = await base.json(call);
          return { ...(r as Route), facts: { ...(r as Route).facts, contact: "Max Muster · Durchwahl 123" } } as never;
        }
        return new MockLlm({ briefing: document.text, kit, route: undefined }).json(call);
      },
    };
    const job = createJob({ briefing: "Poster bitte", document, kitId: "nordlicht" });
    const after = await runJob(job, { llm }, { stopAfter: "route" });
    const route = after.steps.route.output as Route;
    expect(route.sources?.contact).toEqual({ from: null, label: "nicht gefunden" });
    expect(after.status).not.toBe("failed");
  });

  it("ohne Datum und Ort: Fehler nennt Briefing und Dokument", async () => {
    const job = await runJob(createJob({ briefing: "Mach was Schönes", document: { name: "leer.txt", text: "Hallo zusammen" }, kitId: "nordlicht" }));
    expect(job.steps.route.error).toBe("Datum oder Ort fehlen im Briefing und im Dokument");
  });
});
