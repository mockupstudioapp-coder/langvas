/**
 * Läuft IM Browser (Headless Chrome) auf der Website der Marke und misst, was dort
 * wirklich zu sehen ist: Flächenfarben (per Punktraster), Textfarben mit ihrem
 * Hintergrund, Schriften nach Zeichenmenge, Überschriften mit ihrem Aufbau, Buttons,
 * große Bilder, Logo-Kandidaten, Texte und Links auf „Über uns“-Seiten.
 *
 * Bewusst als String: Der Code wird in die Seite gegeben und darf keine Helfer des
 * Compilers enthalten. Getestet in tests/ds-measure.test.ts gegen eine lokale Seite.
 */
export const COLLECT_JS = String.raw`async (opts) => {
  const maxScreens = (opts && opts.maxScreens) || 8;
  const vw = window.innerWidth, vh = window.innerHeight;
  const docH = Math.min(Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0), vh * maxScreens);
  const cv = document.createElement('canvas'); cv.width = 1; cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const colorCache = new Map();
  const hex = (c) => {
    if (!c || c === 'transparent' || c === 'none' || c.indexOf('url(') >= 0) return null;
    if (colorCache.has(c)) return colorCache.get(c);
    cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1);
    const d = cx.getImageData(0, 0, 1, 1).data;
    const out = d[3] >= 128 ? '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('') : null;
    colorCache.set(c, out); return out;
  };
  // Erste Schrift im Stapel, die wirklich lädt. Ein Alias wie „pk-recoleta“ zeigt oft nur
  // auf eine lokal installierte Schrift (src: local(…)) und fällt bei Besuchern durch;
  // gerendert wird dann die nächste Webfont im Stapel. Die nehmen wir und merken uns den Alias.
  const faceOk = new Set(); const faceAll = new Set();
  try { document.fonts.forEach((f) => { const n = f.family.replace(/["']/g, '').trim().toLowerCase(); faceAll.add(n); if (f.status === 'loaded' || f.status === 'loading') faceOk.add(n); }); } catch (e) {}
  const fontAlias = {};
  const famCache = new Map();
  const fam = (s) => {
    const ff = s.fontFamily || '';
    if (famCache.has(ff)) return famCache.get(ff);
    const list = ff.split(',').map((x) => x.replace(/["']/g, '').trim()).filter(Boolean);
    let pick = list[0] || '';
    const k0 = pick.toLowerCase();
    if (faceAll.has(k0) && !faceOk.has(k0)) {
      const hit = list.slice(1).find((n) => faceOk.has(n.toLowerCase()));
      if (hit) { fontAlias[hit] = pick; pick = hit; }
    }
    famCache.set(ff, pick);
    return pick;
  };
  const bgCache = new WeakMap();
  const bgOf = (el) => {
    let e = el; const chain = [];
    while (e && e.nodeType === 1) {
      if (bgCache.has(e)) { const r = bgCache.get(e); chain.forEach((x) => bgCache.set(x, r)); return r; }
      chain.push(e);
      const s = getComputedStyle(e);
      let r = null;
      if (s.backgroundImage && s.backgroundImage !== 'none') {
        if (s.backgroundImage.indexOf('url(') >= 0) r = { kind: 'image' };
        else if (s.backgroundImage.indexOf('gradient') >= 0) r = { kind: 'gradient', css: s.backgroundImage.slice(0, 200) };
      }
      if (!r) { const h = hex(s.backgroundColor); if (h) r = { kind: 'color', hex: h }; }
      if (r) { chain.forEach((x) => bgCache.set(x, r)); return r; }
      e = e.parentElement;
    }
    const base = { kind: 'color', hex: hex(getComputedStyle(document.documentElement).backgroundColor) || '#ffffff' };
    chain.forEach((x) => bgCache.set(x, base)); return base;
  };
  const visible = (el) => {
    const s = getComputedStyle(el);
    return s.display !== 'none' && s.visibility !== 'hidden' && parseFloat(s.opacity || '1') > 0.05;
  };

  // 1) Flächen: Punktraster über bis zu maxScreens Bildschirmhöhen
  const surface = {}; let imagePts = 0, gradientPts = 0, total = 0; const gradients = {};
  for (let y0 = 0; y0 < docH; y0 += vh) {
    window.scrollTo(0, y0);
    await new Promise((r) => setTimeout(r, 140));
    const lim = Math.min(vh, docH - y0);
    for (let y = 12; y < lim; y += 30) {
      for (let x = 12; x < vw; x += 30) {
        const el = document.elementFromPoint(x, y);
        if (!el) continue;
        total++;
        const tag = el.tagName;
        let b;
        if (tag === 'IMG' || tag === 'VIDEO' || tag === 'CANVAS' || tag === 'IFRAME' || tag === 'PICTURE') b = { kind: 'image' };
        else if (el instanceof SVGElement && tag.toLowerCase() !== 'svg') {
          const f = hex(getComputedStyle(el).fill);
          b = f ? { kind: 'color', hex: f } : bgOf(el.parentElement);
        } else b = bgOf(el);
        if (b.kind === 'image') imagePts++;
        else if (b.kind === 'gradient') { gradientPts++; gradients[b.css] = (gradients[b.css] || 0) + 1; }
        else surface[b.hex] = (surface[b.hex] || 0) + 1;
      }
    }
  }
  window.scrollTo(0, 0);
  await new Promise((r) => setTimeout(r, 100));

  // 2) Texte: Farbe, Hintergrund, Schrift, Größe (nach Zeichenmenge)
  const textColor = {}, pairs = {}, fonts = {}, bodySizes = {};
  const heads = []; const seenHead = new Set();
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node, seen = 0;
  while ((node = tw.nextNode()) && seen < 80000) {
    const t = node.textContent.replace(/\s+/g, ' ').trim();
    if (t.length < 2) continue;
    const el = node.parentElement;
    if (!el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|svg)$/i.test(el.tagName)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const top = r.top + window.scrollY;
    if (top > docH || !visible(el)) continue;
    seen += t.length;
    const s = getComputedStyle(el);
    const fg = hex(s.color); const bg = bgOf(el);
    if (fg) {
      textColor[fg] = (textColor[fg] || 0) + t.length;
      const k = (bg.kind === 'color' ? bg.hex : bg.kind) + '>' + fg;
      pairs[k] = (pairs[k] || 0) + t.length;
    }
    const size = Math.round(parseFloat(s.fontSize));
    const headEl = el.closest('h1,h2,h3') || (size >= 30 ? el : null);
    // 'p' = Text in echten Absätzen (lang genug): bestimmt die Fließtextschrift, Navigation und Buttons zählen dort nicht
    const k = fam(s) + '|' + s.fontWeight + '|' + (headEl ? 'h' : t.length >= 80 && el.closest('p, article, li') ? 'p' : 'b');
    fonts[k] = (fonts[k] || 0) + t.length;
    if (!headEl) bodySizes[size] = (bodySizes[size] || 0) + t.length;
    if (headEl && !seenHead.has(headEl) && heads.length < 30) {
      seenHead.add(headEl);
      const hs = getComputedStyle(headEl); const hr = headEl.getBoundingClientRect();
      const own = hex(hs.color);
      let accent = null;
      const kids = headEl.querySelectorAll('*');
      for (let i = 0; i < kids.length && i < 40; i++) {
        const c = kids[i]; const ct = (c.innerText || '').replace(/\s+/g, ' ').trim();
        if (!ct || ct.length > 60) continue;
        const cs = getComputedStyle(c); const cc = hex(cs.color); const cb = hex(cs.backgroundColor);
        if ((cc && cc !== own) || cb || cs.fontStyle !== hs.fontStyle || fam(cs) !== fam(hs) || (cs.textDecorationLine !== 'none' && hs.textDecorationLine === 'none')) {
          accent = { text: ct, color: cc, bg: cb, italic: cs.fontStyle === 'italic', family: fam(cs), weight: Number(cs.fontWeight), underline: cs.textDecorationLine !== 'none' };
          break;
        }
      }
      heads.push({
        tag: headEl.tagName.toLowerCase(),
        text: (headEl.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 140),
        family: fam(hs), weight: Number(hs.fontWeight), size: parseFloat(hs.fontSize),
        transform: hs.textTransform, letterSpacing: hs.letterSpacing, lineHeight: hs.lineHeight,
        color: own, ownBg: hex(hs.backgroundColor), effBg: bgOf(headEl),
        shadow: hs.textShadow && hs.textShadow !== 'none' ? hs.textShadow.slice(0, 80) : null,
        stroke: parseFloat(hs.webkitTextStrokeWidth || '0') > 0 ? hs.webkitTextStrokeWidth : null,
        gradient: (hs.backgroundClip === 'text' || hs.webkitBackgroundClip === 'text') && hs.backgroundImage.indexOf('gradient') >= 0,
        align: hs.textAlign, italic: hs.fontStyle === 'italic',
        top: Math.round(hr.top + window.scrollY), width: Math.round(hr.width),
        accent,
      });
    }
  }

  // 3) Buttons
  const buttons = [];
  const btnEls = document.querySelectorAll('button, a[class*="btn" i], a[class*="button" i], [role="button"], input[type="submit"]');
  for (let i = 0; i < btnEls.length && buttons.length < 14; i++) {
    const el = btnEls[i]; const r = el.getBoundingClientRect();
    if (r.width < 40 || r.height < 24 || r.width > 520 || !visible(el)) continue;
    const s = getComputedStyle(el); const bg = hex(s.backgroundColor);
    if (!bg) continue;
    buttons.push({ bg, color: hex(s.color), radius: s.borderRadius, height: Math.round(r.height), text: ((el.innerText || el.value || '') + '').trim().slice(0, 40), family: fam(s), weight: Number(s.fontWeight), transform: s.textTransform });
  }

  // 4) Bilder: große <img> und Hintergrundbilder
  const images = []; const seenSrc = new Set();
  for (const el of Array.from(document.images)) {
    const r = el.getBoundingClientRect(); const src = el.currentSrc || el.src;
    if (!src || seenSrc.has(src)) continue;
    if (el.naturalWidth < 240 || r.width < 120 || r.height < 90) continue;
    const top = r.top + window.scrollY; if (top > docH) continue;
    seenSrc.add(src);
    images.push({ src, w: el.naturalWidth, h: el.naturalHeight, area: Math.round(r.width * r.height), alt: (el.alt || '').slice(0, 120), top: Math.round(top) });
  }
  const boxes = document.querySelectorAll('section, div, header, figure, a, span, li');
  for (let i = 0; i < boxes.length && i < 5000; i++) {
    const el = boxes[i]; const s = getComputedStyle(el);
    if (!s.backgroundImage || s.backgroundImage.indexOf('url(') < 0) continue;
    const r = el.getBoundingClientRect(); if (r.width < 200 || r.height < 150) continue;
    const m = s.backgroundImage.match(/url\(["']?([^"')]+)["']?\)/); if (!m) continue;
    const src = new URL(m[1], location.href).href; if (seenSrc.has(src)) continue;
    seenSrc.add(src);
    images.push({ src, w: 0, h: 0, area: Math.round(r.width * r.height), alt: '', top: Math.round(r.top + window.scrollY) });
  }
  images.sort((a, b) => b.area - a.area);

  // 5) Logo-Kandidaten oben auf der Seite
  const logos = []; const seenLogo = new Set();
  const logoSel = 'header img, header svg, nav img, nav svg, a[href="/"] img, a[href="/"] svg, [class*="logo" i] img, [class*="logo" i] svg, [id*="logo" i] img, [id*="logo" i] svg, img[alt*="logo" i], img[src*="logo" i], svg[class*="logo" i]';
  for (const el of Array.from(document.querySelectorAll(logoSel))) {
    if (logos.length >= 6) break;
    const r = el.getBoundingClientRect(); const top = r.top + window.scrollY;
    if (r.width < 24 || r.height < 12 || top > 420 || r.width > 600) continue;
    const hint = [el.getAttribute('class') || '', el.getAttribute('alt') || '', el.getAttribute('src') || '', el.parentElement ? el.parentElement.getAttribute('class') || '' : '', el.closest('a') ? el.closest('a').getAttribute('href') || '' : ''].join(' ');
    const score = (/logo/i.test(hint) ? 3 : 0) + (el.closest('a[href="/"], a[href="' + location.origin + '/"]') ? 2 : 0) + (el.closest('header, nav') ? 1 : 0) - Math.round(top / 200);
    const bg = bgOf(el.parentElement || el);
    if (el.tagName.toLowerCase() === 'svg') {
      const clone = el.cloneNode(true);
      const a = el.querySelectorAll('*'); const b = clone.querySelectorAll('*');
      for (let i = 0; i < a.length && i < b.length; i++) {
        const cs = getComputedStyle(a[i]);
        if (cs.fill && cs.fill !== 'none') { const f = hex(cs.fill); if (f) b[i].setAttribute('fill', f); }
        if (cs.stroke && cs.stroke !== 'none') { const st = hex(cs.stroke); if (st) b[i].setAttribute('stroke', st); }
      }
      const cs0 = getComputedStyle(el);
      if (!clone.getAttribute('fill') && cs0.fill && cs0.fill !== 'none') { const f = hex(cs0.fill); if (f) clone.setAttribute('fill', f); }
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      clone.setAttribute('width', String(Math.round(r.width))); clone.setAttribute('height', String(Math.round(r.height)));
      const svg = clone.outerHTML;
      if (svg.length > 80000 || seenLogo.has(svg)) continue;
      seenLogo.add(svg);
      logos.push({ kind: 'svg', svg, src: null, alt: el.getAttribute('aria-label') || '', w: Math.round(r.width), h: Math.round(r.height), top: Math.round(top), bg, score });
    } else {
      const src = el.currentSrc || el.src; if (!src || seenLogo.has(src)) continue;
      seenLogo.add(src);
      logos.push({ kind: 'img', svg: null, src, alt: el.alt || '', w: Math.round(r.width), h: Math.round(r.height), top: Math.round(top), bg, score });
    }
  }
  logos.sort((a, b) => b.score - a.score);

  // 6) Texte, Links, Meta, Schriften
  const main = document.querySelector('main') || document.body;
  const mainText = (main.innerText || '').replace(/\n{3,}/g, '\n\n').slice(0, 9000);
  const about = []; const seenHref = new Set();
  for (const a of Array.from(document.querySelectorAll('a[href]'))) {
    const t = (a.innerText || '').replace(/\s+/g, ' ').trim(); const h = a.href.split('#')[0];
    if (!h.startsWith(location.origin) || seenHref.has(h) || h === location.href) continue;
    if (/(über uns|ueber-uns|uber-uns|about|wer wir sind|mission|leitbild|vision|werte|unsere geschichte|who we are|our story|haltung)/i.test(t + ' ' + h)) { seenHref.add(h); about.push({ href: h, text: t.slice(0, 60) }); }
    if (about.length >= 5) break;
  }
  // 7) Fundstellen: wo steht welche Farbe, wo ein Button. Daraus werden kleine Ausschnitte für die Entscheidungskarten.
  const spots = [];
  const spotBest = {};
  const corners = {};
  const keep = (kind, hv, r, score) => {
    if (!hv || r.width < 8 || r.height < 8) return;
    const top = r.top + window.scrollY; if (top > docH) return;
    const k = kind + hv; const prev = spotBest[k];
    if (prev && prev.score >= score) return;
    spotBest[k] = { kind, hex: hv, x: Math.round(r.left + window.scrollX), y: Math.round(top), w: Math.round(r.width), h: Math.round(r.height), score };
  };
  for (let i = 0; i < btnEls.length && i < 60; i++) {
    const el = btnEls[i]; const r = el.getBoundingClientRect();
    if (r.width < 40 || r.height < 24 || r.width > 520 || !visible(el)) continue;
    keep('button', hex(getComputedStyle(el).backgroundColor), r, 1000 - i);
  }
  const all = document.body ? document.body.getElementsByTagName('*') : [];
  for (let i = 0; i < all.length && i < 5000; i++) {
    const el = all[i]; if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|svg|path)$/i.test(el.tagName)) continue;
    const r = el.getBoundingClientRect(); const area = r.width * r.height;
    if (area < 600 || !visible(el)) continue;
    const st = getComputedStyle(el);
    const b = hex(st.backgroundColor);
    // Flächen: lieber mittelgroß als seitenfüllend, damit man im Ausschnitt etwas erkennt
    if (b) keep('bg', b, r, Math.min(area, 250000) - Math.max(0, area - 600000) / 4);
    const own = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim().length > 1);
    if (own) { const c = hex(st.color); if (c) keep('text', c, r, parseFloat(st.fontSize) * 100 + Math.min(area, 50000) / 100); }
    // Ecken großer sichtbarer Kästen (Fläche, Bild, Rahmen), damit Formaussagen gemessen sind statt geraten
    const boxed = b || /^(IMG|VIDEO|PICTURE|CANVAS)$/.test(el.tagName) || parseFloat(st.borderTopWidth) > 0 || st.backgroundImage !== 'none';
    if (boxed && area >= 12000 && r.width < innerWidth * 0.98 && r.top + window.scrollY <= docH) {
      const c = [st.borderTopLeftRadius, st.borderTopRightRadius, st.borderBottomRightRadius, st.borderBottomLeftRadius].map((v) => {
        const px = v.indexOf('%') > 0 ? parseFloat(v) / 100 * Math.min(r.width, r.height) : parseFloat(v) || 0;
        return Math.round(Math.min(px, Math.min(r.width, r.height) / 2));
      });
      const k = c.join(' ') + '|' + Math.round(Math.min(r.width, r.height));
      corners[k] = (corners[k] || 0) + area;
    }
  }
  for (const k in spotBest) { const sp = spotBest[k]; delete sp.score; spots.push(sp); }

  const meta = (sel) => { const m = document.querySelector(sel); return m ? (m.getAttribute('content') || '').slice(0, 300) : ''; };
  const fontFaces = [];
  try { document.fonts.forEach((f) => { if (f.status !== 'error') { const k = f.family.replace(/["']/g, '') + ' ' + f.weight + (f.style === 'italic' ? ' italic' : ''); if (fontFaces.indexOf(k) < 0 && fontFaces.length < 40) fontFaces.push(k); } }); } catch (e) {}
  const fontLinks = Array.from(document.querySelectorAll('link[href*="fonts.googleapis.com"], link[href*="use.typekit.net"], link[href*="fonts.bunny.net"]')).map((l) => l.href).slice(0, 5);

  return {
    url: location.href, title: document.title.slice(0, 200), lang: document.documentElement.lang || '',
    viewport: { w: vw, h: vh }, measuredHeight: docH,
    samples: { total, imagePts, gradientPts, surface, gradients },
    textColor, pairs, fonts, bodySizes, heads, buttons, corners,
    images: images.slice(0, 20), logos,
    mainText, about,
    meta: { description: meta('meta[name="description"]'), ogImage: meta('meta[property="og:image"]'), siteName: meta('meta[property="og:site_name"]'), themeColor: meta('meta[name="theme-color"]') },
    fontFaces, fontLinks, fontAlias, spots,
  };
}`;

