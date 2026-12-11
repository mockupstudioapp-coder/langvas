import type { CSSProperties, ReactNode } from "react";
import type { PreviewTheme, RuleVisual, SkillId } from "@/design-system/setup/skills-rules";
import { WEIGHT_WORD } from "@/design-system/setup/skills-rules";
import s from "./skills.module.css";

/**
 * Mini-Vorschauen der Skills und Regeln im Look der Marke (Figma N4 51:1546 ff.).
 * Maße wie im Entwurf, Farben und Schrift aus dem Marken-Modell.
 */

/** Schriftgröße, damit die längste Zeile in die Breite passt (grob, Versalien breiter). */
const fit = (lines: string[], width: number, max: number) => {
  const w = Math.max(...lines.map((l) => l.length * (l === l.toUpperCase() ? 0.72 : 0.6)));
  return Math.min(max, Math.floor((width / w) * 10) / 10);
};

const font = (family: string, fallback = "sans-serif") => `"${family}", ${fallback}`;

function Abs({ x, y, w, h, style, children }: { x: number; y: number; w?: number; h?: number; style?: CSSProperties; children?: ReactNode }) {
  return <div style={{ position: "absolute", left: x, top: y, width: w, height: h, ...style }}>{children}</div>;
}

function Txt({ x, y, size, weight, color, family, children, lh }: { x: number; y: number; size: number; weight: number; color: string; family: string; children: ReactNode; lh?: number }) {
  return (
    <div style={{ position: "absolute", left: x, top: y, fontSize: size, fontWeight: weight, color, fontFamily: font(family), whiteSpace: "nowrap", lineHeight: lh ?? 1.21 }}>
      {children}
    </div>
  );
}

const sheet = (x: number, y: number, w: number, h: number, bg: string, r = 3.8): CSSProperties => ({ position: "absolute", left: x, top: y, width: w, height: h, background: bg, borderRadius: r, overflow: "hidden", boxShadow: "0 4px 16px rgba(0,0,0,0.06)" });

function Logo({ t, h, color, fallbackSize }: { t: PreviewTheme; h: number; color: string; fallbackSize: number }) {
  if (t.logo?.src) return <img src={t.logo.src} alt="" style={{ height: h, maxWidth: 80, objectFit: "contain", display: "block" }} />;
  return <span style={{ fontFamily: font(t.titleFont), fontWeight: 900, fontSize: fallbackSize, color, lineHeight: 1 }}>{t.name.toLowerCase()}</span>;
}

