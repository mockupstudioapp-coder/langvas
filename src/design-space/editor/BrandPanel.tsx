"use client";

import type { BrandKit } from "@/contract/brand-kit";
import type { Design, Page } from "@/contract/design";
import type { BrandApplyPlan, BrandChoice, BrandGroupId } from "@/design-system/apply-brand";
import { PageRenderer } from "@/design-space/renderer/PageRenderer";
import { Icon } from "./icons";

/**
 * Screen I „Design System nachträglich anwenden“: Vorher/Nachher auf der Leinwand,
 * rechts die Änderungen zum An- und Abwählen, links die Zusammenfassung im Assistenten.
 */

export type BrandView = "before" | "side" | "after";

export interface BrandCounts {
  auto: number;
  open: number;
  total: number;
  /** Kontrast-Konflikte im Ergebnis (werden nach dem Übernehmen offene Stellen). */
  conflicts: number;
}

export function BrandCanvas({
  before, beforeKit, after, afterKit, page, scale, view, onView, markers,
}: {
  before: Design; beforeKit: BrandKit; after: Design; afterKit: BrandKit; page: Page; scale: number;
  view: BrandView; onView: (v: BrandView) => void; markers: { n: number; layerId: string }[];
}) {
  const afterPage = after.pages.find((p) => p.id === page.id)!;
  return (
    <div className="lv-brand-canvas">
      <div className="lv-seg">
        {([["before", "Vorher"], ["side", "Nebeneinander"], ["after", "Nachher"]] as const).map(([v, label]) => (
          <button key={v} className={view === v ? "is-active" : ""} onClick={() => onView(v)}>{label}</button>
        ))}
      </div>
      <div className="lv-brand-row">
        {view !== "after" && (
          <figure className="lv-brand-fig">
            <div className="lv-page-frame">
              <PageRenderer design={before} kit={beforeKit} page={page} scale={scale} mode="edit" overlay={<Markers markers={markers} page={page} scale={scale} />} />
            </div>
            <figcaption>Vorher · {beforeKit.isDesignSystem ? beforeKit.name : "ohne Design System"}</figcaption>
          </figure>
        )}
        {view === "side" && <Icon name="arrow" size={22} className="lv-brand-arrow" />}
        {view !== "before" && (
          <figure className="lv-brand-fig">
            <div className="lv-page-frame">
              <PageRenderer design={after} kit={afterKit} page={afterPage} scale={scale} mode="edit" />
            </div>
            <figcaption className="is-blue">Nachher · {afterKit.isDesignSystem ? afterKit.name : "ohne Design System"}</figcaption>
          </figure>
        )}
      </div>
    </div>
  );
}

function Markers({ markers, page, scale }: { markers: { n: number; layerId: string }[]; page: Page; scale: number }) {
  return (
    <>
      {markers.map(({ n, layerId }) => {
        const l = page.layers.find((x) => x.id === layerId);
        if (!l) return null;
        const size = 20 / scale;
        // Oben rechts am sichtbaren Teil der Ebene, nie außerhalb der Seite
        const right = Math.min(l.x + l.w, page.width);
        const top = Math.max(l.y, 0);
        return (
          <div key={`${n}-${layerId}`} className="lv-brand-marker" style={{ left: Math.max(0, right - size * 1.2), top: Math.min(page.height - size, top + size * 0.3), width: size, height: size, fontSize: 11 / scale }}>
            {n}
          </div>
        );
      })}
    </>
  );
}

