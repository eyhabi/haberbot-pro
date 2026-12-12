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
  tone: 'haber',
  language: 'tr',
  imageMode: 'hotlink', // hotlink | imgbb | none
  imgbbKey: '',
  trendsEnabled: true,
  trendsGeo: 'TR',
  trendsKeywords: [],
  fixedKeywords: [],
  authorNote: '',
  feeds: [
    'https://www.ntv.com.tr/gundem.rss',
    'https://www.hurriyet.com.tr/rss/anasayfa',
    'https://tr.euronews.com/rss'
  ],
  feedCursor: 0,
  seen: {},
  history: [],
  logs: [],
  stats: { generated: 0, published: 0, failed: 0, tokens: 0 }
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
  const upgraded = DEPRECATED_MODELS[s.geminiModel];
  if (upgraded) {
    s.geminiModel = upgraded;
    chrome.storage.local.set({ [SETTINGS_KEY]: s }).catch(() => {});
  }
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
  const res = await fetch(url, { credentials: 'omit' });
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
  const res = await fetch(url, {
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
  const res = await fetch(url, { credentials: 'omit' });
  if (!res.ok) throw new Error('Trends HTTP ' + res.status);
  const xml = await res.text();
  return [...xml.matchAll(/<item[^>]*>([\s\S]*?)<\/item>/gi)]
    .map(m => decodeEntities(pick(m[1], ['title'])).trim())
    .filter(Boolean)
    .slice(0, 10);
}
