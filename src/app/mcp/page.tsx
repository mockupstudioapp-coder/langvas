import { databaseUrl } from "@/storage/sql";
import { Connect } from "./connect";
export const dynamic = "force-dynamic";
export const metadata = { title: "Langvas für Claude Code", robots: { index: false, follow: false } };

export default function Page() {
  const token = process.env.LANGVAS_MCP_TOKEN;
  const configured = !!(
    token &&
    token.length >= 32 &&
    token !== process.env.LANGVAS_MCP_REVIEW_TOKEN &&
    databaseUrl()
  );
  return <Connect configured={configured} />;
}
