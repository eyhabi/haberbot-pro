import {
  getSettings, saveSettings, callGemini, fetchFeed, fetchTrends,
  hashStr, slugify, excerpt, stripHtml, uuid
} from './utils.js';

const ALARM = 'hb-auto-run';
const MAX_LOGS = 200;
const MAX_HISTORY = 200;
const MAX_SEEN = 2000;

// ---------------- Logging ----------------

export async function log(level, message) {
  const s = await getSettings();
  const entry = { t: Date.now(), level, message: String(message).slice(0, 500) };
  const logs = [entry, ...(s.logs || [])].slice(0, MAX_LOGS);
  await saveSettings({ logs });
}

async function bumpStats(patch) {
  const s = await getSettings();
  const stats = { ...s.stats };
  for (const [k, v] of Object.entries(patch)) stats[k] = (stats[k] || 0) + v;
  await saveSettings({ stats });
}

// ---------------- Google OAuth (Blogger) ----------------

const SCOPES = ['https://www.googleapis.com/auth/blogger'].join(' ');

function redirectUri() {
  return `https://${chrome.runtime.id}.chromiumapp.org/`;
}

async function exchangeCode(code, settings) {
  const body = new URLSearchParams({
    code,
    client_id: settings.clientId,
    client_secret: settings.clientSecret,
    redirect_uri: redirectUri(),
    grant_type: 'authorization_code'
  });
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error('OAuth token alınamadı: ' + (data.error_description || data.error || res.status));
  }
  return data;
}

async function refreshAccessToken(settings) {
  const body = new URLSearchParams({
    refresh_token: settings.refreshToken,
    client_id: settings.clientId,
    client_secret: settings.clientSecret,
    grant_type: 'refresh_token'
  });
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error('OAuth yenileme başarısız: ' + (data.error_description || data.error || res.status));
  }
  return data;
}

export async function startOAuth() {
  const settings = await getSettings();
  if (!settings.clientId || !settings.clientSecret) {
    throw new Error('Önce Ayarlar sekmesinden Google OAuth Client ID ve Secret girin.');
  }
  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', settings.clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri());
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', SCOPES);
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'consent');

  const redirect = await chrome.identity.launchWebAuthFlow({
    url: authUrl.toString(),
    interactive: true
  });
  if (!redirect) throw new Error('OAuth akışı iptal edildi.');
  const code = new URL(redirect).searchParams.get('code');
  if (!code) throw new Error('OAuth yanıtında code yok.');

  const tokens = await exchangeCode(code, settings);
  await saveSettings({
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token || settings.refreshToken,
    tokenExpiresAt: Date.now() + (tokens.expires_in || 3600) * 1000 - 60000
  });
  await log('info', 'Google hesabı bağlandı.');
  return true;
}

export async function getAccessToken() {
  let s = await getSettings();
  if (!s.refreshToken) throw new Error('Google hesabı bağlı değil. Ayarlar > Hesap bağla.');
  if (s.accessToken && Date.now() < s.tokenExpiresAt) return s.accessToken;
  const tokens = await refreshAccessToken(s);
  await saveSettings({
    accessToken: tokens.access_token,
    tokenExpiresAt: Date.now() + (tokens.expires_in || 3600) * 1000 - 60000
  });
  return tokens.access_token;
}

