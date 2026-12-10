import { Editor } from "@/components/editor/Editor";
import { getBrandKit } from "@/data/brand-kits";
import { sommerfest } from "@/data/designs/sommerfest";

export default function EditorPage() {
  return <Editor seed={sommerfest} kit={getBrandKit(sommerfest.brandKit)} />;
}
