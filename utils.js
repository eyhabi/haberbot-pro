// Ortak yardımcılar: ayarlar, hafif RSS ayrıştırıcı, Gemini istemcisi.

export const DEFAULT_SETTINGS = {
  geminiApiKey: '',
  geminiModel: 'gemini-3.8-flash',
  clientId: '',
  clientSecret: '',
  refreshToken: '',
  accessToken: '',
  tokenExpiresAt: 0,
  blogId: '',
  blogUrl: '',
  publishMode: 'draft', // draft | publish
  intervalMinutes: 60,
  autoEnabled: false,
  wordCount: 500,
  format: 'haber',
  tone: 'haber',
  language: 'tr',
  imageMode: 'auto', // auto | hotlink | commons | stock | none
  imgbbKey: '',
  pexelsKey: '',
  pixabayKey: '',
  aiProvider: 'auto', // auto | gemini | groq | openrouter
  groqKey: '',
  groqModel: 'llama-3.3-70b-versatile',
  openrouterKey: '',
  openrouterModel: 'openrouter/free',
  trendsEnabled: true,
  trendsGeo: 'TR',
  trendsKeywords: [],
  fixedKeywords: [],
  authorNote: '',
  enabledCategories: ['sondakika', 'gundem', 'ekonomi', 'spor', 'teknoloji', 'dunya', 'magazin', 'sakarya', 'amasya'],
  catsMigrated121: false,
  useGoogleNews: true,
  useCatalogSources: true,
  articlesPerRun: 1,
  dailyLimit: 0,
  activeFrom: 0,
  activeTo: 24,
  addSourceLink: true,
  socialPosts: true,
  feeds: [
    'https://www.ntv.com.tr/gundem.rss',
    'https://www.hurriyet.com.tr/rss/anasayfa',
    'https://tr.euronews.com/rss'
  ],
  feedCursor: 0,
  seen: {},
  history: [],
  logs: [],
  stats: { generated: 0, published: 0, failed: 0, tokens: 0, today: 0, todayDate: '' }
};

const SETTINGS_KEY = 'hb_settings';

const DEPRECATED_MODELS = {
  'gemini-2.0-flash': 'gemini-3.8-flash',
  'gemini-2.0-flash-lite': 'gemini-3.8-flash-lite',
  'gemini-1.5-pro': 'gemini-3.8-pro',
  'gemini-1.5-flash': 'gemini-3.8-flash',
  'gemini-pro': 'gemini-3.8-pro'
};

export async function getSettings() {
  const obj = await chrome.storage.local.get(SETTINGS_KEY);
  const s = { ...DEFAULT_SETTINGS, ...(obj[SETTINGS_KEY] || {}) };
  let dirty = false;
  const upgraded = DEPRECATED_MODELS[s.geminiModel];
  if (upgraded) { s.geminiModel = upgraded; dirty = true; }
  // v1.2.1: yeni kategorileri (magazin, sakarya, amasya) mevcut kullanıcılara ekle
  if (!s.catsMigrated121) {
    const add = ['magazin', 'sakarya', 'amasya'].filter(c => !(s.enabledCategories || []).includes(c));
    if (add.length) s.enabledCategories = [...(s.enabledCategories || []), ...add];
    s.catsMigrated121 = true;
    dirty = true;
  }
  if (dirty) chrome.storage.local.set({ [SETTINGS_KEY]: s }).catch(() => {});
  return s;
}

export async function saveSettings(patch) {
  const s = await getSettings();
  const next = { ...s, ...patch };
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

export function uuid() {
  return crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(36).slice(2);
}

export function hashStr(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

// --- Hafif RSS/Atom ayrıştırıcı (service worker'da DOMParser yok) ---

export function fetchT(url, opts = {}, ms = 20000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('zaman aşımı (' + ms + 'ms)')), ms);
  return fetch(url, { ...opts, signal: ctrl.signal }).finally(() => clearTimeout(timer));
}

