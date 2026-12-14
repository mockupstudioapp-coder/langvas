// Local data layer for the portable build. No API credentials, network or background sync.
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const ROLES = new Set(['Original', 'Referenz', 'Entwurf', 'Archiv', 'Unklar']);
const STORE = 'records';
const memory = new Map();
let database;

class LocalError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
function check(condition, message, status) {
  if (!condition) throw new LocalError(message, status);
}
function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' }
  });
}
function connect() {
  if (database) return database;
  database = new Promise((resolve, reject) => {
    const open = indexedDB.open('open-canvas-brand-intake-v1', 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      db.onversionchange = () => { db.close(); database = null; };
      // Some local-file contexts permit opening a DB but not saving binary data.
      try {
        const tx = db.transaction(STORE, 'readwrite');
        tx.oncomplete = () => resolve(db);
        tx.onabort = () => { db.close(); reject(tx.error); };
        const target = tx.objectStore(STORE);
        target.put(new Blob(['test']), 'probe');
        target.delete('probe');
      } catch (error) {
        db.close();
        reject(error);
      }
    };
  }).catch(() => {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('memorymode'));
    return null;
  });
  return database;
}

// A read/modify/write is a single transaction, including incremental review updates.
// File payloads have separate keys so listing the imports does not read image bytes.
async function storage(op, key, value) {
  const db = await connect();
  if (!db) {
    switch (op) {
      case 'get': return memory.get(key);
      case 'list': return [...memory.entries()].filter(([k]) => k.startsWith(key)).map(([, v]) => v);
      case 'remove':
        memory.delete(key);
        for (const k of memory.keys()) if (k.startsWith(value)) memory.delete(k);
        return;
      case 'update': value = value(memory.get(key)); break;
    }
    memory.set(key, value);
    return value;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, op === 'get' || op === 'list' ? 'readonly' : 'readwrite');
    const target = tx.objectStore(STORE);
    const prefix = s => IDBKeyRange.bound(s, s + '\uffff');
    let result, failure;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure || tx.error || new Error('Datenbankfehler'));
    if (op === 'remove') {
      target.delete(key);
      target.delete(prefix(value));
    } else if (op === 'put') {
      target.put(value, key);
    } else {
      const read = op === 'list' ? target.getAll(prefix(key)) : target.get(key);
      read.onsuccess = () => {
        result = read.result;
        if (op !== 'update') return;
        try {
          result = value(result);
          target.put(result, key);
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
    }
  });
}

function requireRecord(record) {
  check(record, 'Import nicht gefunden.', 404);
  return record;
}
function validateID(id) {
  check(typeof id === 'string' && UUID.test(id), 'Ungültige ID.');
  return id;
}
function validateAsset(id, known) {
  validateID(id);
  check(known.has(id), 'Dieses Asset gehört nicht zum gewählten Import.');
  return id;
}
function tagText(value, label) {
  check(typeof value === 'string' && value.trim(), label + ' fehlt oder ist ungültig.');
  return value.trim();
}
function mergeReview(record, input) {
  const known = new Set(record.assets.map(a => a.id));
  const previous = record.analysis || {};
  const brand = tagText(input.brand ?? previous.brand, 'Markenname');
  const summary = tagText(input.summary ?? previous.summary, 'Zusammenfassung');
  check(Array.isArray(input.assets) && input.assets.length > 0, 'Die Auswertung enthält keine Assets.');
  const saved = new Map((previous.assets || []).map(a => [a.id, a]));
  const incoming = new Set();
  for (const item of input.assets) {
    const id = validateAsset(item?.id, known);
    check(!incoming.has(id), 'Ein Asset kommt in der Auswertung mehrfach vor.');
    incoming.add(id);
    check(ROLES.has(item.role), 'Unbekannte Rolle. Erlaubt sind Original, Referenz, Entwurf, Archiv und Unklar.');
    check(Array.isArray(item.tags), 'Tags müssen als Liste vorliegen.');
    saved.set(id, {
      id,
      category: tagText(item.category, 'Kategorie'),
      role: item.role,
      reason: tagText(item.reason, 'Begründung'),
      tags: [...new Set(item.tags.map(t => tagText(t, 'Tag')))]
    });
  }
  const assets = [...known].filter(id => saved.has(id)).map(id => saved.get(id));
  return { ...record, analysis: { brand, summary, assets } };
}
function brief(record) {
  const { id, createdAt, assets, analysis } = record;
  const count = assets.length;
  const done = analysis?.assets?.length || 0;
  return { id, createdAt, count, brand: analysis?.brand || '',
    status: !done ? 'pending' : done === count ? 'ready' : 'partial' };
}

