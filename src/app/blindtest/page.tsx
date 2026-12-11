import { listBrandKits } from "@/design-system/kits";
import { BlindTest } from "./BlindTest";

export const metadata = { title: "Blindtest · Open Canvas" };

export default function Page() {
  return <BlindTest kits={listBrandKits()} />;
}