function pick(block, tags) {
  for (const tag of tags) {
    const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
    const m = block.match(re);
    if (m) return m[1];
    const self = block.match(new RegExp(`<${tag}[^>]*href=["']([^"']+)["'][^>]*\\/>`, 'i'));
    if (self) return self[1];
  }
  return '';
}

function attrOf(block, tag, attr) {
  const m = block.match(new RegExp(`<${tag}[^>]*\\s${attr}=["']([^"']+)["']`, 'i'));
  return m ? m[1] : '';
}

export function decodeEntities(text) {
  if (!text) return '';
  const named = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
    ldquo: '\u201C', rdquo: '\u201D', lsquo: '\u2018', rsquo: '\u2019',
    hellip: '\u2026', mdash: '\u2014', ndash: '\u2013', '#039': "'",
    auml: '\u00E4', ouml: '\u00F6', uuml: '\u00FC', szlig: '\u00DF',
    ccedil: '\u00E7', gbreve: '\u011F', dotlessi: '\u0131',
    Auml: '\u00C4', Ouml: '\u00D6', Uuml: '\u00DC', Ccedil: '\u00C7', Gbreve: '\u011E'
  };
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&(\w+);/g, (m, name) => named[name.toLowerCase()] ?? m);
}

export function stripHtml(html) {
  return decodeEntities(String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

export async function fetchFeed(url) {
  const res = await fetchT(url, { credentials: "omit" });
  if (!res.ok) throw new Error('Feed HTTP ' + res.status + ' — ' + url);
  const xml = await res.text();
  const items = [];
  const blocks = [...xml.matchAll(/<item[^>]*>([\s\S]*?)<\/item>/gi)].map(m => m[1]);
  const atomBlocks = blocks.length ? [] : [...xml.matchAll(/<entry[^>]*>([\s\S]*?)<\/entry>/gi)].map(m => m[1]);
  for (const b of blocks.length ? blocks : atomBlocks) {
    const title = decodeEntities(pick(b, ['title']));
    const link = decodeEntities(pick(b, ['link', 'guid']));
    const description = stripHtml(decodeEntities(pick(b, ['description', 'summary', 'content:encoded', 'content'])));
    const pubDate = pick(b, ['pubDate', 'published', 'updated']);
    const image =
      attrOf(b, 'media:content', 'url') ||
      attrOf(b, 'media:thumbnail', 'url') ||
      attrOf(b, 'enclosure', 'url') ||
      (description.match(/<img[^>]+src=["']([^"']+)["']/i) || [])[1] ||
      '';
    if (title && link) items.push({ title: title.trim(), link: link.trim(), description, pubDate, image });
  }
  return items;
}

export function slugify(text) {
  const map = { 'ç': 'c', 'ğ': 'g', 'ı': 'i', 'ö': 'o', 'ş': 's', 'ü': 'u', 'İ': 'i', 'Ç': 'c', 'Ğ': 'g', 'Ö': 'o', 'Ş': 's', 'Ü': 'u' };
  return String(text).replace(/[çğıöşüÇĞİÖŞÜ]/g, ch => map[ch] || ch)
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
}

export function excerpt(text, max = 160) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return cut.slice(0, cut.lastIndexOf(' ')) + '…';
}

// --- Gemini istemcisi (yapılandırılmış JSON çıktısı) ---

export async function callGemini({ apiKey, model, prompt, schema, temperature = 0.8 }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature,
      responseMimeType: 'application/json',
      ...(schema ? { responseSchema: schema } : {})
    }
  };
  const res = await fetchT(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    let msg = data?.error?.message || 'Gemini HTTP ' + res.status;
    if (/no longer available|not found|is not supported/i.test(msg)) {
      msg += ' → Çözüm: Panel > Ayarlar > Gemini bölümünde model adını güncelleyin (örn. gemini-3.8-flash). Güncel liste: aistudio.google.com/models';
    }
    throw new Error('Gemini hatası: ' + msg);
  }
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts.map(p => p.text || '').join('');
  let parsed;
  try { parsed = JSON.parse(text); }
  catch { throw new Error('Gemini geçerli JSON döndürmedi: ' + excerpt(text, 200)); }
  return { parsed, usage: data?.usageMetadata || {} };
}