export function SkillPreview({ id, t }: { id: SkillId; t: PreviewTheme }) {
  const T = t.titleFont, B = t.bodyFont, tw = Math.max(t.titleWeight, 700);
  switch (id) {
    case "poster":
      return (
        <div style={sheet(33.75, 11.9, 104.5, 148.2, t.dark)}>
          <Abs x={9.5} y={11.4} w={32.3} h={4.75} style={{ background: t.accent, borderRadius: 2 }} />
          <Txt x={9.5} y={24.7} size={fit(["WEIHNACHTS"], 86, 17.1)} weight={tw} color={t.onDark} family={T} lh={1.15}>
            WEIHNACHTS
            <br />
            MARKT
          </Txt>
          <Txt x={9.5} y={70.3} size={6.65} weight={500} color={t.onDark} family={B}>
            12. Dez · {t.name}
          </Txt>
          <Abs x={9.5} y={98.8} w={85.5} h={38} style={{ background: t.primary === t.dark ? t.accent : t.primary, borderRadius: 3 }} />
          <Txt x={15.2} y={112.1} size={7.6} weight={700} color={t.primary === t.dark ? t.onAccent : t.accent} family={B}>
            {t.du ? "Komm vorbei!" : "Kommen Sie vorbei!"}
          </Txt>
        </div>
      );
    case "social":
      return (
        <div style={sheet(24.25, 24.25, 123.5, 123.5, t.primary)}>
          <Txt x={11.4} y={13.3} size={7.6} weight={500} color={t.accent} family={B}>
            Save the date
          </Txt>
          <Txt x={11.4} y={28.5} size={fit(["Weihnachtsmarkt"], 101, 15.2)} weight={tw} color={t.onDark} family={T} lh={1.15}>
            Weihnachtsmarkt
            <br />
            12.12.
          </Txt>
          <Abs x={11.4} y={95} w={58.9} h={15.2} style={{ background: t.accent, borderRadius: 7.6 }} />
          <Txt x={16.15} y={97.85} size={6.65} weight={700} color={t.onAccent} family={B}>
            Jetzt anmelden
          </Txt>
        </div>
      );
    case "email":
      return (
        <div style={sheet(14.75, 19.5, 142.5, 133, "#FFFFFF")}>
          <Abs x={0} y={0} w={142.5} h={30.4} style={{ background: t.dark, display: "flex", alignItems: "center", padding: "0 9.5px" }}>
            <Logo t={t} h={12} color={t.onDark} fallbackSize={9.5} />
          </Abs>
          <Txt x={9.5} y={39.9} size={9.5} weight={700} color="#1c1c1e" family={T}>
            {t.du ? "Hey, wir feiern!" : "Wir laden Sie ein"}
          </Txt>
          <Abs x={9.5} y={57} w={123.5} h={3.8} style={{ background: "#e6e4e0", borderRadius: 2 }} />
          <Abs x={9.5} y={66.5} w={109.25} h={3.8} style={{ background: "#e6e4e0", borderRadius: 2 }} />
          <Abs x={9.5} y={76} w={95} h={3.8} style={{ background: "#e6e4e0", borderRadius: 2 }} />
          <Abs x={9.5} y={95} w={58.9} h={17.1} style={{ background: t.primary, borderRadius: 3, display: "grid", placeItems: "center" }}>
            <span style={{ fontSize: 7.6, fontWeight: 700, color: t.onDark, fontFamily: font(B) }}>Zusagen</span>
          </Abs>
        </div>
      );
    case "slides":
      return (
        <div style={sheet(9.5, 42.65, 153, 86.7, "#FFFFFF", 3.4)}>
          <Abs x={0} y={0} w={5.1} h={86.7} style={{ background: t.primary }} />
          <Txt x={13.6} y={10.2} size={10.2} weight={tw} color={t.dark} family={T}>
            Q4 Update
          </Txt>
          <Txt x={13.6} y={25.5} size={5.95} weight={400} color="#6b6b70" family={B}>
            Wir wachsen weiter
          </Txt>
          {[
            [85, 47.6, 25.5],
            [100.3, 32.3, 40.8],
            [115.6, 39.1, 34],
          ].map(([x, y, h]) => (
            <Abs key={x} x={x} y={y} w={10.2} h={h} style={{ background: t.primary, borderRadius: 2 }} />
          ))}
          <Abs x={130.9} y={18.7} w={10.2} h={54.4} style={{ background: t.accent, borderRadius: 2 }} />
        </div>
      );
    case "notice":
      return (
        <div style={sheet(33.75, 11.9, 104.5, 148.2, t.paper)}>
          <Txt x={9.5} y={11.4} size={15.2} weight={tw} color={t.dark} family={T} lh={1.15}>
            Neu im
            <br />
            Team!
          </Txt>
          <Abs x={9.5} y={60.8} w={34.2} h={34.2} style={{ background: t.primary, borderRadius: "50%" }} />
          <Abs x={58.9} y={68.4} w={36.1} h={9.5} style={{ background: t.accent, borderRadius: 5 }} />
          {[83.6, 72.2, 60.8].map((w, i) => (
            <Abs key={w} x={9.5} y={102.6 + i * 9.5} w={w} h={3.8} style={{ background: t.muted, borderRadius: 2 }} />
          ))}
        </div>
      );
    case "app":
      return (
        <div style={sheet(46.1, 10, 79.8, 152, "#FFFFFF")}>
          <Abs x={0} y={0} w={79.8} h={28.5} style={{ background: t.dark }} />
          <Txt x={7.6} y={9.5} size={7.6} weight={700} color={t.onDark} family={B}>
            Hallo Mara
          </Txt>
          <Abs x={7.6} y={38} w={64.6} h={38} style={{ background: mix(t.primary, 0.12), borderRadius: 4 }} />
          <Abs x={7.6} y={81.7} w={64.6} h={26.6} style={{ background: "#f2f1ee", borderRadius: 4 }} />
          <Abs x={7.6} y={121.6} w={64.6} h={17.1} style={{ background: t.primary, borderRadius: 9 }} />
        </div>
      );
  }
}

