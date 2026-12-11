"use client";

import type { Design } from "@/contract/design";
import type { LintIssue } from "@/design-system/lint/lint";
import { Icon } from "./icons";

/**
 * Offene Stellen (E3) und Hinweise. Eine offene Stelle ist ein Verstoß, der den Export
 * aufhält („sperren“). Ein Hinweis bremst nichts. Textänderungen kommen nur als
 * Vorschlag, den die Person übernimmt oder nicht.
 */

export function layerLabel(design: Design, issue: LintIssue): { layer: string; page: string } {
  const page = design.pages.find((p) => p.id === issue.pageId);
  const layer = page?.layers.find((l) => l.id === issue.layerId);
  if (!layer) return { layer: issue.ruleId === "facts" ? "Fakten" : "Design", page: "" };
  return { layer: layer.name, page: page?.name ?? "" };
}

export function OpenSpotCard({
  n, issue, design, onAccept, onFix, onDismiss, onFocus, compact,
}: {
  n: number; issue: LintIssue; design: Design; compact?: boolean;
  onAccept: () => void; onFix: () => void; onDismiss: () => void; onFocus: () => void;
}) {
  const where = layerLabel(design, issue);
  return (
    <div className={`lv-spot ${compact ? "is-compact" : ""}`} onMouseEnter={onFocus}>
      <div className="lv-spot-head">
        <span className="lv-spot-num">{n}</span>
        <span>Offene Stelle · {where.layer}{where.page ? ` (${where.page})` : ""}</span>
      </div>
      <div className="lv-issue-detail">{issue.title}. {issue.detail}</div>
      {issue.proposal && (
        <div className="lv-proposal">
          <div className="lv-section-label">Vorschlag</div>
          <div className="lv-proposal-before">{issue.proposal.before}</div>
          <div className="lv-proposal-after">{issue.proposal.after}</div>
          <div className="lv-footnote">{issue.proposal.note}</div>
        </div>
      )}
      <div className="lv-issue-actions">
        {issue.proposal && <button className="lv-btn-primary" onClick={onAccept}>{issue.proposal.label}</button>}
        {issue.fix && <button className={issue.proposal ? "lv-btn" : "lv-btn-primary"} onClick={onFix}>{issue.fix.label}</button>}
        <button className="lv-btn" onClick={onDismiss} title="Entscheidung wird gespeichert, der Export läuft dann trotzdem">Bewusst so lassen</button>
      </div>
    </div>
  );
}

export function HintCard({ issue, onFix, onDismiss, onFocus }: { issue: LintIssue; onFix: () => void; onDismiss: () => void; onFocus: () => void }) {
  return (
    <div className="lv-issue" onMouseEnter={onFocus}>
      <div className="lv-issue-title">
        <Icon name="info" size={15} /> {issue.title}
      </div>
      <div className="lv-issue-detail">{issue.detail}</div>
      <div className="lv-issue-actions">
        {issue.fix && <button className="lv-btn-primary" onClick={onFix}>{issue.fix.label}</button>}
        <button className="lv-btn" onClick={onDismiss}>Ignorieren</button>
      </div>
    </div>
  );
}

/** Nummern auf dem Canvas, in Seiteneinheiten (liegt im Overlay des PageRenderers). */
export function SpotMarkers({ spots, design, pageId, scale }: { spots: { n: number; issue: LintIssue }[]; design: Design; pageId: string; scale: number }) {
  const page = design.pages.find((p) => p.id === pageId);
  if (!page) return null;
  return (
    <>
      {spots
        .filter((s) => s.issue.pageId === pageId)
        .map(({ n, issue }) => {
          const layer = page.layers.find((l) => l.id === issue.layerId);
          if (!layer) return null;
          const size = 26 / scale;
          return (
            <div key={issue.key}>
              <div className="lv-spot-outline" style={{ left: layer.x, top: layer.y, width: layer.w, height: layer.h, borderWidth: 2 / scale }} />
              <div className="lv-spot-marker" style={{ left: Math.min(layer.x + layer.w, page.width) - size / 2, top: layer.y - size / 2, width: size, height: size, fontSize: 13 / scale, borderWidth: 2 / scale }}>
                {n}
              </div>
            </div>
          );
        })}
    </>
  );
}
