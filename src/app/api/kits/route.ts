import { listBrandKits } from "@/design-system/kits";

export function GET() {
  return Response.json(listBrandKits());
}
