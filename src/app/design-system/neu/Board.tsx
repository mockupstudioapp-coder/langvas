"use client";

import { useEffect } from "react";
import type { DsQuestion } from "@/design-system/extract/decide";
import type { DsRun } from "@/design-system/extract/run";
import type { FocusKind } from "./Correct";
import s from "./ds.module.css";

/**
 * Brand Board rechts (Figma N1 bis N3): wächst live mit jedem Schritt.
 * Kacheln: Haltung und Prinzipien (breit), Logos, Farben, Schrift und Titelbau,
 * Bildstil, Tonalität, Skills. Offene Entscheidungen färben ihre Kachel gelb.
 */

type TileState = "empty" | "wait" | "run" | "done" | "ask";

const SHARE_FLEX = { dominant: 5, supporting: 2.5, accent: 1.2, rare: 0.7 } as const;
const MEDIUM_LABEL: Record<string, string> = { print: "Print", social: "Social", email: "E-Mail", presentation: "Slides", web: "Web", product: "Produkt" };
const FONT_HOSTS = /^https:\/\/(fonts\.googleapis\.com|use\.typekit\.net|fonts\.bunny\.net|p\.typekit\.net)\//;

export function weightName(w: number) {
  return w >= 900 ? "Black" : w >= 800 ? "ExtraBold" : w >= 700 ? "Bold" : w >= 600 ? "SemiBold" : w >= 500 ? "Medium" : w >= 400 ? "Regular" : "Light";
}

