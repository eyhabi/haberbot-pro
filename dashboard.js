import { getSettings, saveSettings, fetchTrends, excerpt, NEWS_CATEGORIES } from './utils.js';

const $ = sel => document.querySelector(sel);
const $$ = sel => document.querySelectorAll(sel);

function send(type, extra = {}) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type, ...extra }, res => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      res?.ok ? resolve(res) : reject(new Error(res?.error || 'Bilinmeyen hata'));
    });
  });
}

function toast(msg, ms = 2600) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), ms);
}

function timeAgo(ts) {
  const d = Date.now() - ts;
  const m = Math.floor(d / 60000);
  if (m < 1) return 'şimdi';
  if (m < 60) return m + ' dk önce';
  const h = Math.floor(m / 60);
  if (h < 24) return h + ' sa önce';
  return new Date(ts).toLocaleDateString('tr-TR');
}

function esc(s) {
  const div = document.createElement('div');
  div.textContent = s ?? '';
  return div.innerHTML;
}

// --- Sekmeler ---
$$('.tab').forEach(btn => btn.addEventListener('click', () => {
  $$('.tab').forEach(b => b.classList.remove('active'));
  $$('.panel').forEach(p => p.classList.remove('active'));
  btn.classList.add('active');
  $('#tab-' + btn.dataset.tab).classList.add('active');
}));

// --- Durumu doldur ---
async function refreshState() {
  const { state } = await send('getState');
  $('#geminiApiKey').value = state.geminiApiKey || '';
  $('#geminiModel').value = state.geminiModel || 'gemini-2.0-flash';
  $('#clientId').value = state.clientId || '';
  $('#clientSecret').value = state.clientSecret || '';
  $('#publishMode').value = state.publishMode || 'draft';
  $('#intervalMinutes').value = state.intervalMinutes || 60;
  $('#autoEnabled').checked = !!state.autoEnabled;
  $('#wordCount').value = state.wordCount || 500;
  $('#tone').value = state.tone || 'haber';
  $('#imageMode').value = state.imageMode || 'hotlink';
  $('#imgbbKey').value = state.imgbbKey || '';
  $('#pexelsKey').value = state.pexelsKey || '';
  $('#pixabayKey').value = state.pixabayKey || '';
  $('#aiProvider').value = state.aiProvider || 'auto';
  $('#groqKey').value = state.groqKey || '';
  $('#groqModel').value = state.groqModel || 'llama-3.3-70b-versatile';
  $('#openrouterKey').value = state.openrouterKey || '';
  $('#openrouterModel').value = state.openrouterModel || 'openrouter/free';
  $('#useGoogleNews').checked = state.useGoogleNews !== false;
  $('#articlesPerRun').value = state.articlesPerRun || 1;
  $('#dailyLimit').value = state.dailyLimit || 0;
  $('#activeFrom').value = state.activeFrom ?? 0;
  $('#activeTo').value = state.activeTo ?? 24;
  $('#addSourceLink').checked = state.addSourceLink !== false;
  $('#socialPosts').checked = state.socialPosts !== false;
  $('#trendsEnabled').checked = !!state.trendsEnabled;
  $('#trendsGeo').value = state.trendsGeo || 'TR';
  $('#fixedKeywords').value = (state.fixedKeywords || []).join(', ');
  $('#authorNote').value = state.authorNote || '';
  $('#redirectUri').textContent = `https://${chrome.runtime.id}.chromiumapp.org/`;
  $('#blogId').dataset.current = state.blogId || '';
  if (state.blogId) {
    const opt = document.createElement('option');
    opt.value = state.blogId;
    opt.textContent = state.blogUrl || state.blogId;
    opt.selected = true;
    $('#blogId').innerHTML = '';
    $('#blogId').append(opt);
    $('#blogStatus').textContent = '✔ Blog bağlı';
  }
  $('#autoStatus').textContent = 'Otomatik: ' + (state.autoEnabled ? 'açık' : 'kapalı');
  $('#autoStatus').classList.toggle('on', !!state.autoEnabled);

  const st = state.stats || {};
  const todayStr = new Date().toDateString();
  $('#statGenerated').textContent = st.generated || 0;
  $('#statPublished').textContent = st.published || 0;
  $('#statToday').textContent = st.todayDate === todayStr ? (st.today || 0) : 0;
  $('#statFailed').textContent = st.failed || 0;
  $('#statSeen').textContent = Object.keys(state.seen || {}).length;

  renderLogs(state.logs || []);
  renderFeeds(state.feeds || []);
  renderHistory(state.history || []);
  renderCategories(state.enabledCategories || []);
}

function renderCategories(enabled) {
  $('#categoryGrid').innerHTML = Object.entries(NEWS_CATEGORIES).map(([key, cat]) => `
    <label class="cat-chip">
      <input type="checkbox" value="${key}" ${enabled.includes(key) ? 'checked' : ''} />
      <span>${cat.label}</span>
      <small>${cat.feeds.length} kaynak</small>
    </label>`).join('');
}

