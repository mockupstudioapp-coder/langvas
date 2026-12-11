import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import sharp from "sharp";

/**
 * Referenzbilder: hochgeladen (data-URI) oder über einen Link (Bild oder Seite mit
 * Vorschaubild, z. B. Pinterest). Links holt der Server ab; er geht dabei nur an
 * öffentliche Adressen (geprüft beim Verbinden, auch nach Weiterleitungen), mit Zeit- und
 * Größenlimit. Alles wird verkleinert und als JPEG neu gespeichert.
 */

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 8000;
export const REF_MAX_SIDE = 1600;

/** Private, lokale und reservierte Adressen (IPv4 und IPv6). */
export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    return v === "::" || v === "::1" || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith("ff") || v.startsWith("64:ff9b:") || v.startsWith("2001:db8");
  }
  return true;
}

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;

/** DNS-Auflösung, die nur öffentliche Ziele durchlässt (greift beim Verbinden: kein Umweg über DNS-Tricks). */
function guardedLookup(hostname: string, options: dns.LookupOptions, cb: LookupCb) {
  dns.lookup(hostname, { all: true }, (err, addrs) => {
    if (err) return cb(err, "");
    if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) return cb(Object.assign(new Error("Link zeigt auf kein öffentliches Ziel"), { code: "EPRIVATE" }), "");
    if (options.all) return cb(null, addrs);
    cb(null, addrs[0].address, addrs[0].family);
  });
}

interface Got {
  status: number;
  type: string;
  location: string | null;
  body: Buffer;
  url: URL;
}

function getOnce(url: URL, accept: string, maxBytes: number): Promise<Got> {
  return new Promise((resolve, reject) => {
    if (url.protocol !== "https:" && url.protocol !== "http:") return reject(new Error("Nur http- und https-Links"));
    if (url.username || url.password) return reject(new Error("Links mit Zugangsdaten gehen nicht"));
    if (url.port && url.port !== "80" && url.port !== "443") return reject(new Error("Nur Standard-Ports"));
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (net.isIP(host) && isPrivateIp(host)) return reject(new Error("Link zeigt auf kein öffentliches Ziel"));
    if (/^localhost$|\.localhost$|\.local$|\.internal$/i.test(host)) return reject(new Error("Link zeigt auf kein öffentliches Ziel"));
    const lib = url.protocol === "https:" ? https : http;
    const req = lib.get(
      url,
      { lookup: guardedLookup as never, timeout: TIMEOUT_MS, headers: { accept, "user-agent": "Mozilla/5.0 (compatible; OpenCanvas-Referenzen/1.0)" } },
      (res) => {
        const status = res.statusCode ?? 0;
        const location = typeof res.headers.location === "string" ? res.headers.location : null;
        const type = String(res.headers["content-type"] ?? "").toLowerCase();
        if (status >= 300 && status < 400) {
          res.resume();
          return resolve({ status, type, location, body: Buffer.alloc(0), url });
        }
        const len = Number(res.headers["content-length"] ?? 0);
        if (len > maxBytes) {
          res.destroy();
          return reject(new Error("Datei unter dem Link ist zu groß"));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            res.destroy();
            reject(new Error("Datei unter dem Link ist zu groß"));
          } else chunks.push(c);
        });
        res.on("end", () => resolve({ status, type, location, body: Buffer.concat(chunks), url }));
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("Link antwortet nicht")));
    req.on("error", reject);
  });
}

async function safeGet(raw: string, accept: string, maxBytes: number): Promise<Got> {
  let url = new URL(raw);
  for (let i = 0; i < 4; i++) {
    const got = await getOnce(url, accept, maxBytes);
    if (got.status >= 300 && got.status < 400 && got.location) {
      url = new URL(got.location, url);
      continue;
    }
    if (got.status < 200 || got.status >= 300) throw new Error(`Link antwortet mit ${got.status}`);
    return got;
  }
  throw new Error("Zu viele Weiterleitungen");
}

/** Vorschaubild einer Seite (og:image, twitter:image). */
export function metaImage(html: string): string | null {
  const metas = html.match(/<meta\b[^>]*>/gi) ?? [];
  const want = ["og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"];
  const found = new Map<string, string>();
  for (const m of metas) {
    const key = (m.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i)?.[1] ?? "").toLowerCase();
    const content = m.match(/\bcontent\s*=\s*["']([^"']+)["']/i)?.[1];
    if (content && want.includes(key) && !found.has(key)) found.set(key, content.replace(/&amp;/g, "&"));
  }
  for (const k of want) if (found.has(k)) return found.get(k)!;
  return null;
}

/** Bild hinter einem Link: direkt ein Bild oder das Vorschaubild der Seite. */
export async function imageFromLink(link: string): Promise<Buffer> {
  const got = await safeGet(link, "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.9,text/html;q=0.8", MAX_IMAGE_BYTES);
  if (got.type.startsWith("image/")) return got.body;
  if (got.type.includes("html")) {
    const img = metaImage(got.body.subarray(0, MAX_HTML_BYTES).toString("utf8"));
    if (!img) throw new Error("Auf der Seite ist kein Vorschaubild hinterlegt. Lade das Bild direkt hoch.");
    const second = await safeGet(new URL(img, got.url).toString(), "image/*", MAX_IMAGE_BYTES);
    if (!second.type.startsWith("image/")) throw new Error("Das Vorschaubild der Seite ist kein Bild");
    return second.body;
  }
  throw new Error("Unter dem Link liegt kein Bild");
}

/** Prüft, dass es ein Bild ist, dreht nach EXIF, verkleinert und speichert als JPEG. */
export async function normalizeRef(bytes: Buffer): Promise<{ bytes: Buffer; width: number; height: number }> {
  const { data, info } = await sharp(bytes, { limitInputPixels: 80_000_000, animated: false })
    .rotate()
    .resize({ width: REF_MAX_SIDE, height: REF_MAX_SIDE, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 88 })
    .toBuffer({ resolveWithObject: true });
  return { bytes: data, width: info.width, height: info.height };
}