/** Nur den Lesetext einer Unterseite holen (z. B. „Über uns“). */
export const TEXT_JS = String.raw`() => {
  const main = document.querySelector('main') || document.body;
  return { url: location.href, title: document.title.slice(0, 200), text: (main.innerText || '').replace(/\n{3,}/g, '\n\n').slice(0, 7000) };
}`;

/**
 * Cookie-Banner wegklicken, damit sie nicht als Markenfläche zählen. Erst bekannte Anbieter
 * (Borlabs, OneTrust, Cookiebot, Complianz, Usercentrics auch im Shadow DOM), dann Knöpfe mit
 * Zustimmungs-Text. Gibt `{ how }` zurück; `hidden` zählt fixe Overlays, die zusätzlich ausgeblendet wurden.
 */
export const DISMISS_JS = String.raw`(hideOverlays) => {
  const SEL = ['#BorlabsCookieBox .brlbs-btn-accept-all', '.brlbs-btn-accept-all', '[data-borlabs-cookie-accept-all]', '#BorlabsCookieBox a[data-cookie-accept-all]',
    '#onetrust-accept-btn-handler', '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll', '#CybotCookiebotDialogBodyButtonAccept',
    '.cmplz-btn.cmplz-accept', '.cmplz-accept', '[data-testid="uc-accept-all-button"]', '#uc-btn-accept-banner', '.cc-allow', '.cc-accept-all',
    '#didomi-notice-agree-button', '.cky-btn-accept', '#cookie_action_close_header', '.iubenda-cs-accept-btn', '[data-cookiefirst-action="accept"]', '#axeptio_btn_acceptAll'];
  const roots = [document];
  for (const h of Array.from(document.querySelectorAll('#usercentrics-root, #usercentrics-cmp-ui, [id*="consent" i], [class*="consent" i]'))) if (h.shadowRoot) roots.push(h.shadowRoot);
  const visible = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  let how = null;
  for (const root of roots) {
    for (const sel of SEL) { const el = root.querySelector(sel); if (el && visible(el)) { el.click(); how = sel; break; } }
    if (how) break;
  }
  if (!how) {
    const words = /(alle[ns]? (akzeptieren|annehmen|zulassen|erlauben)|akzeptieren|zustimmen|accept( all)?|allow all|agree|einverstanden|verstanden|got it)/i;
    const no = /(ablehnen|nur (notwendige|essenzielle)|einstellungen|settings|reject|decline|mehr|details)/i;
    for (const root of roots) {
      const els = Array.from(root.querySelectorAll('button, a, [role="button"], input[type="button"], input[type="submit"]'));
      for (const el of els) {
        const t = (el.innerText || el.value || '').replace(/\s+/g, ' ').trim();
        if (t && t.length < 40 && words.test(t) && !no.test(t) && visible(el)) { el.click(); how = t; break; }
      }
      if (how) break;
    }
  }
  let hidden = 0;
  if (hideOverlays) {
    const W = innerWidth, H = innerHeight;
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      const cs = getComputedStyle(el);
      if (cs.position !== 'fixed' && cs.position !== 'sticky') continue;
      if (cs.position === 'sticky') continue;
      const r = el.getBoundingClientRect();
      const z = parseInt(cs.zIndex) || 0;
      const big = r.width * r.height > W * H * 0.12;
      const looksConsent = /cookie|consent|gdpr|privacy|datenschutz|borlabs|cmp/i.test((el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : ''));
      if ((looksConsent || (big && z >= 1000)) && !/^(header|nav)$/i.test(el.tagName)) { el.style.setProperty('display', 'none', 'important'); hidden++; }
    }
    for (const el of [document.documentElement, document.body]) { el.style.setProperty('overflow', 'auto', 'important'); el.style.removeProperty('position'); }
    for (const c of ['modal-open', 'no-scroll', 'noscroll', 'overflow-hidden']) { document.documentElement.classList.remove(c); document.body.classList.remove(c); }
  }
  return how || hidden ? { how, hidden } : null;
}`;
