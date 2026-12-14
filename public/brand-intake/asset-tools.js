// Asset previews stay in this browser. PDF.js 6.4.299 (Apache-2.0) is served from ./pdfjs.
const MAX_EDGE = 1450;
const MAX_PREVIEW_BYTES = 700000;
const MiB = 1024 * 1024;

function fileKind(file) {
  const ext = file.name?.toLowerCase().split('.').pop();
  const type = (file.type || '').toLowerCase();
  if (ext === 'svg' || type === 'image/svg+xml') return 'vector';
  if (/^(ttf|otf|woff2?|ttc)$/.test(ext) || type.startsWith('font/')) return 'font';
  if (ext === 'pdf' || type === 'application/pdf') return 'pdf';
  if (/^(ai|eps|ps[bd]|fig|sketch|indd|idml|afdesign|xd|pptx?|key)$/.test(ext)) return 'design';
  if (/^(png|jpe?g|gif|webp|avif|bmp|heic|heif|tiff?|ico|jfif)$/.test(ext) || type.startsWith('image/')) return 'image';
  return 'other';
}

async function limited(promise, seconds = 12) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Vorschau dauert zu lange')), seconds * 1000);
    })]);
  } finally { clearTimeout(timer); }
}

function canvas(width, height) {
  const el = document.createElement('canvas');
  el.width = Math.max(1, Math.round(width));
  el.height = Math.max(1, Math.round(height));
  return el;
}

function scaleFor(width, height, upscale = false) {
  if (![width, height].every(n => Number.isFinite(n) && n > 0)) throw new Error('Unbekannte Bildgröße');
  return Math.min(upscale ? Infinity : 1, MAX_EDGE / Math.max(width, height));
}

// Sample the original alpha channel before compositing. Keep common source colors
// rather than averages of unrelated hues, and merge very similar swatches.
function palette(source) {
  const scale = Math.min(1, 200 / Math.max(source.width, source.height));
  const small = canvas(source.width * scale, source.height * scale);
  const c = small.getContext('2d', { willReadFrequently: true });
  c.imageSmoothingEnabled = false;
  c.drawImage(source, 0, 0, small.width, small.height);
  const pixels = c.getImageData(0, 0, small.width, small.height).data;
  small.width = small.height = 1;
  const bins = new Map();
  let brightness = 0, count = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 160) continue;
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    brightness += .2126 * r + .7152 * g + .0722 * b;
    count++;
    const key = (r >> 4) * 256 + (g >> 4) * 16 + (b >> 4);
    let bin = bins.get(key);
    if (!bin) {
      bin = { rgb: [r, g, b], count: 0 };
      bins.set(key, bin);
    }
    bin.count++;
  }
  const picked = [];
  for (const { rgb, count: weight } of [...bins.values()].sort((a, b) => b.count - a.count)) {
    if (picked.length === 6 || weight < count * .0008) break;
    if (picked.every(other => rgb.reduce((d, v, k) => d + (v - other[k]) ** 2, 0) > 40 ** 2)) picked.push(rgb);
  }
  const colors = picked.map(rgb => '#' + rgb.map(c => c.toString(16).padStart(2, '0')).join('').toUpperCase());
  return { colors, backdrop: brightness / Math.max(1, count) > 185 ? '#262626' : '#FFFFFF' };
}

async function jpeg(source, backdrop) {
  const c = source.getContext('2d');
  c.globalCompositeOperation = 'destination-over';
  c.fillStyle = backdrop;
  c.fillRect(0, 0, source.width, source.height);
  for (const quality of [.91, .78, .61, .48]) {
    const blob = await limited(new Promise(resolve => source.toBlob(resolve, 'image/jpeg', quality)));
    if (blob?.type === 'image/jpeg' && blob.size && blob.size <= MAX_PREVIEW_BYTES) return blob;
  }
  if (Math.max(source.width, source.height) < 750) return null;
  const reduced = canvas(source.width / 2, source.height / 2);
  try {
    reduced.getContext('2d').drawImage(source, 0, 0, reduced.width, reduced.height);
    return await jpeg(reduced, backdrop);
  } finally { reduced.width = reduced.height = 1; }
}

