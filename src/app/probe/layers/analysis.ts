import { ImageLayerSchema } from "@/contract/design";
import type { ObjectRole } from "@/contract/object-info";
import { composition, measureMask } from "@/design-system/extract/composition";

export type Part = { src:string; role:ObjectRole; x:number; y:number; visible:boolean };
export async function decode(src:string) {
  const img = new Image();
  if (src.startsWith("https:")) img.crossOrigin = "anonymous";
  img.src = src;
  await img.decode();
  return img;
}
export function render(parts:Part[], images:HTMLImageElement[], limit:number) {
  const first = images[0];
  const scale = Math.min(1, limit / Math.max(first.naturalWidth, first.naturalHeight));
  const canvas = document.createElement("canvas");
  const w = canvas.width = Math.max(1, Math.round(first.naturalWidth * scale));
  const h = canvas.height = Math.max(1, Math.round(first.naturalHeight * scale));
  const ctx = canvas.getContext("2d", {willReadFrequently:true})!;
  function draw(i:number) {
    ctx.drawImage(images[i], parts[i].x*w/100, parts[i].y*h/100, w, h);
  }
  function mask(i:number, original:boolean) {
    ctx.clearRect(0,0,w,h);
    if (original) ctx.drawImage(images[i],0,0,w,h);
    else draw(i);
    const rgba = ctx.getImageData(0,0,w,h).data;
    return Uint8Array.from({length:w*h}, (_,k) => rgba[k*4+3]);
  }
  return {
    png() {
      ctx.clearRect(0,0,w,h);
      parts.forEach((p,i)=>{ if (p.visible) draw(i); });
      return canvas.toDataURL("image/png");
    },
    analyze(origin:"demo"|"import"|"fal") {
      const layers = parts.map((p,i)=>ImageLayerSchema.parse({
        id:"layer-"+i, name:i ? "Ebene "+i : "Hintergrund", type:"image", src:p.src,
        x:p.x*first.naturalWidth/100, y:p.y*first.naturalHeight/100, w:first.naturalWidth, h:first.naturalHeight,
        hidden:!p.visible, pinned:i===0, fit:"contain",
        objectInfo:{role:p.role, origin, ...measureMask(mask(i,true),w,h)},
      }));
      const measurements = composition(parts.flatMap((p,i)=>p.visible ? [{
        id:layers[i].id, role:p.role, alpha:mask(i,false),
      }] : []),w,h);
      return {width:first.naturalWidth, height:first.naturalHeight, layers, measurements};
    },
  };
}
