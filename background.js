import {
  getSettings, saveSettings, callAIChain, fetchFeed, fetchTrends,
  hashStr, slugify, excerpt, stripHtml, uuid, fetchT,
  catalogFeeds, commonsImage, pexelsImage, pixabayImage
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
  const today = new Date().toDateString();
  if (stats.todayDate !== today) { stats.todayDate = today; stats.today = 0; }
  if (patch.today) stats.today = (s.stats.today || 0) + patch.today;
  await saveSettings({ stats });
}

function withinActiveHours(s) {
  const h = new Date().getHours();
  const from = Number(s.activeFrom ?? 0);
  const to = Number(s.activeTo ?? 24);
  if (from <= to) return h >= from && h < to;
  return h >= from || h < to;
}

async function dailyLimitReached(s) {
  const limit = Number(s.dailyLimit || 0);
  if (limit <= 0) return false;
  const st = s.stats || {};
  const today = new Date().toDateString();
  const todayCount = st.todayDate === today ? (st.today || 0) : 0;
  return todayCount >= limit;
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
  const res = await fetchT('https://oauth2.googleapis.com/token', {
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
  const res = await fetchT('https://oauth2.googleapis.com/token', {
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
  const res = await fetchT(`https://www.googleapis.com/blogger/v3${path}`, {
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

function normalizeTitle(t) {
  const map = { 'ç': 'c', 'ğ': 'g', 'ı': 'i', 'ö': 'o', 'ş': 's', 'ü': 'u', 'â': 'a', 'î': 'i', 'û': 'u' };
  return String(t || '').toLowerCase()
    .replace(/[çğıöşüâîû]/g, ch => map[ch] || ch)
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

async function isDuplicateOnBlog(blogId, title) {
  try {
    const data = await bloggerFetch(`/blogs/${blogId}/posts?maxResults=50&fields=items(title)`);
    const norm = normalizeTitle(title);
    return (data.items || []).some(p => {
      const other = normalizeTitle(p.title);
      if (!other) return false;
      return other === norm || other.includes(norm) || norm.includes(other);
    });
  } catch (e) {
    await log('error', 'Blog mükerrer kontrolü başarısız (gönderiliyor): ' + e.message);
    return false;
  }
}

async function findImage(item, settings, imageQuery = '') {
  if (settings.imageMode === 'none') return { url: null, origin: '' };
  const exclude = [];
  // 1) Kaynak görseli (RSS enclosure veya og:image)
  if (item.image) {
    if (settings.imageMode === 'hotlink') return { url: item.image, origin: 'kaynak' };
    if (isUsable(item.image)) exclude.push(item.image);
  } else {
    try {
      const res = await fetchT(item.link, { credentials: 'omit' });
      const html = await res.text();
      const og = (html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) || [])[1] ||
        (html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i) || [])[1];
      if (og && settings.imageMode === 'hotlink') return { url: og, origin: 'kaynak (og:image)' };
      if (og) exclude.push(og);
    } catch { /* görsel opsiyonel */ }
  }
  if (settings.imageMode === 'hotlink') return { url: item.image || null, origin: 'kaynak' };
  const query = imageQuery || item.title.slice(0, 60);
  // 2) Wikimedia Commons (açık lisans)
  if (settings.imageMode === 'auto' || settings.imageMode === 'commons') {
    try {
      const c = await commonsImage(query, exclude);
      if (c) return { url: c, origin: 'Wikimedia Commons' };
    } catch (e) { await log('error', 'Commons: ' + e.message); }
  }
  // 3) Pexels
  if (settings.pexelsKey && (settings.imageMode === 'auto' || settings.imageMode === 'stock')) {
    try {
      const p = await pexelsImage(query, settings.pexelsKey, exclude);
      if (p) return { url: p, origin: 'Pexels' };
    } catch (e) { await log('error', 'Pexels: ' + e.message); }
  }
  // 4) Pixabay
  if (settings.pixabayKey && (settings.imageMode === 'auto' || settings.imageMode === 'stock')) {
    try {
      const p = await pixabayImage(query, settings.pixabayKey, exclude);
      if (p) return { url: p, origin: 'Pixabay' };
    } catch (e) { await log('error', 'Pixabay: ' + e.message); }
  }
  return { url: null, origin: '' };
}

function isUsable(url) {
  try {
    const u = new URL(url);
    return !u.hostname.endsWith('.gstatic.com') && u.hostname !== 'news.google.com';
  } catch { return false; }
}

async function uploadToImgbb(imageUrl, settings) {
  const res = await fetchT(imageUrl, { credentials: 'omit' });
  const blob = await res.blob();
  const b64 = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
  const body = new URLSearchParams({ key: settings.imgbbKey, image: b64 });
  const up = await fetchT('https://api.imgbb.com/1/upload', { method: 'POST', body });
  const data = await up.json().catch(() => ({}));
  if (!up.ok || !data?.data?.url) throw new Error('ImgBB yüklemesi başarısız.');
  return data.data.url;
}

// ---------------- İçerik üretimi (Gemini) ----------------

function buildPrompt({ item, trends, settings, articleText }) {
  const toneMap = {
    haber: 'tarafsız, profesyonel bir haber dili; 5N1K girişi',
    analiz: 'derinlemesine, analitik bir dil; neden-sonuç vurgusu',
    blog: 'samimi ve akıcı bir blog dili',
    flash: 'kısa ve vurucu flaş haber dili; 150-250 kelime yeterli',
    liste: 'liste makalesi; gövde <h3> başlıklı 5-15 maddeden oluşsun',
    rehber: 'adım adım rehber dili; numaralı adımlar kullan',
    inceleme: 'inceleme dili; artılar/eksiler bölümü içer',
    karsilastirma: 'karşılaştırma dili; kıyas tablosu veya yan yana listeler kullan',
    sorucevap: 'soru-cevap formatı; her H2 bir soru olsun, altında net cevap'
  };
  const kw = [...(settings.fixedKeywords || []), ...(settings.trendsEnabled ? trends.slice(0, 3) : [])]
    .filter(Boolean).join(', ');
  return `Sen Türkiye'nin önde gelen bir haber portalında çalışan deneyimli bir SEO editörüsün.
Aşağıdaki kaynak haberi temel alarak, TAMAMEN ÖZGÜN yeni bir Türkçe haber makalesi üret.
Kaynaktan kelimesi kelimesine kopyalama; bilgiyi yeniden yorumla, farklı bir yapı ve anlatım kullan.

KAYNAK BAŞLIK: ${item.title}
KAYNAK KAYNAK ADI: ${item.sourceName || 'Haber kaynağı'}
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
- imageQuery: görsel araması için 2-4 kelimelik açıklayıcı İngilizce fotoğraf sorgusu (örn. "istanbul traffic night"); somut, fotoğraflanabilir konu; kişi adı kullanma
- focusKeyword: makalenin odak anahtar kelimesi (2-4 kelime)
- sensitive: haber ölüm, kaza, suç, savaş, hastalık, taciz veya çocuk zarar görme içeriyorsa true, değilse false
- summary: 1-2 cümlelik özet${settings.socialPosts ? `\n- social: obje; x (280 karakter, 1-2 hashtag), facebook (2-3 cümle, link daveti), linkedin (profesyonel 2-4 cümle) alanlarıyla paylaşım metinleri` : ''}`;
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
    imageQuery: { type: 'STRING' },
    focusKeyword: { type: 'STRING' },
    sensitive: { type: 'BOOLEAN' },
    summary: { type: 'STRING' },
    social: {
      type: 'OBJECT',
      properties: {
        x: { type: 'STRING' },
        facebook: { type: 'STRING' },
        linkedin: { type: 'STRING' }
      }
    }
  },
  required: ['title', 'content', 'labels', 'imageAlt']
};

// ---------------- Ana pipeline ----------------

async function buildFeedQueue(settings) {
  const custom = (settings.feeds || []).filter(Boolean).map(url => ({ url, source: 'Özel kaynak', category: 'gundem' }));
  const catalog = settings.useCatalogSources === false ? [] : catalogFeeds(settings.enabledCategories, settings.useGoogleNews !== false);
  return [...custom, ...catalog];
}

async function pickFeedItem(settings) {
  const feeds = await buildFeedQueue(settings);
  if (!feeds.length) throw new Error('Aktif kaynak yok. Panel > Kaynaklar sekmesinden kategori veya özel RSS ekleyin.');
  const seen = settings.seen || {};
  for (let attempt = 0; attempt < feeds.length; attempt++) {
    const feed = feeds[(settings.feedCursor + attempt) % feeds.length];
    try {
      const items = await fetchFeed(feed.url);
      const fresh = items.find(it => it.link && !seen[hashStr(it.link)] && !seen[hashStr(it.title.toLowerCase())]);
      if (fresh) {
        await saveSettings({ feedCursor: (settings.feedCursor + attempt + 1) % feeds.length });
        return { item: { ...fresh, sourceName: feed.source, category: feed.category }, feedUrl: `${feed.url} (${feed.source})` };
      }
    } catch (e) {
      await log('error', `Feed okunamadı (${feed.source}): ${e.message}`);
    }
  }
  await saveSettings({ feedCursor: (settings.feedCursor + 1) % feeds.length });
  throw new Error('Tüm kaynaklarda işlenmemiş haber bulunamadı. Bir süre sonra tekrar denenecek.');
}

async function fetchArticleText(item) {
  try {
    const res = await fetchT(item.link, { credentials: 'omit' });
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

  const { parsed: article, usage, provider } = await callAIChain(settings, {
    prompt: buildPrompt({ item, trends, settings, articleText }),
    schema: SCHEMA
  });
  await bumpStats({ tokens: (usage.totalTokenCount || usage.total_tokens || 0), generated: 1 });
  if (provider) await log('info', `AI sağlayıcı: ${provider}`);
  if (article.focusKeyword) await log('info', `🎯 Odak kelime: ${article.focusKeyword}`);
  if (article.focusKeyword) await log('info', `🎯 Odak kelime: ${article.focusKeyword}`);

  // Görsel zinciri — hassas konularda yanıltıcı görsel kullanma
  let imageUrl = null;
  if (article.sensitive) {
    await log('info', '🛡️ Hassas konu tespit edildi, görsel eklenmedi.');
  } else if (settings.imageMode !== 'none') {
    const found = await findImage(item, settings, article.imageQuery || '');
    imageUrl = found.url;
    if (imageUrl) await log('info', `Görsel kaynağı: ${found.origin}`);
    if (imageUrl && settings.imageMode === 'imgbb' && settings.imgbbKey) {
      try { imageUrl = await uploadToImgbb(imageUrl, settings); }
      catch (e) { await log('error', 'ImgBB yüklenemedi, hotlink kullanılacak: ' + e.message); }
    }
  }
  const imageHtml = imageUrl
    ? `<figure><img src="${imageUrl}" alt="${article.imageAlt || article.title}" title="${article.seoTitle || article.title}" loading="lazy" /><figcaption>${article.imageAlt || ''}</figcaption></figure>`
    : '';

  const sourceLink = settings.addSourceLink
    ? `<p style="font-size:13px;color:#666"><em>Kaynak: <a href="${item.link}" target="_blank" rel="noopener">${item.sourceName || 'Haber kaynağı'}</a></em></p>`
    : '';

  const html = buildPostHtml({ article, imageHtml }) + sourceLink;
  const labels = (article.labels || []).slice(0, 5);

  // Blogger'a gönder
  let postUrl = '';
  let status = settings.publishMode === 'publish' ? 'yayınlandı' : 'taslak olarak kaydedildi';
  if (settings.blogId && await isDuplicateOnBlog(settings.blogId, article.title)) {
    await log('error', `⛔ Blogda benzer başlık zaten var, gönderilmedi: ${excerpt(article.title, 60)}`);
    status = 'blogda mükerrer, gönderilmedi';
    postUrl = '';
  } else if (settings.blogId) {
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
    sourceName: item.sourceName || '',
    category: item.category || '',
    social: article.social || null,
    blogUrl: postUrl,
    status: settings.blogId ? (postUrl ? (settings.publishMode === 'publish' ? 'published' : 'draft') : 'duplicate') : (article.sensitive ? 'generated-noimage' : 'generated'),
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
let runningSince = 0;
const RUN_TIMEOUT_MS = 4 * 60 * 1000;
const RUN_KEY = 'hb_run';

function startKeepAlive() {
  const timer = setInterval(() => { chrome.runtime.getPlatformInfo().catch(() => {}); }, 20000);
  return () => clearInterval(timer);
}

async function readRunState() {
  const o = await chrome.storage.local.get(RUN_KEY);
  return o[RUN_KEY] || {};
}

async function writeRunState(state) {
  await chrome.storage.local.set({ [RUN_KEY]: state });
}

function isStale(since) {
  return since > 0 && Date.now() - since > RUN_TIMEOUT_MS;
}

// Service worker yeniden başladığında yarım kalan işlemi tespit et ve temizle.
chrome.runtime.onStartup.addListener(async () => {
  const s = await getSettings();
  await applyAlarm(s);
  const r = await readRunState();
  if (r.running) {
    await writeRunState({ running: false });
    await log('error', '⚠️ Tarayıcı/worker yeniden başladığı için önceki işlem yarıda kesilmişti. Sıfırlandı.');
  }
});

export async function runOnce() {
  const persisted = await readRunState();
  if ((running || persisted.running) && !isStale(running ? runningSince : (persisted.since || 0))) {
    await log('info', 'Bir işlem zaten çalışıyor, atlandı.');
    return null;
  }
  if ((running && isStale(runningSince)) || (persisted.running && isStale(persisted.since))) {
    await log('error', 'Önceki işlem askıda kalmıştı, sıfırlandı ve yeniden başlatıldı.');
  }
  running = true;
  runningSince = Date.now();
  await writeRunState({ running: true, since: runningSince });
  const stopKeepAlive = startKeepAlive();
  try {
    const settings = await getSettings();
    if (settings.autoEnabled && !withinActiveHours(settings)) {
      await log('info', `Çalışma saatleri dışında (${settings.activeFrom}:00–${settings.activeTo}:00), atlandı.`);
      return null;
    }
    if (await dailyLimitReached(settings)) {
      await log('info', `Günlük limite ulaşıldı (${settings.dailyLimit} makale), bugünlük durdu.`);
      return null;
    }
    const hasAI = settings.geminiApiKey || settings.groqKey || settings.openrouterKey;
    if (!hasAI) throw new Error('AI sağlayıcı anahtarı ayarlanmamış. Ayarlar > AI Sağlayıcılar bölümünden ekleyin.');

    const batch = Math.max(1, Math.min(5, Number(settings.articlesPerRun) || 1));
    const results = [];
    for (let i = 0; i < batch; i++) {
      if (await dailyLimitReached(await getSettings())) {
        await log('info', 'Günlük limite ulaşıldı, seri durduruldu.');
        break;
      }
      try {
        results.push(await generateOne(await getSettings()));
        await bumpStats({ today: 1 });
      } catch (e) {
        await bumpStats({ failed: 1 });
        await log('error', '❌ ' + e.message);
        if (/işlenmemiş haber bulunamadı/.test(e.message)) break;
      }
    }
    if (!results.length) throw new Error('Bu turda makale üretilemedi (loglara bakın).');
    return results.length === 1 ? results[0] : { batch: results.length, results };
  } finally {
    stopKeepAlive();
    running = false;
    await writeRunState({ running: false });
  }
}

export async function testSources() {
  const settings = await getSettings();
  const feeds = await buildFeedQueue(settings);
  const results = await Promise.all(feeds.map(async f => {
    const started = Date.now();
    try {
      const items = await fetchFeed(f.url);
      return { source: f.source, category: f.category, ok: true, count: items.length, ms: Date.now() - started };
    } catch (e) {
      return { source: f.source, category: f.category, ok: false, error: e.message, ms: Date.now() - started };
    }
  }));
  results.sort((a, b) => (a.category || '').localeCompare(b.category || '') || b.count - a.count);
  return results;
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
        case 'testSources': {
          sendResponse({ ok: true, results: await testSources() });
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
