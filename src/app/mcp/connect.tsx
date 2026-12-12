"use client";
import { useEffect, useState } from "react";
import s from "./connect.module.css";

function Copy({ label, value }: { label: string; value: string }) {
  const [state, set] = useState("");
  return (
    <button
      type="button"
      className={s.copy}
      disabled={!value}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          set("Kopiert ✓");
        } catch {
          set("Bitte Text markieren");
        }
        setTimeout(() => set(""), 2200);
      }}
      aria-live="polite"
    >
      {state || label}
    </button>
  );
}
export function Connect({ configured }: { configured: boolean }) {
  const [url, set] = useState("");
  const [client, setClient] = useState(0);
  useEffect(() => {
    set(new URL("/api/mcp", window.location.origin).href);
  }, []);
  const config = { type: "http", url, headers: { Authorization: "Bearer ${LANGVAS_MCP_TOKEN}" } };
  const code = client
    ? JSON.stringify({ mcpServers: { "langvas-cloud": config } }, null, 2)
    : "claude mcp add-json --scope user langvas-cloud '" + JSON.stringify(config) + "'";
  return (
    <main className={s.wrap}>
      <header className={s.header}>
        <a href="/">Langvas</a>
        <span>Creative Direction / MCP</span>
      </header>
      <section className={s.hero}>
        <div>
          <h1>
            Deine Marke
            <br />
            in Claude.
          </h1>
          <p>
            Langvas liefert dir Markenwissen, Bildreferenzen und editierbare Entwürfe. Du arbeitest direkt im
            Chat.
          </p>
        </div>
        <svg className={s.graphic} viewBox="0 0 310 235" aria-hidden="true">
          <g fill="#2447f5">
            {Array.from({ length: 7 }, (_, i) => (
              <rect
                key={i}
                x="66"
                y="26"
                width="123"
                height="154"
                rx="8"
                stroke="white"
                strokeWidth="2"
                transform={"rotate(" + (i * 10 - 30) + " 141 227)"}
              />
            ))}
          </g>
          <g transform="translate(207 125) rotate(12)">
            <path
              d="M-25 -5h50M-13 -6v-21M13 -6v-21M0 19v21"
              stroke="#d7ff3a"
              strokeWidth="10"
              strokeLinecap="round"
            />
            <path d="M-25 -4h50v6a25 25 0 0 1-50 0z" fill="#d7ff3a" />
          </g>
        </svg>
      </section>
      <div className={s.address}>
        <div>
          <small>Streamable HTTP</small>
          <code>{url}</code>
        </div>
        <Copy label="URL kopieren" value={url} />
      </div>
      {!configured && (
        <p className={s.note}>
          Die Verbindung ist noch nicht aktiviert. Der Betreiber muss den Serverzugang und die Datenbank
          einrichten.
        </p>
      )}
      <nav aria-label="Client">
        {["Claude Code", "MCP-Konfiguration"].map((item, i) => (
          <button type="button" key={item} aria-pressed={i === client} onClick={() => setClient(i)}>
            {item}
          </button>
        ))}
      </nav>
      <p>
        {client === 0
          ? "Setze LANGVAS_MCP_TOKEN in deiner Shell. Führe diesen Befehl einmal im Terminal aus und starte Claude Code in derselben Shell neu."
          : "Verwende einen Client mit Unterstützung für Bearer-Header und Umgebungsvariablen. Hinterlege LANGVAS_MCP_TOKEN lokal als Geheimnis."}
      </p>
      <div className={s.code}>
        <pre>{url ? code : ""}</pre>
        <Copy label={client ? "JSON kopieren" : "Befehl kopieren"} value={url ? code : ""} />
      </div>
      <h2>Verbindung testen</h2>
      <p>
        Frag deinen Agenten nach den verfügbaren Marken und dem Bildmodus. Der Test startet keinen
        Bildauftrag.
      </p>
      <div className={s.prompt}>
        <span>
          Nutze langvas-cloud. Prüfe mit get_capabilities und list_brands, welche Marken verfügbar sind und ob
          du Bilder über fal erzeugen kannst.
        </span>
        <Copy
          label="Prompt kopieren"
          value="Nutze langvas-cloud. Prüfe mit get_capabilities und list_brands, welche Marken verfügbar sind und ob du Bilder über fal erzeugen kannst."
        />
      </div>
      <footer>
        Für native Ebenen in Figma brauchst du zusätzlich eine Figma-Verbindung mit Schreibzugriff.
        Zugangsdaten gehören nie in den Chat.
      </footer>
    </main>
  );
}
