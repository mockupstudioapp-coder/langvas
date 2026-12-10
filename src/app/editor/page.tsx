import { Suspense } from "react";
import { weihnachtsmarkt } from "@/data/designs/weihnachtsmarkt";
import { EditorLoader } from "./EditorLoader";

export default function EditorPage() {
  return (
    <Suspense>
      <EditorLoader fallback={weihnachtsmarkt} />
    </Suspense>
  );
}