function collectCategories() {
  return [...$$('#categoryGrid input:checked')].map(i => i.value);
}

function renderLogs(logs) {
  const html = logs.map(l => `
    <li class="${l.level}"><span class="t">${new Date(l.t).toLocaleString('tr-TR')}</span><span>${esc(l.message)}</span></li>`).join('');
  $('#logList').innerHTML = html || '<li><span>Henüz log yok.</span></li>';
  $('#recentLogs').innerHTML = html.slice(0, 8) || '<li><span>Henüz log yok.</span></li>';
}

function renderFeeds(feeds) {
  $('#feedList').innerHTML = feeds.map((f, i) => `
    <li><span>${esc(f)}</span><button class="btn danger small" data-feed="${i}">Kaldır</button></li>`).join('')
    || '<li><span>Kaynak yok. Yukarıdan RSS ekleyin.</span></li>';
  $$('#feedList [data-feed]').forEach(btn => btn.addEventListener('click', async () => {
    const { state } = await send('getState');
    const feeds2 = [...state.feeds];
    feeds2.splice(+btn.dataset.feed, 1);
    await send('saveSettings', { patch: { feeds: feeds2 } });
    renderFeeds(feeds2);
    toast('Kaynak kaldırıldı.');
  }));
}

function renderHistory(history) {
  const html = history.slice(0, 30).map(h => `
    <div class="hitem">
      <h4>${esc(h.title)}</h4>
      <div class="meta">
        <span>${timeAgo(h.t)}</span>
        <span>Durum: ${h.status === 'published' ? '✅ yayınlandı' : h.status === 'draft' ? '📝 taslak' : h.status === 'duplicate' ? '⛔ blogda mükerrer' : h.status === 'generated-noimage' ? '📄 üretildi (hassas konu, görselsiz)' : 'üretildi'}</span>
        ${h.blogUrl ? `<a href="${esc(h.blogUrl)}" target="_blank">Blogda gör →</a>` : ''}
        ${h.source ? `<a href="${esc(h.source)}" target="_blank">kaynak</a>` : ''}
      </div>
      ${h.summary ? `<p class="hint">${esc(excerpt(h.summary, 160))}</p>` : ''}
      ${h.labels?.length ? `<div class="labels">${h.labels.map(l => `<span>${esc(l)}</span>`).join('')}</div>` : ''}
    </div>`).join('');
  $('#historyList').innerHTML = html || '<p class="hint">Henüz haber üretilmedi.</p>';
  $('#recentHistory').innerHTML = html.slice(0, 3) || '<p class="hint">Henüz haber üretilmedi.</p>';
}

