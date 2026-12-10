import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Open Canvas · Langvas",
  description: "Prompt-first Design-Editor, MVP",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de">
      <body>{children}</body>
    </html>
  );
}