export function RuleVisualView({ v, t }: { v: RuleVisual; t: PreviewTheme }) {
  switch (v.kind) {
    case "address":
      return (
        <>
          <div className={s.addrLine}>
            Wir freuen uns auf <span className={s.addrWrong}>{v.wrong}</span> <b className={s.addrRight}>{v.right}</b>
          </div>
          <div className={s.visualNote}>wird beim Schreiben automatisch korrigiert</div>
        </>
      );
    case "accent":
      return (
        <>
          <Abs x={57} y={15} w={160} h={100} style={{ background: v.surface, borderRadius: 6, overflow: "hidden" }}>
            <Txt x={12} y={14} size={fit([v.label], 136, 16)} weight={Math.max(t.titleWeight, 700)} color={v.text} family={t.titleFont}>
              {v.label}
            </Txt>
            <Abs x={12} y={70} w={44} h={16} style={{ background: v.accent, borderRadius: 8 }} />
          </Abs>
          <Abs x={226} y={24} w={32} h={82} style={{ background: "#e6e4e0", borderRadius: 4, overflow: "hidden" }}>
            <Abs x={0} y={72} w={32} h={10} style={{ background: v.accent }} />
          </Abs>
          <div className={s.share} style={{ left: 222, top: 110 }}>
            {v.share}
          </div>
        </>
      );
    case "logo":
      return (
        <div className={s.logoWrap}>
          <span className={s.logoTag}>1×</span>
          <div className={s.logoBox} style={v.onColor ? { background: v.onColor } : undefined}>
            {v.src ? <img src={v.src} alt="" className={s.logoImg} /> : <span style={{ fontFamily: font(t.titleFont), fontWeight: 900, fontSize: 22, color: t.dark }}>{v.wordmark.toLowerCase()}</span>}
          </div>
          {v.minWidth && <span className={s.logoMin}>mind. {v.minWidth}</span>}
        </div>
      );
    case "print": {
      const [c, m, y, k] = v.cmyk;
      return (
        <>
          <Abs x={30} y={25} w={80} h={80} style={{ background: v.hex, borderRadius: 6 }} />
          {[
            [22, 17],
            [118, 17],
            [22, 113],
            [118, 113],
          ].map(([x, yy]) => (
            <span key={`${x}-${yy}`}>
              <Abs x={x} y={yy} w={10} h={1} style={{ background: "#1c1c1e" }} />
              <Abs x={x} y={yy} w={1} h={10} style={{ background: "#1c1c1e" }} />
            </span>
          ))}
          <div className={s.cmyk} style={{ left: 124, top: 40 }}>
            <span>C {c}</span>
            <span>M {m}</span>
            <span>Y {y}</span>
            <span>K {k}</span>
          </div>
          <div className={s.visualNote} style={{ position: "absolute", left: 124, top: 82, margin: 0 }}>
            {v.bleedMm} mm Beschnitt{v.fromScreen ? " · umgerechnet" : ""}
          </div>
        </>
      );
    }
    case "pairing":
      return (
        <div className={s.pairing}>
          <div className={s.pairOk} style={{ background: t.dark, color: v.foreground }}>
            Aa
          </div>
          <div className={s.pairNo} style={{ background: v.background, color: v.foreground }}>
            Aa
            <span className={s.pairX}>✕</span>
          </div>
        </div>
      );
    case "title":
      return (
        <div className={s.titleSample} style={{ fontFamily: font(v.family), fontWeight: v.weight, color: v.color }}>
          {v.sample}
        </div>
      );
    case "note":
      return <div className={s.noteQuote}>„{v.text}“</div>;
  }
}

export const weightWord = (w: keyof typeof WEIGHT_WORD) => WEIGHT_WORD[w];

/** Farbe mit Weiß aufhellen (0..1 Anteil Farbe). */
function mix(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(255 - (255 - v) * amount));
  return `#${ch.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}
