"use client";

import type { Design, Page } from "@/contract/design";
import type { JudgeResult } from "@/design-system/judge/rubric";
import { getBrandKit } from "@/design-system/kits";
import { FACT_LABEL, unsupportedFacts, type FactKey, type FactSource } from "@/design-space/briefing/sources";
import { Icon } from "@/design-space/editor/icons";
import { PageRenderer } from "@/design-space/renderer/PageRenderer";
import type { CheckResult, Job, Plan, RepairOutput, Route, StepName, VisualResult } from "@/pipeline/types";

/**
 * E1 „Briefing → Job läuft“ (Figma Seite 04): derselbe Rahmen wie der Editor. Links
 * erklärt der Assistent, was er entschieden hat und warum. In der Mitte wächst der
 * Entwurf, darüber die Job-Karte. Rechts stehen die Inhalte, die für alle Formate gelten.
 */

type RowStatus = "pending" | "running" | "done" | "failed";
const FORMAT_NAME: Record<string, string> = { "poster-a4": "Poster A4", "story-9x16": "Story" };
const PREVIEW_HEIGHT: Record<Page["format"], number> = { "poster-a4": 440, "story-9x16": 390 };

interface Row {
  label: string;
  steps: StepName[];
  detail: string;
}

export function JobView({ job, onRetry, onNew }: { job: Job; onRetry: () => void; onNew: () => void }) {
  const kit = getBrandKit(job.kitId);
  const out = <T,>(s: StepName) => job.steps[s]?.output as T | undefined;
  const route = out<Route>("route");
  const plan = out<Plan>("plan");
  const visual = out<VisualResult>("visual");
  const composed = out<Design>("compose");
  const check = out<CheckResult>("check");
  const judge = out<JudgeResult>("judge");
  const repair = out<RepairOutput>("repair");
  const finished = job.status === "done" || job.status === "needs_review";
  const design = job.result?.design ?? check?.design ?? composed;
  const formats = route?.formats ?? job.formats ?? ["poster-a4", "story-9x16"];
  const blocks = (job.result?.issues ?? check?.issues ?? []).filter((i) => i.severity === "block").length;
  const finalJudge = job.result?.judge ?? judge;
  const repairs = repair?.rounds.length ?? 0;

  const rows: Row[] = [
    { label: "Formate und Skills bestimmt", steps: ["route"], detail: route ? formats.map((f) => FORMAT_NAME[f]).join(", ") : "Briefing lesen, Fakten sichern" },
    {
      label: "Gestaltung geplant",
      steps: ["plan"],
      detail: [kit.isDesignSystem ? `${kit.examples.length} Markenbeispiele` : "neutraler Stil", plan && (plan.background === "navy" ? "Navy" : "Blau"), plan && (plan.visual.kind === "shape" ? "Kreis-Motiv" : plan.visual.kind === "asset" ? "Asset" : "Bild")].filter(Boolean).join(" · "),
    },
    {
      label: plan?.visual.kind === "generate" ? "Bildebene erzeugen" : "Bild wählen",
      steps: ["visual"],
      detail: visual ? (visual.note ?? (visual.kind === "image" ? (visual.assetRef ? "freigegebenes Asset" : "Bild erzeugt") : "Kreis-Motiv")) : plan?.visual.kind === "generate" ? "Nano Banana 3" : "Design System",
    },
    { label: "Dokument gesetzt", steps: ["compose"], detail: composed ? `${composed.pages.length} ${composed.pages.length === 1 ? "Seite" : "Seiten"} · ${composed.pages.reduce((n, p) => n + p.layers.length, 0)} Ebenen · Inhalte geteilt` : "Skills Poster und Story" },
    { label: "Regeln prüfen", steps: ["check"], detail: check ? `${check.fixesApplied.length} Korrekturen · ${check.issues.filter((i) => i.severity === "block").length} offen` : "Marke · Format · Element" },
    {
      label: "Design-Check",
      steps: ["judge", "repair"],
      detail: finalJudge && (repair?.done || finished)
        ? `${finalJudge.weighted.toFixed(1)} / 5${repairs ? ` nach ${repairs} ${repairs === 1 ? "Reparatur" : "Reparaturen"}` : ""}`
        : repairs ? `Reparaturrunde ${repairs} von 2` : "max. 2 Reparaturrunden",
    },
    { label: "Entwurf im Canvas", steps: [], detail: finished ? (blocks ? `${blocks} offene ${blocks === 1 ? "Stelle" : "Stellen"} markiert` : "keine offenen Stellen") : "offene Stellen markiert" },
  ];
  const statuses = rowStatuses(job, rows, finished);
  const current = statuses.findIndex((s) => s === "running" || s === "failed");
  const facts = route?.facts;
  const missing = unsupportedFacts(route?.sources);
  const doc = job.document;

  return (
    <div className="lv-app">
      <aside className="lv-assistant">
        <div className="lv-assistant-head"><span className="lv-logo-dot" /> Open Canvas</div>
        <div className="lv-assistant-body">
          {job.briefing.trim() && <div className="lv-bubble-user">{job.briefing}</div>}
          {doc && <div className="lv-bubble-doc"><Icon name="file" size={13} /> {doc.name} <small>{doc.text.length.toLocaleString("de-DE")} Zeichen{doc.truncated ? ", gekürzt" : ""}</small></div>}
          {route && doc && <span className="lv-chip"><Icon name="file" size={12} /> „{doc.name}“ gelesen</span>}
          {route && <span className="lv-chip"><Icon name="grid" size={12} /> Formate erkannt: {formats.map((f) => FORMAT_NAME[f]).join(" + ")}</span>}
          <span className="lv-chip"><Icon name="palette" size={12} /> {kit.isDesignSystem ? `${kit.examples.length} Markenbeispiele · Design System ${kit.name}` : "Neutraler Stil · ohne Design System"}</span>
          {facts && <span className="lv-chip"><Icon name="lock" size={12} /> Fakten gesichert: {factLabels(facts).join(", ")}</span>}
          <p className="lv-assistant-text">
            Ich baue den Entwurf jetzt als Job: {formats.map((f) => FORMAT_NAME[f]).join(" und ")}, Inhalte geteilt. Du kannst den Tab schließen, der Stand wird nach jedem Schritt gespeichert.
            {facts ? ` ${factLabels(facts).join(", ")} sind geschützt und ändern sich nicht.` : ""}
          </p>
          {missing.length > 0 && (
            <div className="lv-issue">
              <div className="lv-issue-title"><Icon name="alert" size={15} /> Bitte prüfen</div>
              <div className="lv-issue-detail">
                {missing.map((k) => FACT_LABEL[k]).join(", ")} {missing.length === 1 ? "steht" : "stehen"} so weder im Briefing{doc ? ` noch in „${doc.name}“` : ""}. Die KI hat {missing.length === 1 ? "den Wert" : "die Werte"} vielleicht umformuliert oder ergänzt. Rechts siehst du, was übernommen wurde.
              </div>
            </div>
          )}
          {plan && (
            <>
              <div className="lv-section-label">Entscheidung und Grund</div>
              <p className="lv-assistant-text">{plan.rationale}</p>
            </>
          )}
          {plan && plan.declinedWishes.length > 0 && (
            <div className="lv-issue"><div className="lv-issue-title"><Icon name="info" size={15} /> Nicht übernommen</div>{plan.declinedWishes.map((d) => <div key={d} className="lv-issue-detail">{d}</div>)}</div>
          )}
          {visual?.note && <p className="lv-footnote">{visual.note}</p>}
          {repair && repair.rounds.length > 0 && (
            <div className="lv-issue">
              <div className="lv-issue-title"><Icon name="sparkle" size={15} /> Design-Check: nachgebessert</div>
              {repair.rounds.map((r) => (
                <div key={r.round} className="lv-issue-detail">Runde {r.round}: {r.summary} {r.scoreAfter !== null ? `(${r.scoreBefore.toFixed(1)} → ${r.scoreAfter.toFixed(1)}${r.kept ? "" : ", verworfen"})` : ""}</div>
              ))}
            </div>
          )}
          <button className="lv-btn" style={{ alignSelf: "flex-start" }} onClick={onNew}><Icon name="sparkle" size={14} /> Neues Briefing</button>
        </div>
      </aside>

      <div className="lv-main">
        <header className="lv-topbar">
          <button className="lv-icon-btn" title="Neues Briefing" onClick={onNew}><Icon name="x" size={18} /></button>
          <div className="lv-title">
            <div className="lv-title-main">{plan?.title ?? "Entwurf wird erstellt"}</div>
            <div className="lv-title-sub">
              Job {shortId(job.id)} {finished ? "fertig" : job.status === "failed" ? "angehalten" : "läuft"}
              {!finished && current >= 0 ? ` · Schritt ${current + 1} von ${rows.length}` : ""} · nach jedem Schritt gespeichert
            </div>
          </div>
          <span className="lv-pill"><Icon name="grid" size={14} /> {formats.map((f) => FORMAT_NAME[f]).join(" + ")}</span>
          <div className="lv-spacer" />
          <span className="lv-pill"><Icon name="palette" size={14} /> {kit.isDesignSystem ? `Design System: ${kit.name}` : "Ohne Design System"}</span>
        </header>

        <div className="lv-workspace">
          <nav className="lv-rail">
            {[["sparkle", "KI"], ["grid", "Vorlagen"], ["shape", "Elemente"], ["text", "Text"], ["bookmark", "Brand"], ["download", "Uploads"], ["image", "Bilder"]].map(([icon, label]) => (
              <button key={label} className={`lv-rail-item ${label === "KI" ? "is-active" : ""}`} disabled={label !== "KI"}><Icon name={icon} size={18} /><span>{label}</span></button>
            ))}
          </nav>

          <div className="lv-canvas lv-job-canvas">
            <div className="lv-pages">
              {formats.map((f) => {
                const page = design?.pages.find((p) => p.format === f);
                return (
                  <div key={f} className="lv-page-col">
                    <div className="lv-page-label">{f === "poster-a4" ? "A4 Poster" : "Instagram Story"}</div>
                    {page && design ? (
                      <div className={`lv-page-frame ${finished ? "" : "is-growing"}`}>
                        <PageRenderer design={design} kit={kit} page={page} scale={PREVIEW_HEIGHT[f] / page.height} mode="edit" />
                      </div>
                    ) : (
                      <Skeleton format={f} accent={kit.colors.accent} visualRunning={statuses[2] === "running" && plan?.visual.kind === "generate" && f === "poster-a4"} />
                    )}
                  </div>
                );
              })}
            </div>

            <div className="lv-jobcard is-floating">
              <div className="lv-job-head">
                <div className="lv-issue-title">
                  <Icon name={finished ? "check" : job.status === "failed" ? "alert" : "loader"} size={16} className={finished || job.status === "failed" ? undefined : "lv-spin"} />
                  {finished ? "Entwurf fertig" : job.status === "failed" ? "Job angehalten" : "Entwurf wird erstellt"}
                </div>
                <span className="lv-title-sub">Job {shortId(job.id)}{job.provider === "mock" ? " · Test-Provider" : ""}</span>
              </div>
              <ol className="lv-steps">
                {rows.map((r, i) => {
                  const st = statuses[i];
                  const error = r.steps.map((s) => job.steps[s]?.error).find(Boolean);
                  return (
                    <li key={r.label} className={`is-${st}`}>
                      <Icon name={st === "done" ? "check" : st === "running" ? "loader" : st === "failed" ? "alert" : "circle"} size={15} className={st === "running" ? "lv-spin" : undefined} />
                      <span>{r.label}</span>
                      <small>{r.detail}</small>
                      {st === "failed" && error && <small className="lv-err">{error}</small>}
                    </li>
                  );
                })}
              </ol>
              <div className="lv-job-foot">
                {finished ? (
                  <a className="lv-btn-primary" href={`/editor?job=${job.id}`}>Im Editor öffnen{blocks ? ` · ${blocks} offene ${blocks === 1 ? "Stelle" : "Stellen"}` : ""}</a>
                ) : job.status === "failed" ? (
                  <button className="lv-btn-primary" onClick={onRetry}>Erneut versuchen</button>
                ) : null}
                <p className="lv-footnote">Nach jedem Schritt gespeichert. Schlägt ein Schritt fehl, steigt der Job dort wieder ein. Du kannst den Tab schließen.</p>
              </div>
            </div>
          </div>

          <ContentPanel design={design} route={route} plan={plan} docName={doc?.name} />
        </div>
        <div className="lv-bottombar">
          {formats.map((f, i) => (
            <span key={f} className={`lv-tab ${i === 0 ? "is-active" : ""}`}><Icon name={f === "poster-a4" ? "file" : "phone"} size={14} /> {i + 1} · {f === "poster-a4" ? "A4 Poster" : "Instagram Story"}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Status je Zeile: erledigt, läuft gerade (erste offene Zeile), angehalten oder offen. */
function rowStatuses(job: Job, rows: Row[], finished: boolean): RowStatus[] {
  let currentSet = false;
  return rows.map((r) => {
    const states = r.steps.map((s) => job.steps[s]?.status ?? "pending");
    if (!r.steps.length) return finished ? "done" : "pending";
    if (states.includes("failed") && job.status === "failed") return "failed";
    if (states.every((s) => s === "done")) return "done";
    if (!currentSet && job.status !== "failed") {
      currentSet = true;
      return "running";
    }
    if (!currentSet && job.status === "failed") {
      currentSet = true;
      return "failed";
    }
    return "pending";
  });
}

const shortId = (id: string) => id.replace(/^job_/, "").slice(0, 8).toUpperCase();

function factLabels(f: Route["facts"]): string[] {
  return [f.date && "Datum", f.place && "Ort", f.deadline && "Anmeldefrist", f.contact && "Kontakt"].filter(Boolean) as string[];
}

function Skeleton({ format, accent, visualRunning }: { format: Page["format"]; accent: string; visualRunning: boolean }) {
  const h = PREVIEW_HEIGHT[format];
  const w = format === "poster-a4" ? Math.round(h * 210 / 297) : Math.round(h * 9 / 16);
  return (
    <div className="lv-skeleton" style={{ width: w, height: h }}>
      {format === "poster-a4" && <i className="lv-skel-circle" style={{ background: accent }} />}
      {visualRunning && <span className="lv-skel-chip"><Icon name="image" size={12} /> Bildebene · Nano Banana 3</span>}
      <b style={{ width: "34%", top: "8%" }} />
      <b className="is-big" style={{ width: "72%", top: "45%" }} />
      <b className="is-big" style={{ width: "55%", top: "56%" }} />
      <b style={{ width: "50%", top: "72%" }} />
      <b style={{ width: "64%", top: "77%" }} />
      <b className="is-pill" style={{ width: "46%", top: "86%" }} />
    </div>
  );
}

const SLOT_FACT: Record<string, FactKey> = { date: "date", place: "place", cta: "deadline", contact: "contact" };

function ContentPanel({ design, route, plan, docName }: { design?: Design; route?: Route; plan?: Plan; docName?: string }) {
  type Field = { label: string; value: string; protected: boolean; shared: boolean; source?: FactSource };
  const src = (k: FactKey | undefined) => (k ? route?.sources?.[k] : undefined);
  let fields: Field[] = [];
  if (design) {
    const uses = (id: string) => design.pages.filter((p) => p.layers.some((l) => l.type === "text" && l.contentRef === id && !l.hidden)).length;
    fields = Object.values(design.content).map((f) => ({ label: f.label, value: f.value.replaceAll("|", "").replaceAll("\u00ad", ""), protected: f.protected, shared: uses(f.id) > 1, source: src(SLOT_FACT[f.id]) }));
  } else if (route) {
    const f = route.facts;
    fields = [
      ...(plan ? [{ label: "Headline", value: plan.slots.headline.replaceAll("|", ""), protected: false, shared: true }] : []),
      ...(f.date ? [{ label: "Datum", value: f.date, protected: true, shared: true, source: src("date") }] : []),
      ...(f.place ? [{ label: "Ort", value: f.place, protected: true, shared: true, source: src("place") }] : []),
      ...(f.deadline ? [{ label: "Anmeldung", value: `bis ${f.deadline}`, protected: true, shared: true, source: src("deadline") }] : []),
      ...(f.contact ? [{ label: "Kontakt", value: f.contact, protected: true, shared: false, source: src("contact") }] : []),
    ];
  }
  return (
    <aside className="lv-right">
      <div className="lv-panel-title">Inhalt</div>
      <div className="lv-panel-sub">Gilt für alle Formate</div>
      {fields.length === 0 && <div className="lv-panel-sub">Kommt, sobald das Briefing gelesen ist.</div>}
      {fields.map((f) => (
        <div key={f.label} className={`lv-field ${f.source && !f.source.from ? "is-missing" : ""}`}>
          <div className="lv-field-head">
            <span>{f.label}</span>
            {f.protected ? <Icon name="lock" size={12} /> : f.shared ? <Icon name="link" size={12} /> : null}
          </div>
          <div className="lv-field-value">{f.value}</div>
          {f.source && (
            f.source.from ? (
              <div className="lv-field-source" title={`${f.source.label}${f.source.quote ? `: „${f.source.quote}“` : ""}`}>
                <Icon name="check" size={11} /> {f.source.from === "briefing" ? "Aus dem Briefing" : "Aus dem Dokument"}
              </div>
            ) : (
              <div className="lv-field-source is-missing"><Icon name="alert" size={11} /> Nicht gefunden, bitte prüfen</div>
            )
          )}
        </div>
      ))}
      {fields.length > 0 && <p className="lv-legend">{docName ? `Aus dem Briefing und „${docName}“.` : "Aus dem Briefing."} Geschützte Felder ändert die KI nur mit deiner Zustimmung.</p>}
    </aside>
  );
}