// --- Kaynak ekleme ---
$('#btnAddFeed').addEventListener('click', async () => {
  const url = $('#newFeed').value.trim();
  if (!/^https?:\/\//.test(url)) return toast('Geçerli bir RSS adresi girin.');
  const { state } = await send('getState');
  if ((state.feeds || []).includes(url)) return toast('Bu kaynak zaten var.');
  await send('saveSettings', { patch: { feeds: [...(state.feeds || []), url] } });
  $('#newFeed').value = '';
  renderFeeds([...(state.feeds || []), url]);
  toast('Kaynak eklendi.');
});

// --- Kaynakları test et ---
$('#btnTestSources').addEventListener('click', async () => {
  const btn = $('#btnTestSources');
  btn.disabled = true;
  btn.textContent = 'Test ediliyor…';
  try {
    await send('saveSettings', { patch: { enabledCategories: collectCategories(), useGoogleNews: $('#useGoogleNews').checked } });
    const { results } = await send('testSources');
    const okCount = results.filter(r => r.ok).length;
    $('#trendsPreview').innerHTML = results.map(r => `
      <li class="${r.ok ? 'src-ok' : 'src-fail'}">
        <span>${r.ok ? '✅' : '❌'} <b>${esc(r.source)}</b> <small>(${esc(catLabel(r.category))})</small></span>
        <span>${r.ok ? r.count + ' haber · ' + r.ms + ' ms' : esc(r.error || 'hata')}</span>
      </li>`).join('');
    toast(`Kaynak testi: ${okCount}/${results.length} çalışıyor.`);
  } catch (e) {
    toast('❌ ' + e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '🔬 Kaynakları Test Et';
  }
});

function catLabel(key) { return NEWS_CATEGORIES[key]?.label || key || '—'; }

// --- Trends test ---
$('#btnTestTrends').addEventListener('click', async () => {
  const btn = $('#btnTestTrends');
  btn.disabled = true;
  try {
    const trends = await fetchTrends($('#trendsGeo').value.trim() || 'TR');
    $('#trendsPreview').innerHTML = trends.map(t => `<li><span>📈 ${esc(t)}</span></li>`).join('') || '<li><span>Trend bulunamadı.</span></li>';
  } catch (e) {
    $('#trendsPreview').innerHTML = `<li><span>Hata: ${esc(e.message)}</span></li>`;
  } finally { btn.disabled = false; }
});

// --- Kaydet ---
$('#btnSave').addEventListener('click', async () => {
  const patch = {
    geminiApiKey: $('#geminiApiKey').value.trim(),
    geminiModel: $('#geminiModel').value,
    clientId: $('#clientId').value.trim(),
    clientSecret: $('#clientSecret').value.trim(),
    publishMode: $('#publishMode').value,
    intervalMinutes: Math.max(5, +$('#intervalMinutes').value || 60),
    autoEnabled: $('#autoEnabled').checked,
    wordCount: Math.min(2000, Math.max(200, +$('#wordCount').value || 500)),
    tone: $('#tone').value,
    imageMode: $('#imageMode').value,
    imgbbKey: $('#imgbbKey').value.trim(),
    pexelsKey: $('#pexelsKey').value.trim(),
    pixabayKey: $('#pixabayKey').value.trim(),
    aiProvider: $('#aiProvider').value,
    groqKey: $('#groqKey').value.trim(),
    groqModel: $('#groqModel').value.trim() || 'llama-3.3-70b-versatile',
    openrouterKey: $('#openrouterKey').value.trim(),
    openrouterModel: $('#openrouterModel').value.trim() || 'openrouter/free',
    useGoogleNews: $('#useGoogleNews').checked,
    enabledCategories: collectCategories(),
    articlesPerRun: Math.min(5, Math.max(1, +$('#articlesPerRun').value || 1)),
    dailyLimit: Math.max(0, +$('#dailyLimit').value || 0),
    activeFrom: Math.min(23, Math.max(0, +$('#activeFrom').value || 0)),
    activeTo: Math.min(24, Math.max(1, +$('#activeTo').value || 24)),
    addSourceLink: $('#addSourceLink').checked,
    socialPosts: $('#socialPosts').checked,
    trendsEnabled: $('#trendsEnabled').checked,
    trendsGeo: $('#trendsGeo').value.trim().toUpperCase() || 'TR',
    fixedKeywords: $('#fixedKeywords').value.split(',').map(s => s.trim()).filter(Boolean),
    authorNote: $('#authorNote').value.trim()
  };
  const blogId = $('#blogId').value;
  if (blogId) { patch.blogId = blogId; patch.blogUrl = $('#blogId').selectedOptions[0]?.textContent || ''; }
  await send('saveSettings', { patch });
  $('#saveMsg').textContent = '✔ Kaydedildi';
  setTimeout(() => { $('#saveMsg').textContent = ''; }, 2000);
  toast('Ayarlar kaydedildi.');
  refreshState();
});

// --- OAuth ---
$('#btnOAuth').addEventListener('click', async () => {
  await send('saveSettings', { patch: { clientId: $('#clientId').value.trim(), clientSecret: $('#clientSecret').value.trim() } });
  const btn = $('#btnOAuth');
  btn.disabled = true;
  try {
    await send('startOAuth');
    $('#blogStatus').textContent = '✔ Google hesabı bağlandı';
    toast('Google hesabı bağlandı! Şimdi blogları getirebilirsiniz.');
  } catch (e) {
    $('#blogStatus').textContent = '✖ ' + e.message;
  } finally { btn.disabled = false; }
});

$('#btnListBlogs').addEventListener('click', async () => {
  const btn = $('#btnListBlogs');
  btn.disabled = true;
  try {
    const { blogs } = await send('listBlogs');
    $('#blogId').innerHTML = blogs.map(b => `<option value="${esc(b.id)}">${esc(b.name)} — ${esc(b.url)}</option>`).join('');
    $('#blogStatus').textContent = `✔ ${blogs.length} blog bulundu`;
    toast('Bloglar yüklendi. Seçip kaydedin.');
  } catch (e) {
    $('#blogStatus').textContent = '✖ ' + e.message;
  } finally { btn.disabled = false; }
});

// --- Şimdi çalıştır ---
$('#btnRunNow').addEventListener('click', async () => {
  const btn = $('#btnRunNow');
  btn.disabled = true;
  btn.textContent = 'Üretiliyor…';
  try {
    const { result } = await send('runOnce');
    toast('✅ Hazır: ' + excerpt(result?.title || 'haber', 60), 4000);
  } catch (e) {
    toast('❌ ' + e.message, 5000);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Şimdi Üret & Yayınla';
    refreshState();
  }
});

// --- Geçmişi temizle ---
$('#btnClearHistory').addEventListener('click', async () => {
  if (!confirm('Üretilen haber geçmişi silinsin mi?')) return;
  await send('clearHistory');
  renderHistory([]);
  toast('Geçmiş temizlendi.');
});

refreshState();