export async function offlineRequest(path, opts = {}) {
  const { body, signal } = opts;
  const method = (opts.method || 'GET').toUpperCase();
  const readJSON = async () => {
    let value;
    try {
      value = typeof body === 'string' ? JSON.parse(body) : body instanceof Blob ? JSON.parse(await body.text()) : body;
    } catch { throw new LocalError('Ungültige JSON-Datei.'); }
    check(value && typeof value === 'object' && !Array.isArray(value), 'Ein JSON-Objekt wird benötigt.');
    return value;
  };
  try {
    signal?.throwIfAborted?.();
    const url = new URL(path, 'https://local.invalid/');
    const parts = url.pathname.replace(/\/+$/, '').split('/').map(decodeURIComponent);
    const [, api, type, id, sub, variant] = parts;
    check(api === 'api' && ['file', 'imports'].includes(type), 'Unbekannte Aktion.', 404);
    if (type === 'file') {
      validateID(id);
      validateID(sub);
      check(parts.length === 6 && ['original', 'preview'].includes(variant), 'Unbekannte Datei.', 404);
      const key = 'f/' + id + '/' + sub + '/' + variant;
      if (method === 'PUT') {
        check(body instanceof Blob, 'Eine Datei wird benötigt.');
        // Slice File to a plain Blob to keep uploads independent of the original path.
        await storage('put', key, body.slice(0, body.size, body.type));
        return json({ ok: true });
      }
      if (method === 'GET') {
        const blob = await storage('get', key);
        check(blob instanceof Blob, 'Datei nicht gefunden.', 404);
        return new Response(blob, { headers: {
          'Content-Type': blob.type || 'application/octet-stream',
          'Content-Length': String(blob.size)
        } });
      }
    } else if (parts.length === 3) {
      if (method === 'GET') {
        const all = await storage('list', 'i/');
        return json(all.map(brief).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)));
      }
      if (method === 'POST') {
        const input = await readJSON();
        const key = 'i/' + validateID(input.id);
        check(Array.isArray(input.assets) && input.assets.length, 'Der Import ist leer.');
        const ids = input.assets.map(asset => validateID(asset?.id));
        check(new Set(ids).size === ids.length, 'Doppelte Asset-ID.');
        const createdAt = input.createdAt ?? new Date().toISOString();
        check(Number.isFinite(new Date(createdAt).getTime()), 'Ungültiges Importdatum.');
        const record = await storage('update', key, previous => {
          check(!previous, 'Dieser Import existiert bereits.', 409);
          return { id: input.id, createdAt, assets: input.assets, analysis: null, selected: [] };
        });
        return json({ ok: true, ...record });
      }
    } else if (parts.length === 4 || parts.length === 5) {
      const key = 'i/' + validateID(id);
      if (!sub && method === 'DELETE') {
        await storage('remove', key, 'f/' + id + '/');
        return json({ ok: true });
      }
      if (!sub && method === 'GET') return json(requireRecord(await storage('get', key)));
      if (sub === 'selection' && method === 'PUT') {
        const { selected } = await readJSON();
        check(Array.isArray(selected), 'Die Auswahl muss als Liste vorliegen.');
        const updated = await storage('update', key, record => {
          const known = new Set(requireRecord(record).assets.map(a => a.id));
          const ids = [...new Set(selected.map(s => validateAsset(s, known)))];
          return { ...record, selected: ids };
        });
        return json({ ok: true, ...updated });
      }
      if (sub === 'analysis' && method === 'POST') {
        const data = await readJSON();
        const updated = await storage('update', key, record => mergeReview(requireRecord(record), data));
        return json({ ok: true, ...updated });
      }
    }
    return json({ error: 'Unbekannte Aktion.' }, 405);
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    if (error instanceof LocalError) return json({ error: error.message }, error.status);
    if (error?.name === 'QuotaExceededError') return json({ error: 'Nicht genügend lokaler Speicherplatz.' }, 507);
    return json({ error: 'Auf die lokalen Daten konnte nicht zugegriffen werden.' }, 500);
  }
}

// ZIP32 STORE with UTF-8 filenames. Bytes are only materialized one entry at a time.
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
async function crc32(blob) {
  let crc = 0xffffffff;
  for (const byte of new Uint8Array(await blob.arrayBuffer())) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}
function zipHeader(size, signature) {
  const view = new DataView(new ArrayBuffer(size));
  view.setUint32(0, signature, true);
  return view;
}
export async function zipFiles(entries) {
  check(Array.isArray(entries) && entries.length < 65535, 'Zu viele Dateien für ein ZIP-Archiv.');
  const encoder = new TextEncoder();
  const local = [], central = [];
  let offset = 0, centralSize = 0;
  for (const { name, blob } of entries) {
    check(typeof name === 'string' && name && !name.includes('\0') &&
      !/^(?:[a-z]:|[/\\])/i.test(name) && !name.split(/[/\\]/).includes('..'), 'Ungültiger Dateiname.');
    const filename = encoder.encode(name.replace(/\\/g, '/'));
    check(filename.length <= 65535 && blob instanceof Blob, 'Ungültiger ZIP-Eintrag.');
    check(offset + blob.size + filename.length + 30 < 0xffffffff, 'ZIP-Archiv zu groß.');
    const crc = await crc32(blob);
    const header = zipHeader(30, 0x04034b50);
    header.setUint16(4, 20, true);     // minimum reader 2.0
    header.setUint16(6, 0x800, true);  // UTF-8
    header.setUint16(12, 33, true);    // 1980-01-01
    header.setUint32(14, crc, true);
    header.setUint32(18, blob.size, true);
    header.setUint32(22, blob.size, true);
    header.setUint16(26, filename.length, true);
    const dir = zipHeader(46, 0x02014b50);
    dir.setUint16(4, 20, true);
    new Uint8Array(dir.buffer, 6, 26).set(new Uint8Array(header.buffer, 4, 26));
    dir.setUint32(42, offset, true);
    local.push(header.buffer, filename, blob);
    central.push(dir.buffer, filename);
    offset += 30 + filename.length + blob.size;
    centralSize += 46 + filename.length;
  }
  check(offset + centralSize + 22 < 0xffffffff, 'ZIP-Archiv zu groß.');
  const end = zipHeader(22, 0x06054b50);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...local, ...central, end.buffer], { type: 'application/zip' });
}
