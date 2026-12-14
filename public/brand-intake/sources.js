// Browser equivalent of src/headless/sources.ts, with separate hints for formats.
function normalize(text) {
  return text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, " ").trim();
}

// Only explicit provenance markers. A year, a higher V-number, "final" or a large
// number of copies cannot establish an active identity. No style rules per customer.
const markers = {
  external: /\b(research|competitors?|wettbewerb|mood ?boards?|inspiration|references?|referenzen|competitive analysis)\b/,
  legacy: /\b(archiv(e|ed)?|legacy|deprecated|outdated|old|veraltet|alte[rs]? ci|altbestand|obsolete|previous ci|pre launch|not built|not current|nicht aktuell|nicht mehr aktuell)\b/,
  draft: /\b(drafts?|wip|explorations?|alternatives?|entwurf|entwurfe|experiments?|do not print|work in progress|working|ideen|unreleased|awaiting approval|not approved|nicht freigegeben)\b/,
  current: /\b(current|live|approved|production|aktuell(e|er|es)?|freigegeben|released|published)\b/,
  guide: /\b(brand ?guides?|brand ?guidelines?|style ?guides?|design systems?|brand manuals?|foundations|markenhandbuch)\b/,
  contextual: /\b(collabs?|partnerships?|partners?|kooperation(en)?|campaigns?|kampagne[n]?|co branding|seasonal|saisonal)\b/,
};

const labels = Object.keys(markers);

export function classify(path) {
  const values = path.map(normalize);
  const signals = labels.filter(key => values.some(value => markers[key].test(value)));
  const has = (key) => signals.includes(key);
  const stale = has("legacy") || has("draft");
  const bucket = has("external") ? "external"
    : has("current") && stale ? "conflict"
    : has("legacy") ? "legacy" : has("draft") ? "draft"
    : has("contextual") ? "contextual" : has("guide") ? "guide"
    : has("current") ? "current" : "unknown";
  return { bucket, signals };
}


export function hints(a) {
  const title=(a.path||a.name||'').split('/')
  const {bucket}=classify(title)
  const signals={external:'Inspiration',legacy:'Archivhinweis',conflict:'Status prüfen',draft:'Entwurfshinweis',contextual:'Kampagne',guide:'Leitfaden',current:'Als aktuell benannt'}
  const labels=[]
  if (Object.hasOwn(signals,bucket)) labels.push(signals[bucket])
  const text=title.map(normalize).join(' ')
  if (a.kind==='web')labels.push('Website')
  else if (a.kind==='figma')labels.push('Figma')
  else if(a.kind==='font')labels.push('Schrift')
  else {
    if (/\b(logos?|wortmarke|bildmarke|wordmark|lockup|signet|brandmark|logotype)\b/.test(text)) labels.push('Logo-Kandidat')
    if (/\b(druck|druckdaten|print|printed|druckfertig|packaging|verpackung|plakat|poster|broschure|flyer|etikett|prepress)\b/.test(text)) labels.push('Druckmotiv')
  }
  return labels
}