export function lum(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

export function openFor(questions: DsQuestion[], kinds: DsQuestion["kind"][], skipped: Set<string>) {
  return questions.filter((q) => kinds.includes(q.kind) && !q.answer && !skipped.has(q.id)).length;
}

function host(url: string) {
  try {
    const u = new URL(url);
    return u.hostname.replace(/^www\./, "") + (u.pathname.length > 1 ? u.pathname.replace(/\/$/, "") : "");
  } catch {
    return url;
  }
}

function Tile({ state, name, sub, children, wide, onClick, focused }: { state: TileState; name: string; sub: string; children?: React.ReactNode; wide?: boolean; onClick?: () => void; focused?: boolean }) {
  const cls = [s.tile, state === "empty" ? s.tileEmpty : "", state === "ask" ? s.tileAsk : "", wide ? s.tileWide : "", onClick ? s.tileClick : "", focused ? s.tileFocus : ""].join(" ");
  const click = onClick ? { onClick, role: "button", tabIndex: 0, title: "Korrigieren oder erklären", onKeyDown: (e: React.KeyboardEvent) => (e.key === "Enter" ? onClick() : undefined) } : {};
  const hint = onClick ? <span className={s.editHint}>Korrigieren</span> : null;
  if (wide)
    return (
      <div className={cls} {...click}>
        {children}
        {hint}
      </div>
    );
  return (
    <div className={cls} {...click}>
      {hint}
      <div className={s.visual}>{state === "empty" ? <span className={s.visualPlus}>+</span> : state === "run" && !children ? <span className={s.spinner} /> : state === "wait" ? null : children}</div>
      <div className={s.tileName}>{name}</div>
      <div className={`${s.tileSub} ${state === "ask" ? s.tileSubAmber : ""}`}>{sub}</div>
      {state === "done" && <span className={s.badgeDone}>✓</span>}
      {state === "run" && <span className={s.badgeRun}>…</span>}
    </div>
  );
}

export function Board({ run, skipped, deciding, focus, onFocus }: { run: DsRun | null; skipped: Set<string>; deciding: boolean; focus: FocusKind | null; onFocus: (k: FocusKind) => void }) {
  const b = run?.brand ?? null;
  const m = run?.measure ?? null;
  const steps = run?.steps;
  const done = (k: keyof DsRun["steps"]) => steps?.[k].status === "done";
  const order = ["measure", "look", "texts", "decide"] as const;
  const current = steps ? order.find((k) => steps[k].status !== "done") : undefined;
  /** Kachel wartet auf Schritt k: läuft er gerade, dreht sich etwas, sonst ruhig. */
  const isRun = (k: (typeof order)[number]) => current === k && steps?.[k].status !== "failed";
  const pending = (k: (typeof order)[number]): TileState => (isRun(k) ? "run" : "wait");
  const qs = deciding && run ? run.questions : [];
  const askState = (kinds: DsQuestion["kind"][], base: TileState): TileState => (openFor(qs, kinds, skipped) ? "ask" : base);
  const askSub = (kinds: DsQuestion["kind"][], sub: string) => {
    const n = openFor(qs, kinds, skipped);
    return n ? `${n} Entscheidung${n > 1 ? "en" : ""} offen` : sub;
  };
  const ess = run?.essence ?? null;
  /** Kacheln sind anklickbar, sobald das Modell steht. */
  const edit = (k: FocusKind) => (ess ? { onClick: () => onFocus(k), focused: focus === k } : {});

  // Hausschrift für das „Aa“ laden, aber nur von bekannten Schrift-Diensten
  const fontCss = (b?.fontCss ?? []).filter((u) => FONT_HOSTS.test(u)).slice(0, 3);
  useEffect(() => {
    const added: HTMLLinkElement[] = [];
    for (const href of fontCss) {
      if (document.querySelector(`link[data-ds-font="${CSS.escape(href)}"]`)) continue;
      const l = document.createElement("link");
      l.rel = "stylesheet";
      l.href = href;
      l.dataset.dsFont = href;
      document.head.appendChild(l);
      added.push(l);
    }
    return () => added.forEach((l) => l.remove());
  }, [fontCss.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps

  const stage = !run ? "empty" : deciding ? "deciding" : Object.values(run.steps).every((x) => x.status === "done") ? "ready" : "growing";
  const name = ess?.name ?? b?.name ?? null;

  // Logos
  const uploadLogos = (run?.input.uploads ?? []).filter((u) => /logo/i.test(u.origin) || u.src.endsWith(".png"));
  const logos = [...(m?.logos ?? []), ...uploadLogos.filter((u) => /logo/i.test(u.origin))];
  const logoAnswer = run?.questions.find((q) => q.id === "logo");
  const mainLogo = (logoAnswer && logos.find((l) => l.id === (logoAnswer.answer ?? logoAnswer.recommended))) ?? (run?.look?.logo.index != null ? m?.logos[run.look.logo.index] : null) ?? uploadLogos.find((u) => /logo/i.test(u.origin)) ?? logos[0] ?? null;
  const logoBg: string = (mainLogo && "onColor" in mainLogo && typeof mainLogo.onColor === "string" && mainLogo.onColor) || "#f4f3f0";

  // Farben
  const colors = ess?.fixed.colors.map((c) => ({ hex: c.hex, share: ess.color.uses.find((u) => u.color === c.id)?.share ?? "rare" })) ?? b?.colors.map((c) => ({ hex: c.hex, share: c.share })) ?? [];

  // Schrift
  const head = b?.fonts.find((f) => f.role === "Überschriften");
  const body = b?.fonts.find((f) => f.role === "Fließtext");
  // Angezeigte Namen aus dem Modell (nach Korrektur), gezeichnet wird mit der Website-Schrift
  const headName = ess?.fixed.fonts.find((f) => f.role === "Überschriften")?.family ?? head?.family;
  const bodyName = ess?.fixed.fonts.find((f) => f.role === "Fließtext")?.family ?? body?.family;
  const t = b?.title;
  const titleSub = t ? `Titel: ${weightName(t.weight)}, ${t.sizePx >= t.bodyPx * 3 ? "groß" : t.sizePx >= t.bodyPx * 2 ? "mittel" : "klein"}, ${t.case === "upper" ? "Versalien" : { left: "links", center: "mittig", right: "rechts", mixed: "gemischt" }[t.align]}` : head ? `${head.family}` : "keine Überschriften gefunden";

  // Bildstil
  const pics = [...(m?.images ?? []), ...(run?.input.uploads ?? []).filter((u) => !/logo/i.test(u.origin) && !u.src.endsWith(".png"))];
  const rawWorlds = run?.look?.imageWorlds ?? [];
  const worlds = ess ? ess.imageWorlds.filter((w) => w.name !== "Noch offen") : rawWorlds;
  const cover = rawWorlds[0]?.images?.[0] != null ? (pics[rawWorlds[0].images[0]] ?? pics[0]) : pics[0];

  // Haltung
  const texts = run?.texts ?? null;
  const stanceQ = run?.questions.find((q) => q.id === "stance");
  const stanceDropped = stanceQ?.answer === "none";
  const dark = [...(b?.colors ?? [])].filter((c) => c.surface + c.text + c.buttons * 0.05 > 0.01).sort((x, y) => lum(x.hex) - lum(y.hex))[0];
  const boxBg = dark && lum(dark.hex) < 0.12 ? dark.hex : "#1c1c1e";

  const stanceText: string | null = ess ? (ess.stance?.statement ?? null) : stanceDropped ? null : (texts?.stance?.statement ?? null);
  const stanceSrc = ess?.stance?.origin.source === "Erklärt in der Einrichtung" ? "von euch formuliert" : `${run?.checks?.stance ? `aus ${host((ess?.stance?.origin.source ?? texts?.stance?.source ?? "").replace(/^\s*Quelle\s*\d+\s*[:·–-]\s*/i, ""))}` : "abgeleitet, ohne wörtlichen Beleg"}${stanceQ?.answer === "yes" ? " · bestätigt" : ""}`;
  const princ = ess ? ess.principles.map((p) => ({ name: p.name, unsure: p.origin.method === "inferred" })) : (texts?.principles ?? []).map((p, i) => ({ name: p.name, unsure: run?.checks?.principles[i] === false }));
  const voiceAddr = ess?.voice.address ?? (texts && texts.voice.address.length <= 8 ? texts.voice.address : "");
  const voiceTone = ess?.voice.tone ?? texts?.voice.tone ?? [];
  const haltState: TileState = !run ? "empty" : !done("texts") ? pending("texts") : askState(["stance"], "done");
  const pillCls = stage === "ready" ? s.pillOk : stage === "empty" ? "" : s.pillBlue;
  const pill = stage === "empty" ? "wartet auf Quelle" : stage === "growing" ? "entsteht …" : stage === "deciding" ? "fast fertig" : "fertig";

  // Toast: was zuletzt dazukam
  const toast = !run ? null : done("decide") ? (deciding ? null : "Skills zugeordnet") : done("texts") ? "Haltung und Tonalität hinzugefügt" : done("look") ? "Bildstil hinzugefügt" : done("measure") ? "Logos, Farben und Schrift hinzugefügt" : null;

  return (
    <div className={s.preview}>
      <div className={s.board}>
        <div className={s.boardHead}>
          <span className={s.boardTitle}>
            {ess ? (
              <button className={s.nameBtn} onClick={() => onFocus("name")} title="Namen korrigieren">
                {name}
              </button>
            ) : (
              (name ?? "Dein")
            )}{" "}
            Design System
          </span>
          <span className={`${s.pill} ${pillCls}`}>{pill}</span>
        </div>
        <div className={s.grid}>
          {/* Haltung und Prinzipien */}
          <Tile wide state={haltState} name="Haltung und Prinzipien" sub="" {...edit("haltung")}>
            {haltState === "empty" ? (
              <>
                <div className={s.stanceBox} style={{ background: "#f4f3f0", display: "grid", placeItems: "center" }}>
                  <span className={s.visualPlus}>+</span>
                </div>
                <div className={s.wideRight}>
                  <div className={s.tileName} style={{ margin: 0 }}>Haltung und Prinzipien</div>
                  <div className={s.tileSub} style={{ margin: "2px 0 0" }}>wartet auf Quelle</div>
                  <div className={s.wideHint}>Wofür die Marke steht und woran man das sieht. Hilft bei allem, wofür es keine Vorgabe gibt.</div>
                </div>
              </>
            ) : haltState === "run" || haltState === "wait" ? (
              <>
                <div className={s.stanceBox} style={{ background: boxBg, color: "#fff", position: "relative" }}>
                  <span className={s.stanceCap}>HALTUNG</span>
                  <div className={s.skelBox} style={{ top: 34 }}>
                    <div className={s.skel} style={{ background: "rgba(255,255,255,.18)", width: "90%" }} />
                    <div className={s.skel} style={{ background: "rgba(255,255,255,.18)", width: "60%" }} />
                  </div>
                </div>
                <div className={s.wideRight}>
                  <div className={s.tileName} style={{ margin: 0 }}>Haltung und Prinzipien</div>
                  <div className={s.tileSub} style={{ margin: "2px 0 8px" }}>{haltState === "run" ? "wird aus euren Texten gelesen …" : "wartet …"}</div>
                  <div className={s.skel} style={{ width: "70%", marginBottom: 8 }} />
                  <div className={s.skel} style={{ width: "55%", marginBottom: 8 }} />
                  <div className={s.skel} style={{ width: "62%" }} />
                  {haltState === "run" && <span className={s.badgeRun} style={{ top: 6, bottom: "auto", right: 6 }}>…</span>}
                </div>
              </>
            ) : (
              <>
                <div className={s.stanceBox} style={{ background: stanceText ? boxBg : "#f4f3f0", color: stanceText ? "#fff" : "var(--muted)" }}>
                  <span className={s.stanceCap}>HALTUNG</span>
                  {stanceText ? (
                    <>
                      <span className={s.stanceText}>„{stanceText.replace(/^„|“$/g, "")}“</span>
                      <span className={s.stanceSrc}>{stanceSrc}</span>
                    </>
                  ) : (
                    <span style={{ fontSize: 12, lineHeight: 1.4 }}>{stanceDropped ? "Bewusst ohne Haltung. Prinzipien und Ausdruck entscheiden." : "Keine klare Haltung in den Texten gefunden."}</span>
                  )}
                </div>
                <div className={s.wideRight}>
                  <div className={s.tileName} style={{ margin: 0 }}>Haltung und Prinzipien</div>
                  {haltState === "ask" && <div className={`${s.tileSub} ${s.tileSubAmber}`} style={{ margin: "2px 0 0" }}>1 Entscheidung offen</div>}
                  <ul className={s.principles}>
                    {princ.slice(0, 4).map((p, i) => (
                      <li key={i}>
                        <span>{i + 1}</span>
                        <span>
                          {p.name}
                          {p.unsure && <span className={s.unsure}> · abgeleitet</span>}
                        </span>
                      </li>
                    ))}
                    {!princ.length && <li className={s.wideHint}>Keine Prinzipien gefunden, die man im Material sieht.</li>}
                  </ul>
                  {haltState === "done" && <span className={s.badgeDone} style={{ top: 6, bottom: "auto", right: 6 }}>✓</span>}
                </div>
              </>
            )}
          </Tile>

          {/* Logos */}
          <Tile state={!run ? "empty" : !done("measure") ? pending("measure") : askState(["logo"], "done")} {...edit("logos")} name="Logos" sub={!run ? "wartet auf Quelle" : !done("measure") ? (isRun("measure") ? "wird gesucht …" : "wartet …") : askSub(["logo"], logos.length > 1 ? `${logos.length} Varianten` : logos.length ? "1 Logo" : "kein Logo gefunden")}>
            {done("measure") && (
              <div style={{ position: "absolute", inset: 0, background: logoBg, display: "grid", placeItems: "center" }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {mainLogo ? <img className={s.logoImg} src={mainLogo.src} alt="" /> : <span className={s.visualPlus}>?</span>}
              </div>
            )}
          </Tile>

          {/* Farben */}
          <Tile state={!run ? "empty" : !done("measure") ? pending("measure") : askState(["color"], "done")} {...edit("farben")} name="Farben" sub={!run ? "wartet auf Quelle" : !done("measure") ? (isRun("measure") ? "wird gemessen …" : "wartet …") : askSub(["color"], `${colors.length} Tokens`)}>
            {done("measure") && (
              <div className={s.stripes} style={{ position: "absolute", inset: 0 }}>
                {colors.map((c) => (
                  <div key={c.hex} title={c.hex} style={{ flex: SHARE_FLEX[c.share], background: c.hex, borderRight: lum(c.hex) > 0.9 ? "1px solid #eee" : undefined }} />
                ))}
              </div>
            )}
          </Tile>

          {/* Schrift und Titelbau */}
          <Tile state={!run ? "empty" : !done("measure") ? pending("measure") : askState(["font"], "done")} {...edit("schrift")} name="Schrift und Titelbau" sub={!run ? "wartet auf Quelle" : !done("measure") ? (isRun("measure") ? "wird erkannt …" : "wartet …") : askSub(["font"], titleSub)}>
            {done("measure") && head && (
              <>
                <span className={s.aa} style={{ fontFamily: `"${head.css ?? head.family}", "${head.family}", ${/serif|georgia|times|garamond/i.test(head.family) && !/sans/i.test(head.family) ? "serif" : "sans-serif"}`, fontWeight: t?.weight ?? 700, color: t?.colors[0] ?? "#0b1b4d" }}>
                  Aa
                </span>
                <span className={s.fontNote}>
                  {headName} {weightName(t?.weight ?? head.weights[0] ?? 400)}
                  {body && bodyName !== headName ? ` / ${bodyName}` : body ? ` / ${weightName(body.weights[0] ?? 400)}` : ""}
                </span>
              </>
            )}
          </Tile>

          {/* Bildstil */}
          <Tile state={!run ? "empty" : !done("look") ? (done("measure") ? "run" : "wait") : "done"} {...edit("bildstil")} name="Bildstil" sub={!run ? "wartet auf Quelle" : !done("look") ? (done("measure") ? "wird angesehen …" : "wartet …") : `aus ${pics.length} Bild${pics.length === 1 ? "" : "ern"}${worlds.length > 1 ? ` · ${worlds.length} Welten` : ""}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {done("measure") && cover && <img className={s.cover} src={cover.src} alt="" style={{ position: "absolute", inset: 0, opacity: done("look") ? 1 : 0.35 }} />}
          </Tile>

          {/* Tonalität */}
          <Tile state={!run ? "empty" : !done("texts") ? pending("texts") : "done"} {...edit("ton")} name="Tonalität" sub={!run ? "wartet auf Quelle" : !done("texts") ? (isRun("texts") ? "wird gelesen …" : "wartet …") : [voiceAddr, ...voiceTone].filter(Boolean).slice(0, 3).join(", ")}>
            {done("texts") && texts && (
              <>
                <span className={s.voiceQuote} style={{ color: boxBg }}>„{(texts.voice.sample || texts.voice.houseMove).replace(/^„|“$/g, "").slice(0, 70)}“</span>
                <span className={s.toneChips}>
                  {[voiceAddr, ...voiceTone].filter(Boolean).slice(0, 3).map((x) => (
                    <span key={x} className={s.tone}>
                      {x}
                    </span>
                  ))}
                </span>
              </>
            )}
          </Tile>

          {/* Skills */}
          <Tile state={!run ? "empty" : !ess ? pending("decide") : "done"} {...edit("skills")} name="Skills" sub={!run ? "wartet auf Quelle" : !ess ? (isRun("decide") ? "wird zugeordnet …" : "wartet …") : `${ess.media.filter((x) => x.status !== "missing").length} Formate`}>
            {ess && (
              <span className={s.media}>
                {ess.media.map((x) => (
                  <span key={x.id} className={`${s.medium} ${x.status === "missing" ? s.mediumOff : ""}`} title={x.status === "source" ? "aus der Quelle belegt" : x.status === "derived" ? "abgeleitet" : "nicht abgedeckt"}>
                    {MEDIUM_LABEL[x.id] ?? x.id}
                  </span>
                ))}
              </span>
            )}
          </Tile>
        </div>
      </div>
      {stage === "empty" ? (
        <span className={s.hint}>Hier siehst du live, was Open Canvas über deine Marke lernt</span>
      ) : toast ? (
        <span className={s.toast}>
          <span style={{ color: "#8be0a4" }}>✓</span> {toast}
        </span>
      ) : null}
    </div>
  );
}
