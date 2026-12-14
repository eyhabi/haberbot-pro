import { excerpt } from './utils.js';

const $ = sel => document.querySelector(sel);

function send(type, extra = {}) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type, ...extra }, res => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      res?.ok ? resolve(res) : reject(new Error(res?.error || 'Bilinmeyen hata'));
    });
  });
}

async function init() {
  try {
    const { state } = await send('getState');
    const today = new Date().toDateString();
    $('#stGenerated').textContent = state.stats?.generated || 0;
    $('#stPublished').textContent = state.stats?.published || 0;
    $('#stToday').textContent = state.stats?.todayDate === today ? (state.stats?.today || 0) : 0;
    const auto = $('#autoStatus');
    const btnAuto = $('#btnAuto');
    if (state.autoEnabled) {
      auto.textContent = `Otomatik çalışma AÇIK — her ${state.intervalMinutes} dakikada bir`;
      auto.classList.add('on');
      btnAuto.textContent = '⏸️ Otomatik Çalışmayı Durdur';
    } else {
      auto.textContent = 'Otomatik çalışma kapalı';
      btnAuto.textContent = '▶️ Otomatik Çalışmayı Aç';
    }
  } catch (e) {
    $('#msg').textContent = e.message;
    $('#msg').classList.add('err');
  }
}

$('#btnRun').addEventListener('click', async () => {
  const btn = $('#btnRun');
  btn.disabled = true;
  btn.textContent = 'Üretiliyor… (10-40 sn)';
  $('#msg').textContent = '';
  try {
    const { result } = await send('runOnce');
    $('#msg').textContent = '✅ ' + excerpt(result?.title || 'Haber üretildi', 80);
  } catch (e) {
    $('#msg').textContent = '❌ ' + e.message;
    $('#msg').classList.add('err');
  } finally {
    btn.disabled = false;
    btn.textContent = '⚡ Şimdi Üret & Yayınla';
  }
});

$('#btnPanel').addEventListener('click', () => chrome.runtime.openOptionsPage());

$('#btnAuto').addEventListener('click', async () => {
  const btn = $('#btnAuto');
  btn.disabled = true;
  try {
    const { state } = await send('getState');
    await send('saveSettings', { patch: { autoEnabled: !state.autoEnabled } });
    await init();
  } catch (e) {
    $('#msg').textContent = '❌ ' + e.message;
    $('#msg').classList.add('err');
  } finally {
    btn.disabled = false;
  }
});

init();
