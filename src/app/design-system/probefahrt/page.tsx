import { Drive } from "./Drive";

export const metadata = { title: "Probefahrt · Open Canvas" };

/** Flow 3 v2 „Testen“ (Figma N5): drei Pflicht-Entwürfe mit dem neuen Design System, jeder wird bewertet. */
export default async function Probefahrt({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const id = typeof sp.id === "string" && /^ds-[\w-]{4,40}$/.test(sp.id) ? sp.id : null;
  return <Drive id={id} />;
}
