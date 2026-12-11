import Lab from "./Lab";
export const dynamic = "force-dynamic";
export default function Page() {
  return <Lab live={!!process.env.FAL_KEY && process.env.LANGVAS_LAYER_LAB === "1"} />;
}
