import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import sharp from "sharp";
import type { RawHeading } from "@/design-system/extract/types";
import { visualInput, type Visual } from "@/headless/visual-groups";
import type { Study } from "@/headless/synthesis";

export async function rasterVisual(bytes: Uint8Array): Promise<Visual> {
  const img = sharp(bytes, { limitInputPixels: 64_000_000 });
  const { format } = await img.metadata();
  if (!["png","jpeg","webp"].includes(format)) throw new Error("Unbekanntes Bildformat");
  const pixels = await img.rotate().resize(48,48,{ fit:"fill" }).flatten({ background:"#fff" })
    .toColourspace("srgb").raw().toBuffer();
  const grid = Array<number>(16).fill(0);
  const bins = new Map<number,number[]>();
  for (let i=0; i<48*48; i++) {
    const [r,g,b] = pixels.subarray(i*3,i*3+3);
    const cell = Math.floor(i/576)*4 + Math.floor(i%48/12);
    grid[cell] += (0.2126*r + 0.7152*g + 0.0722*b)/144;
    const bin = (r>>4)*256 + (g>>4)*16 + (b>>4);
    const sums = bins.get(bin) ?? [0,0,0,0];
    sums[0]+=r; sums[1]+=g; sums[2]+=b; sums[3]++;
    bins.set(bin,sums);
  }
  const palette = [...bins.values()].filter(b => b[3] >= 12).sort((a,b) => b[3]-a[3]).slice(0,6)
    .map(b => "#" + b.slice(0,3).map(n => Math.round(n/b[3]).toString(16).padStart(2,"0")).join(""));
  return { grid:grid.map(Math.round), palette, fingerprint:createHash("sha256").update(pixels).digest("hex") };
}

// Optional Poppler helper, local only. Never pass a source path or URL to the subprocess.
export async function pageVisual(bytes: Uint8Array, page: number) {
  try {
    const png = await new Promise<Buffer>((resolve,reject) => {
      const n = String(page);
      const child = execFile("pdftoppm",["-scale-to","256","-f",n,"-l",n,"-singlefile","-png","-"],
        { encoding:"buffer", timeout:8000, maxBuffer:1024*1024 },
        (error,stdout) => error ? reject(error) : resolve(stdout));
      child.stdin?.on("error",reject).end(bytes);
    });
    return await rasterVisual(png);
  } catch { return undefined; }
}

export function headingVisual(h: RawHeading): Visual {
  function pct(css: string, min: number) {
    const value = parseFloat(css)/h.size*100;
    return css.endsWith("px") && value >= min && value <= 1000 ? value : undefined;
  }
  return {
    family:h.family.trim().slice(0,160) || undefined, weight:h.weight || undefined,
    leadingPct:pct(h.lineHeight,0.01), trackingPct:pct(h.letterSpacing,-100),
    foreground:h.gradient ? undefined : h.color ?? undefined,
    ground:h.effBg.kind === "color" ? h.effBg.hex : undefined,
    accent:h.accent?.bg ?? h.accent?.color ?? undefined, outline:!!h.stroke,
  };
}

export function studyVisual(study: Study, frameId: string, fingerprint?: string): Visual | undefined {
  const layout = study.composition?.layouts.find(l => l.frameId === frameId);
  const type = study.typography?.observations.filter(t => t.frameId === frameId)
    .sort((a,b) => b.fontSize-a.fontSize)[0];
  if (!layout && !type) return;
  const ground = layout?.layers.find(l => l.layerId === layout.groundId);
  const title = layout?.layers.find(l => l.layerId === type?.layerId);
  const weights: Record<string,number> = { regular:400, medium:500, semibold:600, bold:700, extrabold:800, black:900 };
  return {
    family:type?.family, weight:type ? weights[type.style.toLowerCase().replace(/\s/g,"")] : undefined,
    leadingPct:type?.leadingPct, trackingPct:type?.trackingPct, foreground:type?.color ?? title?.fill,
    ground:ground?.fill, outline:title?.stroke ? true : undefined,
    palette:[...new Set(layout?.layers.flatMap(l => l.fill ?? []))].slice(0,6),
    originId:ground?.originId ?? type?.originId, fingerprint,
  };
}

type Paint = { type: string; visible?: boolean; opacity?: number; color?: { r:number; g:number; b:number; a:number } };
type Node = {
  type: string; visible?: boolean; opacity?: number; children?: Node[]; componentId?: string;
  fills?: Paint[]; strokes?: Paint[]; strokeWeight?: number;
  style?: { fontFamily?:string; fontSize?:number; fontWeight?:number; letterSpacing?:number; lineHeightPx?:number };
};

function solid(paints?: Paint[]) {
  const visible = paints?.filter(p => p.visible !== false && p.opacity !== 0);
  const p = visible?.[0];
  const c = p?.color;
  if (!c || p.type !== "SOLID" || visible?.length !== 1 || c.a !== 1 || (p.opacity ?? 1) !== 1) return;
  return "#" + [c.r,c.g,c.b].map(n => Math.round(n*255).toString(16).padStart(2,"0")).join("");
}

function frameVisual(frame: Node): Visual | undefined {
  const titles: Node[] = [];
  function walk(node: Node) {
    if (node.visible === false || node.opacity === 0) return;
    if (node.type === "TEXT" && node.style?.fontSize) titles.push(node);
    node.children?.forEach(walk);
  }
  walk(frame);
  const title = titles.sort((a,b) => b.style!.fontSize! - a.style!.fontSize!)[0];
  const style = title?.style;
  const ground = solid(frame.fills);
  if (!style && !ground) return;
  const size = style?.fontSize;
  return { ground, originId:frame.componentId, family:style?.fontFamily, weight:style?.fontWeight,
    leadingPct:size && style?.lineHeightPx ? style.lineHeightPx/size*100 : undefined,
    trackingPct:size && style?.letterSpacing !== undefined ? style.letterSpacing/size*100 : undefined,
    foreground:solid(title?.fills),
    outline:title?.strokes?.some(s => s.visible !== false && s.opacity !== 0 && title.strokeWeight !== 0) };
}

// Limit live reads to three batches. Keep unmeasured frames in the overview.
export async function figmaVisuals(key: string, ids: string[], token: string) {
  const result = new Map<string,Visual>();
  const sample = ids.length <= 30 ? ids : Array.from({length:30},(_,i) => ids[Math.round(i*(ids.length-1)/29)]);
  for (let i=0; i<sample.length; i+=10) {
    const batch = sample.slice(i,i+10);
    const query = new URLSearchParams({ ids:batch.join(","), depth:"4" });
    try {
      const response = await fetch("https://api.figma.com/v1/files/"+encodeURIComponent(key)+"/nodes?"+query, {
        headers:{ "X-Figma-Token":token }, redirect:"error", signal:AbortSignal.timeout(25000),
      });
      if (!response.ok) break;
      const data = await response.json() as { nodes: Record<string,{ document:Node } | null> };
      for (const id of batch) {
        const node = data.nodes[id]?.document;
        if (!node) continue;
        const visual = visualInput.safeParse(frameVisual(node));
        if (visual.success) result.set(id,visual.data);
      }
    } catch { break; }
  }
  return result;
}