async function bloggerFetch(path, options = {}) {
  const token = await getAccessToken();
  const res = await fetch(`https://www.googleapis.com/blogger/v3${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.headers || {})
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || 'Blogger HTTP ' + res.status;
    if (res.status === 401) {
      await saveSettings({ accessToken: '', tokenExpiresAt: 0 });
    }
    throw new Error('Blogger hatası: ' + msg);
  }
  return data;
}

export async function listBlogs() {
  const data = await bloggerFetch('/users/self/blogs?maxResults=50');
  return (data.items || []).map(b => ({ id: b.id, name: b.name, url: b.url }));
}

// ---------------- Görsel ----------------

async function findImage(item, settings) {
  if (settings.imageMode === 'none') return null;
  if (item.image) return item.image;
  try {
    const res = await fetch(item.link, { credentials: 'omit' });
    const html = await res.text();
    const og = (html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) || [])[1] ||
      (html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i) || [])[1];
    if (og) return og;
  } catch { /* görsel opsiyonel */ }
  return null;
}

async function uploadToImgbb(imageUrl, settings) {
  const res = await fetch(imageUrl, { credentials: 'omit' });
  const blob = await res.blob();
  const b64 = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
  const body = new URLSearchParams({ key: settings.imgbbKey, image: b64 });
  const up = await fetch('https://api.imgbb.com/1/upload', { method: 'POST', body });
  const data = await up.json().catch(() => ({}));
  if (!up.ok || !data?.data?.url) throw new Error('ImgBB yüklemesi başarısız.');
  return data.data.url;
}

// ---------------- İçerik üretimi (Gemini) ----------------

function buildPrompt({ item, trends, settings, articleText }) {
  const toneMap = {
    haber: 'tarafsız, profesyonel bir haber dili',
    analiz: 'derinlemesine, analitik bir dil',
    blog: 'samimi ve akıcı bir blog dili'
  };
  const kw = [...(settings.fixedKeywords || []), ...(settings.trendsEnabled ? trends.slice(0, 3) : [])]
    .filter(Boolean).join(', ');
  return `Sen Türkiye'nin önde gelen bir haber portalında çalışan deneyimli bir SEO editörüsün.
Aşağıdaki kaynak haberi temel alarak, TAMAMEN ÖZGÜN yeni bir Türkçe haber makalesi üret.
Kaynaktan kelimesi kelimesine kopyalama; bilgiyi yeniden yorumla, farklı bir yapı ve anlatım kullan.

KAYNAK BAŞLIK: ${item.title}
KAYNAK ÖZET: ${item.description}
${articleText ? 'KAYNAK MAKALE METNİ (kısmi):\n' + articleText.slice(0, 6000) : ''}

İSTEKLER:
- Dil: ${settings.language}. Üslup: ${toneMap[settings.tone] || toneMap.haber}.
- Uzunluk: yaklaşık ${settings.wordCount} kelime.
- Yapı: 5N1K'ya uygun giriş paragrafı; sonra en az 2 adet H2 (##) başlık, gerekiyorsa H3; makale sonunda "Sık Sorulan Sorular" bölümü (2-3 soru-cevap).
- ${kw ? 'Bu anahtar kelimeleri doğal biçimde kullan: ' + kw + '.' : 'Başlıkta geçen anahtar kelimeleri doğal kullan.'}
- HTML döndürme: yalnızca content alanında H2'ler için <h2>, H3 için <h3>, paragraflar için <p>, listeler için <ul><li> kullan. <html>, <body>, <h1> KULLANMA. Markdown işareti (#) kullanma.
${settings.authorNote ? '- Editör notu: ' + settings.authorNote : ''}

JSON olarak döndürülmesi gereken alanlar:
- title: 60-70 karakter, tıklanabilir ve anahtar kelime içeren haber başlığı (sitede H1 olacak, ### veya "Başlık:" yazma)
- seoTitle: 55-60 karakter SEO başlığı
- metaDescription: 140-155 karakter meta açıklama
- slug: kısa, Türkçe karakterlerden arındırılmış URL uyumlu ifadesi
- content: yukarıdaki kurallara uygun HTML makale gövdesi
- labels: 3-5 adet Blogger etiketi (dizi)
- imageAlt: öne çıkan görsel için SEO uyumlu alt metni
- summary: 1-2 cümlelik özet`;
}

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
    seoTitle: { type: 'STRING' },
    metaDescription: { type: 'STRING' },
    slug: { type: 'STRING' },
    content: { type: 'STRING' },
    labels: { type: 'ARRAY', items: { type: 'STRING' } },
    imageAlt: { type: 'STRING' },
    summary: { type: 'STRING' }
  },
  required: ['title', 'content', 'labels', 'imageAlt']
};

// ---------------- Ana pipeline ----------------

async function pickFeedItem(settings) {
  const feeds = (settings.feeds || []).filter(Boolean);
  if (!feeds.length) throw new Error('Kaynak RSS listesi boş. Ayarlar > Kaynaklar sekmesinden ekleyin.');
  let cursor = settings.feedCursor % feeds.length;
  for (let attempt = 0; attempt < feeds.length; attempt++) {
    const feedUrl = feeds[cursor];
    try {
      const items = await fetchFeed(feedUrl);
      const seen = settings.seen || {};
      const fresh = items.find(it => !seen[hashStr(it.link)] && !seen[hashStr(it.title.toLowerCase())]);
      if (fresh) {
        await saveSettings({ feedCursor: (cursor + 1) % feeds.length });
        return { item: fresh, feedUrl };
      }
      await log('info', `Yeni haber yok: ${feedUrl}`);
    } catch (e) {
      await log('error', `Feed okunamadı (${feedUrl}): ${e.message}`);
    }
    cursor = (cursor + 1) % feeds.length;
  }
  await saveSettings({ feedCursor: cursor });
  throw new Error('Tüm kaynaklarda işlenmemiş haber bulunamadı.');
}

async function fetchArticleText(item) {
  try {
    const res = await fetch(item.link, { credentials: 'omit' });
    const html = await res.text();
    const paras = [...html.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
      .map(m => stripHtml(m[1]))
      .filter(p => p.length > 60);
    return paras.join('\n\n').slice(0, 9000);
  } catch {
    return '';
  }
}

function buildPostHtml({ article, imageHtml }) {
  const faqMatch = article.content.match(/<h2[^>]*>[^<]*(Sık Sorulan|SSS|FAQ)[^<]*<\/h2>/i);
  const content = article.content;
  return `${imageHtml}${content}
<div style="margin-top:24px;padding:16px;border-radius:8px;background:#f6f7fb;border:1px solid #e5e7eb;font-size:14px">
<strong>${faqMatch ? '' : 'Özet: '}${faqMatch ? '' : excerpt(article.summary || stripHtml(content), 180)}</strong>
</div>`;
}

async function generateOne(settings, { forceItem } = {}) {
  let item, feedUrl;
  if (forceItem) { item = forceItem.item; feedUrl = forceItem.feedUrl || ''; }
  else ({ item, feedUrl } = await pickFeedItem(settings));

  const seenKey = hashStr(item.link);
  if (!forceItem && (settings.seen || {})[seenKey]) throw new Error('Bu haber zaten işlendi.');

  await log('info', `İşleniyor: "${excerpt(item.title, 60)}" (${feedUrl})`);

  let trends = [];
  if (settings.trendsEnabled) {
    try { trends = await fetchTrends(settings.trendsGeo); }
    catch (e) { await log('error', 'Google Trends alınamadı: ' + e.message); }
  }

  const articleText = await fetchArticleText(item);

  const { parsed: article, usage } = await callGemini({
    apiKey: settings.geminiApiKey,
    model: settings.geminiModel,
    prompt: buildPrompt({ item, trends, settings, articleText }),
    schema: SCHEMA
  });
  await bumpStats({ tokens: (usage.totalTokenCount || 0), generated: 1 });

  // Görsel
  let imageUrl = null;
  if (settings.imageMode !== 'none') {
    imageUrl = await findImage(item, settings);
    if (imageUrl && settings.imageMode === 'imgbb' && settings.imgbbKey) {
      try { imageUrl = await uploadToImgbb(imageUrl, settings); }
      catch (e) { await log('error', 'ImgBB yüklenemedi, hotlink kullanılacak: ' + e.message); }
    }
  }
  const imageHtml = imageUrl
    ? `<figure><img src="${imageUrl}" alt="${article.imageAlt || article.title}" title="${article.seoTitle || article.title}" loading="lazy" /><figcaption>${article.imageAlt || ''}</figcaption></figure>`
    : '';

  const html = buildPostHtml({ article, imageHtml });
  const labels = (article.labels || []).slice(0, 5);

  // Blogger'a gönder
  let postUrl = '';
  let status = settings.publishMode === 'publish' ? 'yayınlandı' : 'taslak olarak kaydedildi';
  if (settings.blogId) {
    const created = await bloggerFetch(
      `/blogs/${settings.blogId}/posts/?isDraft=${settings.publishMode === 'draft'}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'blogger#post',
          blog: { id: settings.blogId },
          title: article.title,
          content: html,
          labels
        })
      }
    );
    postUrl = created.url || '';
    await bumpStats({ published: 1 });
    await log('info', `✅ Blogger'a ${status}: ${article.title}${postUrl ? ' → ' + postUrl : ''}`);
  } else {
    await log('info', `✅ Üretildi (blog seçili değil, sadece kaydedildi): ${article.title}`);
  }

  // Geçmiş ve mükerrer kaydı
  const s = await getSettings();
  const history = [{
    id: uuid(),
    t: Date.now(),
    title: article.title,
    seoTitle: article.seoTitle || '',
    metaDescription: article.metaDescription || '',
    slug: article.slug || slugify(article.title),
    labels,
    summary: article.summary || '',
    imageUrl: imageUrl || '',
    source: item.link,
    sourceTitle: item.title,
    blogUrl: postUrl,
    status: settings.blogId ? (settings.publishMode === 'publish' ? 'published' : 'draft') : 'generated'
  }, ...(s.history || [])].slice(0, MAX_HISTORY);
  const seen = { ...(s.seen || {}), [seenKey]: Date.now() };
  const seenKeys = Object.keys(seen);
  if (seenKeys.length > MAX_SEEN) {
    seenKeys.sort((a, b) => seen[a] - seen[b]);
    for (const k of seenKeys.slice(0, seenKeys.length - MAX_SEEN)) delete seen[k];
  }
  await saveSettings({ history, seen });
  return history[0];
}