// --- Google Trends ---

export async function fetchTrends(geo = 'TR') {
  const url = `https://trends.google.com/trending/rss?geo=${encodeURIComponent(geo)}`;
  const res = await fetchT(url, { credentials: "omit" });
  if (!res.ok) throw new Error('Trends HTTP ' + res.status);
  const xml = await res.text();
  return [...xml.matchAll(/<item[^>]*>([\s\S]*?)<\/item>/gi)]
    .map(m => decodeEntities(pick(m[1], ['title'])).trim())
    .filter(Boolean)
    .slice(0, 10);
}

// ---------------- Kaynak kataloğu (15+ yayıncı, kategori bazlı) ----------------

const GN = (q) => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=tr&gl=TR&ceid=TR:tr`;

export const NEWS_CATEGORIES = {
  sondakika: {
    label: 'Son Dakika',
    feeds: [
      { url: 'https://www.trthaber.com/sondakika.rss', source: 'TRT Haber' },
      { url: 'https://www.ntv.com.tr/son-dakika.rss', source: 'NTV' },
      { url: 'https://www.aa.com.tr/tr/rss/default?cat=guncel', source: 'Anadolu Ajansı' },
      { url: 'https://www.cnnturk.com/feed/rss/all/news', source: 'CNN Türk' },
      { url: 'https://www.haberturk.com/rss/kategori/sondakika.xml', source: 'Habertürk' },
      { url: 'https://www.cumhuriyet.com.tr/rss/son_dakika.xml', source: 'Cumhuriyet' },
      { url: GN('son dakika'), source: 'Google Haberler' }
    ]
  },
  gundem: {
    label: 'Gündem',
    feeds: [
      { url: 'https://www.ntv.com.tr/gundem.rss', source: 'NTV' },
      { url: 'https://www.trthaber.com/gundem_articles.rss', source: 'TRT Haber' },
      { url: 'https://www.aa.com.tr/tr/rss/default?cat=guncel', source: 'Anadolu Ajansı' },
      { url: 'https://www.cnnturk.com/feed/rss/turkiye/news', source: 'CNN Türk' },
      { url: 'https://www.hurriyet.com.tr/rss/gundem', source: 'Hürriyet' },
      { url: 'https://www.milliyet.com.tr/rss/gundem', source: 'Milliyet' },
      { url: 'https://www.sozcu.com.tr/feed/', source: 'Sözcü' },
      { url: GN('Türkiye gündem'), source: 'Google Haberler' }
    ]
  },
  ekonomi: {
    label: 'Ekonomi',
    feeds: [
      { url: 'https://www.trthaber.com/ekonomi_articles.rss', source: 'TRT Haber' },
      { url: 'https://www.ntv.com.tr/ekonomi.rss', source: 'NTV' },
      { url: 'https://www.bloomberght.com/rss', source: 'Bloomberg HT' },
      { url: 'https://www.hurriyet.com.tr/rss/ekonomi', source: 'Hürriyet' },
      { url: 'https://www.milliyet.com.tr/rss/ekonomi', source: 'Milliyet' },
      { url: 'https://www.cnnturk.com/feed/rss/ekonomi/news', source: 'CNN Türk' },
      { url: GN('ekonomi döviz altın'), source: 'Google Haberler' }
    ]
  },
  spor: {
    label: 'Spor',
    feeds: [
      { url: 'https://www.trthaber.com/spor_articles.rss', source: 'TRT Haber' },
      { url: 'https://www.ntv.com.tr/spor.rss', source: 'NTV' },
      { url: 'https://www.cnnturk.com/feed/rss/spor/news', source: 'CNN Türk' },
      { url: 'https://www.hurriyet.com.tr/rss/spor', source: 'Hürriyet' },
      { url: 'https://www.milliyet.com.tr/rss/spor', source: 'Milliyet' },
      { url: 'https://www.haberturk.com/rss/kategori/spor.xml', source: 'Habertürk Spor' },
      { url: 'https://www.aa.com.tr/tr/rss/default?cat=spor', source: 'Anadolu Ajansı Spor' },
      { url: GN('spor transfer'), source: 'Google Haberler' },
      { url: GN('Süper Lig maç'), source: 'Google Haberler' }
    ]
  },
  teknoloji: {
    label: 'Teknoloji',
    feeds: [
      { url: 'https://www.trthaber.com/bilim_teknoloji_articles.rss', source: 'TRT Haber' },
      { url: 'https://www.ntv.com.tr/teknoloji.rss', source: 'NTV' },
      { url: 'https://www.aa.com.tr/tr/rss/default?cat=teknoloji', source: 'Anadolu Ajansı' },
      { url: 'https://www.technopat.net/feed/', source: 'Technopat' },
      { url: 'https://webrazzi.com/feed/', source: 'Webrazzi' },
      { url: 'https://www.cnnturk.com/feed/rss/teknoloji/news', source: 'CNN Türk' },
      { url: GN('teknoloji yapay zeka'), source: 'Google Haberler' }
    ]
  },
  bilim: {
    label: 'Bilim & Uzay',
    feeds: [
      { url: 'https://www.aa.com.tr/tr/rss/default?cat=bilim', source: 'Anadolu Ajansı' },
      { url: 'https://www.ntv.com.tr/bilim.rss', source: 'NTV' },
      { url: GN('bilim uzay keşif'), source: 'Google Haberler' }
    ]
  },
  dunya: {
    label: 'Dünya',
    feeds: [
      { url: 'https://www.trthaber.com/dunya_articles.rss', source: 'TRT Haber' },
      { url: 'https://www.ntv.com.tr/dunya.rss', source: 'NTV' },
      { url: 'https://feeds.bbci.co.uk/turkce/rss.xml', source: 'BBC Türkçe' },
      { url: 'https://rss.dw.com/rdf/rss-tur-all', source: 'DW Türkçe' },
      { url: 'https://tr.euronews.com/rss', source: 'Euronews' },
      { url: 'https://www.hurriyet.com.tr/rss/dunya', source: 'Hürriyet' },
      { url: 'https://www.aljazeera.com/xml/rss/all.xml', source: 'Al Jazeera (EN)' },
      { url: 'https://sputnikglobe.com/export/rss2/archive/index.xml', source: 'Sputnik (EN)' },
      { url: 'https://www.rt.com/rss/news/', source: 'RT (EN)' },
      { url: GN('dünya haberleri'), source: 'Google Haberler' }
    ]
  },
  magazin: {
    label: 'Magazin & Ünlüler',
    feeds: [
      { url: 'https://www.haberturk.com/rss/kategori/magazin.xml', source: 'Habertürk Magazin' },
      { url: 'https://www.cnnturk.com/feed/rss/magazin/news', source: 'CNN Türk Magazin' },
      { url: 'https://www.hurriyet.com.tr/rss/magazin', source: 'Hürriyet Kelebek' },
      { url: GN('magazin ünlü'), source: 'Google Haberler' }
    ]
  },
  sakarya: {
    label: 'Yerel: Sakarya',
    feeds: [
      { url: 'https://www.habersakarya.com/rss', source: 'Haber Sakarya' },
      { url: 'https://www.ayrintigazetesi.com/rss', source: 'Ayrıntı Gazetesi (Sakarya)' },
      { url: 'https://www.medyabar.com/rss', source: 'Medyabar' },
      { url: GN('Sakarya son dakika'), source: 'Google Haberler' },
      { url: GN('Sakarya Adapazarı'), source: 'Google Haberler' },
      { url: GN('Sakarya Serdivan Erenler'), source: 'Google Haberler' },
      { url: GN('Sakarya Akyazı Hendek'), source: 'Google Haberler' },
      { url: GN('Sakarya Karasu Sapanca Kocaali'), source: 'Google Haberler' }
    ]
  },
  amasya: {
    label: 'Yerel: Amasya',
    feeds: [
      { url: 'https://www.amasyagazetesi.com/rss', source: 'Amasya Gazetesi' },
      { url: 'https://www.merzifonhaber.com/rss', source: 'Merzifon Haber' },
      { url: 'https://www.karadenizhaberajansi.com/rss', source: 'Karadeniz Haber Ajansı' },
      { url: GN('Amasya son dakika'), source: 'Google Haberler' },
      { url: GN('Amasya Merzifon'), source: 'Google Haberler' },
      { url: GN('Amasya Suluova Taşova'), source: 'Google Haberler' },
      { url: GN('Amasya Gümüşhacıköy Göynücek'), source: 'Google Haberler' }
    ]
  },
  saglik: {
    label: 'Sağlık',
    feeds: [
      { url: 'https://www.trthaber.com/saglik_articles.rss', source: 'TRT Haber' },
      { url: 'https://www.ntv.com.tr/saglik.rss', source: 'NTV' },
      { url: 'https://www.aa.com.tr/tr/rss/default?cat=saglik', source: 'Anadolu Ajansı' },
      { url: GN('sağlık araştırma'), source: 'Google Haberler' }
    ]
  },
  kultur: {
    label: 'Kültür & Sanat',
    feeds: [
      { url: 'https://www.trthaber.com/kultur_sanat_articles.rss', source: 'TRT Haber' },
      { url: 'https://www.ntv.com.tr/sanat.rss', source: 'NTV' },
      { url: 'https://www.aa.com.tr/tr/rss/default?cat=kultur-sanat', source: 'Anadolu Ajansı' },
      { url: 'https://www.cnnturk.com/feed/rss/kultur-sanat/news', source: 'CNN Türk' },
      { url: GN('kültür sanat sinema'), source: 'Google Haberler' }
    ]
  },
  otomotiv: {
    label: 'Otomotiv',
    feeds: [
      { url: 'https://www.ntv.com.tr/otomobil.rss', source: 'NTV' },
      { url: GN('otomotiv elektrikli araç'), source: 'Google Haberler' }
    ]
  }
};

export function catalogFeeds(enabledCategories, useGoogleNews = true) {
  const out = [];
  for (const cat of enabledCategories || []) {
    const group = NEWS_CATEGORIES[cat];
    if (!group) continue;
    for (const f of group.feeds) {
      if (!useGoogleNews && f.source === 'Google Haberler') continue;
      out.push({ ...f, category: cat });
    }
  }
  return out;
}

// ---------------- Çoklu AI zinciri: Gemini → Groq → OpenRouter ----------------

function extractJson(text) {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('AI yanıtı JSON içermiyor: ' + excerpt(text, 150));
  return JSON.parse(m[0]);
}

async function callOpenAICompatible({ endpoint, apiKey, model, prompt, providerName }) {
  const res = await fetchT(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: 'Yalnızca geçerli JSON döndür. Başka hiçbir metin yazma.' },
        { role: 'user', content: prompt }
      ],
      temperature: 0.8,
      response_format: { type: 'json_object' }
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || data?.message || `${providerName} HTTP ${res.status}`;
    throw new Error(`${providerName} hatası: ${msg}`);
  }
  const content = data?.choices?.[0]?.message?.content || '';
  return { parsed: extractJson(content), usage: data?.usage || {} };
}

export function splitKeys(raw) {
  return String(raw || '').split(/[\n,;]+/).map(k => k.trim()).filter(Boolean);
}

export async function callAIChain(settings, { prompt, schema }) {
  const attempts = [];
  if (settings.aiProvider === 'auto' || settings.aiProvider === 'gemini') {
    const keys = splitKeys(settings.geminiApiKey);
    keys.forEach((key, idx) => attempts.push([`gemini#${idx + 1}`, async () => {
      const r = await callGemini({ apiKey: key, model: settings.geminiModel, prompt, schema });
      return { ...r, provider: `Gemini (anahtar ${idx + 1})` };
    }]));
  }
  if (settings.aiProvider === 'auto' || settings.aiProvider === 'groq') {
    if (settings.groqKey) attempts.push(['groq', async () => {
      const r = await callOpenAICompatible({
        endpoint: 'https://api.groq.com/openai/v1/chat/completions',
        apiKey: settings.groqKey, model: settings.groqModel || 'llama-3.3-70b-versatile',
        prompt, providerName: 'Groq'
      });
      return { ...r, provider: 'Groq' };
    }]);
  }
  if (settings.aiProvider === 'auto' || settings.aiProvider === 'openrouter') {
    if (settings.openrouterKey) attempts.push(['openrouter', async () => {
      const r = await callOpenAICompatible({
        endpoint: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey: settings.openrouterKey, model: settings.openrouterModel || 'openrouter/free',
        prompt, providerName: 'OpenRouter'
      });
      return { ...r, provider: 'OpenRouter' };
    }]);
  }
  if (!attempts.length) throw new Error('Kullanılabilir AI sağlayıcı yok. Ayarlar > AI Sağlayıcılar bölümünden en az bir anahtar girin.');
  const errors = [];
  for (const [name, fn] of attempts) {
    try { return await fn(); }
    catch (e) { errors.push(`${name}: ${e.message}`); }
  }
  throw new Error('Tüm AI sağlayıcılar başarısız → ' + errors.join(' | '));
}