async function drawImageFile(file, source, result) {
  const vector = result.kind === 'vector';
  // Never inject uploaded SVG markup into the DOM. Image mode disables scripts.
  const blob = vector ? file.slice(0, file.size, 'image/svg+xml') : file;
  const url = URL.createObjectURL(blob);
  const img = new Image();
  try {
    const loaded = new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = url;
    });
    await limited(loaded);
    const w = img.naturalWidth, h = img.naturalHeight;
    result.width = w;
    result.height = h;
    if (w * h > 49000000 || Math.max(w, h) > 48000) {
      result.note = 'Bild zu groß für die Vorschau';
      return;
    }
    const scale = scaleFor(w, h, vector);
    source.width = Math.max(1, Math.round(w * scale));
    source.height = Math.max(1, Math.round(h * scale));
    const ctx = source.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, source.width, source.height);
    return true;
  } finally {
    img.onload = img.onerror = null;
    img.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

async function drawFont(file, source) {
  const family = 'BrandPreview' + crypto.getRandomValues(new Uint32Array(2)).join('');
  const face = new FontFace(family, await file.arrayBuffer());
  try {
    await limited(face.load());
    document.fonts.add(face);
    source.width = 1200;
    source.height = 788;
    const ctx = source.getContext('2d');
    ctx.fillStyle = '#181818';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [label, size, y] of [['Aa', 320, 218], ['Hamburgefonts', 96, 499], ['Ää  Öö  Üü  ß  0123456789', 56, 673]]) {
      ctx.font = size + 'px "' + family + '", sans-serif';
      ctx.fillText(label, 600, y, 1040);
    }
    return true;
  } finally { document.fonts.delete(face); }
}

async function drawPDF(file, source, result) {
  const pdfjs = await limited(import('./pdfjs/pdf.min.mjs'));
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('./pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false, useWasm: false, useSystemFonts: true,
    maxImageSize: 36000000, canvasMaxAreaInBytes: 64 * MiB,
    useWorkerFetch: false, verbosity: 0
  });
  let render;
  try {
    const pdf = await limited(task.promise, 15);
    result.note = 'Seite 1 von ' + pdf.numPages;
    const page = await limited(pdf.getPage(1));
    const raw = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: scaleFor(raw.width, raw.height, true) });
    source.width = Math.max(1, Math.ceil(viewport.width));
    source.height = Math.max(1, Math.ceil(viewport.height));
    render = page.render({ canvas: source, viewport, annotationMode: pdfjs.AnnotationMode.DISABLE });
    await limited(render.promise, 15);
    render = null;
    page.cleanup();
    return true;
  } catch (error) {
    if (error?.name === 'PasswordException') result.note = 'Passwortgeschützte PDF';
    else result.note = 'Keine PDF-Vorschau verfügbar';
    return false;
  } finally {
    render?.cancel();
    await limited(task.destroy(), 3).catch(() => {});
  }
}

export async function inspectFile(file) {
  const kind = fileKind(file);
  const result = { kind, preview: null, colors: [], width: 0, height: 0, note: '' };
  if (kind === 'other' || kind === 'design') {
    result.note = 'Originaldatei ohne Vorschau';
    return result;
  }
  if (!file.size || file.size > (({ font: 20, vector: 16, pdf: 80 })[kind] || 55) * MiB) {
    result.note = file.size ? 'Datei zu groß für die Vorschau' : 'Leere Datei';
    return result;
  }
  let source;
  try {
    source = canvas(1, 1);
    const drawn = kind === 'font' ? await drawFont(file, source)
      : kind === 'pdf' ? await drawPDF(file, source, result)
      : await drawImageFile(file, source, result);
    if (drawn) {
      const sample = kind === 'font' ? { backdrop: '#FFFFFF', colors: [] } : palette(source);
      result.colors = sample.colors;
      result.preview = await jpeg(source, sample.backdrop);
    }
  } catch {
    // A failed preview must never block the original file from being uploaded.
    result.note = 'Keine Vorschau verfügbar';
  } finally {
    if (source) source.width = source.height = 1;
  }
  if (!result.preview && !result.note) result.note = 'Keine Vorschau verfügbar';
  return result;
}

function addPath(file, path) {
  if (!file) return null;
  const relativePath = (path || file.webkitRelativePath || file.name).replace(/^\/+/, '');
  try { Object.defineProperty(file, 'relativePath', { value: relativePath, configurable: true }); }
  catch { /* use native webkitRelativePath on non-extensible File objects */ }
  return file;
}

export async function filesFromDrop(dataTransfer) {
  // Capture directory entries synchronously, while the drop event still grants access.
  const fallback = Array.from(dataTransfer.files || []);
  const items = Array.from(dataTransfer.items || []).filter(i => i.kind === 'file');
  const roots = items.map(i => {
    try { return i.webkitGetAsEntry?.() || i.getAsFile?.(); }
    catch { return i.getAsFile?.(); }
  }).filter(Boolean);
  if (!roots.length) return fallback.map(file => addPath(file));
  const files = [];
  async function visit(entry, base = '') {
    if (entry.isDirectory) {
      const reader = entry.createReader();
      while (true) {
        const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
        if (!batch.length) break;
        for (const child of batch) await visit(child, base + entry.name + '/');
      }
    } else {
      const file = entry.isFile ? await new Promise((resolve, reject) => entry.file(resolve, reject)) : entry;
      if (file) files.push(addPath(file, entry.fullPath || (base ? base + file.name : file.webkitRelativePath)));
    }
  }
  for (const entry of roots) await visit(entry);
  return files;
}
