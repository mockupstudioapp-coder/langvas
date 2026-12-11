import { DsSetup } from "./DsSetup";

export const metadata = { title: "Design System einrichten · Open Canvas" };

/**
 * Flow 3 v2 „Design System einrichten“ (Figma N1 bis N3). ?id=ds-… öffnet einen
 * gespeicherten Lauf und macht an derselben Stelle weiter.
 */
export default async function NeuesDesignSystem({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const id = typeof sp.id === "string" && /^ds-[\w-]{4,40}$/.test(sp.id) ? sp.id : null;
  return <DsSetup initialId={id} />;
}
