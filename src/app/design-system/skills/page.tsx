import { SkillsRules } from "./SkillsRules";

export const metadata = { title: "Skills & Regeln · Open Canvas" };

/** Flow 3 v2, N4 „Skills & Regeln“ (Figma 51:1512). ?id=ds-… = eingelesenes Design System. */
export default async function SkillsUndRegeln({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const id = typeof sp.id === "string" && /^ds-[\w-]{4,40}$/.test(sp.id) ? sp.id : null;
  return <SkillsRules id={id} />;
}