let running = false;

export async function runOnce() {
  if (running) { await log('info', 'Bir işlem zaten çalışıyor, atlandı.'); return null; }
  running = true;
  try {
    const settings = await getSettings();
    if (!settings.geminiApiKey) throw new Error('Gemini API anahtarı ayarlanmamış. Ayarlar sekmesine girin.');
    const result = await generateOne(settings);
    return result;
  } catch (e) {
    await bumpStats({ failed: 1 });
    await log('error', '❌ ' + e.message);
    throw e;
  } finally {
    running = false;
  }
}

// ---------------- Zamanlama ----------------

async function applyAlarm(settings) {
  await chrome.alarms.clear(ALARM);
  if (settings.autoEnabled && settings.intervalMinutes >= 5) {
    chrome.alarms.create(ALARM, { periodInMinutes: Number(settings.intervalMinutes) });
  }
}

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === ALARM) runOnce().catch(() => {});
});

chrome.runtime.onInstalled.addListener(async () => {
  const s = await getSettings();
  await applyAlarm(s);
});

// ---------------- Mesaj yönlendirici ----------------

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      switch (msg.type) {
        case 'getState': {
          sendResponse({ ok: true, state: await getSettings() });
          break;
        }
        case 'saveSettings': {
          const next = await saveSettings(msg.patch || {});
          await applyAlarm(next);
          sendResponse({ ok: true, state: next });
          break;
        }
        case 'runOnce': {
          const result = await runOnce();
          sendResponse({ ok: true, result });
          break;
        }
        case 'startOAuth': {
          await startOAuth();
          sendResponse({ ok: true });
          break;
        }
        case 'listBlogs': {
          sendResponse({ ok: true, blogs: await listBlogs() });
          break;
        }
        case 'clearHistory': {
          await saveSettings({ history: [] });
          sendResponse({ ok: true });
          break;
        }
        case 'generateFromItem': {
          const settings = await getSettings();
          const result = await generateOne(settings, { forceItem: msg.item });
          sendResponse({ ok: true, result });
          break;
        }
        default:
          sendResponse({ ok: false, error: 'Bilinmeyen mesaj: ' + msg.type });
      }
    } catch (e) {
      sendResponse({ ok: false, error: e.message });
    }
  })();
  return true;
});