export function BrandPanel({
  plan, choice, kits, toKitId, counts, onKit, onChoice, onApply, onClose,
}: {
  plan: BrandApplyPlan | null; choice: BrandChoice; kits: { id: string; name: string }[]; toKitId: string | null; counts: BrandCounts;
  onKit: (id: string) => void; onChoice: (c: BrandChoice) => void; onApply: () => void; onClose: () => void;
}) {
  if (!plan || !toKitId) {
    return (
      <aside className="lv-right">
        <div className="lv-panel-title">Marke anwenden</div>
        <p className="lv-panel-sub">Dieses Design nutzt schon das einzige Design System. Weitere kommen mit dem Design-System-Anschluss.</p>
        <button className="lv-btn" onClick={onClose}>Zurück zum Editor</button>
      </aside>
    );
  }
  const toggle = (id: BrandGroupId) => onChoice({ ...choice, groups: { ...choice.groups, [id]: !choice.groups[id] } });
  const keep = (key: string) => onChoice({ ...choice, keep: choice.keep.includes(key) ? choice.keep.filter((k) => k !== key) : [...choice.keep, key] });
  const progress = counts.total ? counts.auto / counts.total : 0;
  return (
    <aside className="lv-right lv-brand-panel">
      <div className="lv-brand-head">
        <div className="lv-panel-title">Änderungen <span className="lv-muted">{counts.total}</span></div>
        <select className="lv-select" value={toKitId} onChange={(e) => onKit(e.target.value)} title="Design System">
          {kits.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
        </select>
      </div>
      <div className="lv-panel-sub">{counts.auto} automatisch angewendet · {counts.open} offen</div>
      <div className="lv-progress"><span style={{ width: `${Math.round(progress * 100)}%` }} /></div>

      <div className="lv-brand-groups">
        {plan.groups.map((g) => (
          <label key={g.id} className={`lv-brand-group ${g.available ? "" : "is-off"}`}>
            <div className="lv-brand-group-main">
              <span className="lv-brand-group-title">{g.label}</span>
              <span className="lv-brand-group-detail">
                {g.swatches.length > 0 && (
                  <span className="lv-swatches">
                    {g.swatches.slice(0, 4).map((s) => <i key={`f${s.from}`} style={{ background: s.from }} />)}
                    <span>→</span>
                    {g.swatches.slice(0, 4).map((s) => <i key={`t${s.to}${s.from}`} style={{ background: s.to }} />)}
                  </span>
                )}
                {g.detail}
              </span>
            </div>
            <input type="checkbox" className="lv-switch" checked={g.available && choice.groups[g.id]} disabled={!g.available} onChange={() => toggle(g.id)} />
          </label>
        ))}
      </div>

      {plan.open.length > 0 && (
        <>
          <div className="lv-section-label">Offen</div>
          {plan.open.map((o) => {
            const kept = choice.keep.includes(o.key);
            return (
              <div key={o.key} className="lv-issue">
                <div className="lv-issue-title"><Icon name="image" size={15} /> {o.title}</div>
                <div className="lv-issue-detail">{kept ? "Bleibt stehen, obwohl es nicht zum Design System passt." : o.detail}</div>
                <div className="lv-issue-actions">
                  <button className="lv-btn" onClick={() => keep(o.key)}>{kept ? "Doch ausblenden" : "Behalten"}</button>
                </div>
              </div>
            );
          })}
        </>
      )}

      <div className="lv-section-label">Bleibt gleich</div>
      <ul className="lv-brand-keeps">
        {plan.keeps.map((k) => <li key={k}><Icon name="check" size={13} /> {k}</li>)}
      </ul>
      {counts.conflicts > 0 && (
        <div className="lv-issue is-block"><div className="lv-issue-title"><Icon name="alert" size={15} /> {counts.conflicts} Kontrast-{counts.conflicts === 1 ? "Konflikt" : "Konflikte"} im Ergebnis</div><div className="lv-issue-detail">Werden nach dem Übernehmen als offene Stellen markiert.</div></div>
      )}

      <div className="lv-spacer" />
      <button className="lv-btn-primary lv-brand-apply" disabled={!counts.total} onClick={onApply}>
        {counts.total ? `${counts.total} ${counts.total === 1 ? "Änderung" : "Änderungen"} übernehmen` : "Nichts ausgewählt"}
      </button>
      <p className="lv-legend">Ein Schritt im Verlauf: Das Original lässt sich mit einem Klick zurückholen. <button className="lv-link" onClick={onClose}>Abbrechen</button></p>
    </aside>
  );
}

export function BrandSummary({
  plan, contentSafe, onAll, onColorsOnly, onClose,
}: {
  plan: BrandApplyPlan; contentSafe: boolean; onAll: () => void; onColorsOnly: () => void; onClose: () => void;
}) {
  return (
    <div className="lv-brandsum">
      <div className="lv-bubble-user">Bring das Design bitte auf {plan.toName}, Inhalt bleibt.</div>
      <span className="lv-chip"><Icon name="palette" size={12} /> Gegen {plan.toName} geprüft · {plan.deviations} {plan.deviations === 1 ? "Abweichung" : "Abweichungen"}</span>
      <span className="lv-chip"><Icon name={contentSafe ? "lock" : "alert"} size={12} /> {contentSafe ? "Inhalt unverändert" : "Achtung: Inhalt würde sich ändern"}</span>
      <p className="lv-assistant-text">
        Texte und Aufbau bleiben. Ich übersetze nur Farben auf {plan.toName}
        {plan.groups.find((g) => g.id === "logo")?.available ? " und setze das Logo" : ""}.
        {plan.open.length > 0 ? ` ${plan.open.length === 1 ? "Ein Bild passt" : `${plan.open.length} Bilder passen`} nicht sicher zum System, ich habe ${plan.open.length === 1 ? "es" : "sie"} vorerst ausgeblendet. Du kannst ${plan.open.length === 1 ? "es" : "sie"} rechts behalten.` : ""}
      </p>
      <div className="lv-chip-row">
        <button className="lv-chip" onClick={onAll}><Icon name="check" size={12} /> Alle übernehmen</button>
        <button className="lv-chip" onClick={onColorsOnly}><Icon name="palette" size={12} /> Nur Farben</button>
        <button className="lv-chip" onClick={onClose}><Icon name="undo" size={12} /> Original behalten</button>
      </div>
    </div>
  );
}
