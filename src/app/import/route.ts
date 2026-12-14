// Isolate the importer from the editor's global styles and runtime. All user
// material stays in the browser until an explicit review handoff.
const page = `<!doctype html>
<html lang="de" data-local>
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Open Canvas · Markenmaterial</title>
<meta name="description" content="Sammle Logos, Bilder, Schriften und Referenzen. Prüfe gemeinsam mit ChatGPT, was deine Marke ausmacht.">
<link rel="icon" href="/brand-intake/favicon.svg">
<link rel="stylesheet" href="/brand-intake/style.css">
</head>
<body>
<header><a id="wordmark" href="/new" aria-label="Zurück zu Open Canvas"><span id="symbol"></span>Open Canvas</a><div id="nav"></div></header>
<main id="app"><p class="loading">Markenmaterial wird geladen …</p></main>
<div id="toast" role="status" aria-live="polite"></div><div id="drop" hidden><div>Dateien hier ablegen</div></div>
<input type="file" id="files" multiple hidden><input type="file" id="folder" webkitdirectory multiple hidden><input type="file" id="report" hidden accept="application/json,.json">
<dialog id="modal"></dialog>
<noscript>Bitte öffne Open Canvas mit aktiviertem JavaScript im Browser.</noscript>
<script type="module" src="/brand-intake/client.js"></script>
</body></html>`;

export function GET() {
  return new Response(page, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
      "Content-Security-Policy": "default-src 'self'; connect-src 'self' blob:; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; font-src 'self' blob: data:; script-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    },
  });
}
