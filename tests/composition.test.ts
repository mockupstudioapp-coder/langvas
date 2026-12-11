import { expect, it } from "vitest";
import { composition, measureMask, summarizeComposition } from "@/design-system/extract/composition";
import { ImageLayerSchema } from "@/contract/design";

const type = { id:"t", role:"type" as const, alpha:Uint8Array.of(255,255,0,0) };
const product = { id:"p", role:"product" as const, alpha:Uint8Array.of(0,255,255,0) };
const bg = { id:"b", role:"background" as const, alpha:Uint8Array.of(255,255,255,255) };

it("vermisst die Maske statt des umschließenden Rechtecks",()=>{
  expect(measureMask(product.alpha,2,2)).toEqual({coverage:0.5,bounds:{x:0,y:0,w:1,h:1}});
  expect(measureMask(new Uint8Array(4),2,2).bounds).toBeNull();
  expect(()=>measureMask(product.alpha,1,1)).toThrow();
});
it("berücksichtigt Zeichenreihenfolge und halbtransparente Pixel",()=>{
  const front = {...product,alpha:Uint8Array.of(0,128,255,0)};
  const result = composition([bg,type,front],2,2);
  expect(result.objects).toHaveLength(2);
  expect(result.overlaps).toEqual([{back:"t",front:"p",coverage:128/1020}]);
});
it("nimmt nur auswertbare Beispiele in die Quote auf",()=>{
  const missing = composition([type],2,2);
  expect(summarizeComposition([missing]).productOverType).toBeNull();
  expect(summarizeComposition([missing,composition([type,product],2,2),composition([product,type],2,2)]))
    .toEqual({samples:3,eligible:2,productOverType:0.5});
});
it("liest bestehende Ebenen und validiert optionale Objektinformationen",()=>{
  const old = ImageLayerSchema.parse({id:"x",name:"Bild",type:"image",src:"a.png",x:0,y:0,w:1,h:1});
  expect(old.objectInfo).toBeUndefined();
  const objectInfo = {role:"product",origin:"import",...measureMask(product.alpha,2,2)};
  expect(ImageLayerSchema.parse({...old,objectInfo}).objectInfo).toEqual(objectInfo);
  expect(ImageLayerSchema.safeParse({...old,objectInfo:{...objectInfo,coverage:2}}).success).toBe(false);
});