// ---------------- Görsel zinciri: kaynak → Commons → Pexels → Pixabay ----------------

function isUsableImage(url) {
  if (!url) return false;
  try {
    const u = new URL(url);
    if (u.hostname === 'news.google.com' || u.hostname.endsWith('.gstatic.com')) return false;
    if (/favicon|logo|placeholder|no[-_]?image|avatar|sprite/i.test(u.pathname)) return false;
    return true;
  } catch { return false; }
}

export async function commonsImage(query, exclude = []) {
  const api = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query + ' filetype:bitmap')}&gsrlimit=5&gsrnamespace=6&prop=imageinfo&iiprop=url|extmetadata&format=json&origin=*`;
  const res = await fetchT(api, { credentials: "omit" });
  if (!res.ok) throw new Error('Commons HTTP ' + res.status);
  const data = await res.json();
  const pages = Object.values(data?.query?.pages || {}).sort((a, b) => (a.index || 99) - (b.index || 99));
  const excluded = new Set((exclude || []).map(u => String(u).split('?')[0]));
  for (const p of pages) {
    const url = p?.imageinfo?.[0]?.url;
    if (url && isUsableImage(url) && !excluded.has(url.split('?')[0])) return url;
  }
  return null;
}

export async function pexelsImage(query, key, exclude = []) {
  const res = await fetchT(`https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=5`, {
    headers: { Authorization: key }
  });
  if (!res.ok) throw new Error('Pexels HTTP ' + res.status);
  const data = await res.json();
  const excluded = new Set((exclude || []).map(u => String(u).split('?')[0]));
  const photo = (data?.photos || []).find(p => p?.src?.large && !excluded.has(p.src.large.split('?')[0]));
  return photo?.src?.large || null;
}

export async function pixabayImage(query, key, exclude = []) {
  const res = await fetchT(`https://pixabay.com/api/?key=${encodeURIComponent(key)}&q=${encodeURIComponent(query)}&image_type=photo&per_page=5`);
  if (!res.ok) throw new Error('Pixabay HTTP ' + res.status);
  const data = await res.json();
  const excluded = new Set((exclude || []).map(u => String(u).split('?')[0]));
  const hit = (data?.hits || []).find(h => h?.largeImageURL && !excluded.has(h.largeImageURL.split('?')[0]));
  return hit?.largeImageURL || null;
}
