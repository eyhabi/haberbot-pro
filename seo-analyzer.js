// Blogger editörüne Yoast/RankMath tarzı canlı SEO analiz paneli ekler.

(() => {
  if (window.__hbSeoLoaded) return;
  window.__hbSeoLoaded = true;

  const state = { keyword: '', open: false };

  const panel = document.createElement('div');
  panel.id = 'hb-seo-panel';
  panel.innerHTML = `
    <div class="hb-seo-header">
      <strong>HaberBot SEO Analizi</strong>
      <button class="hb-toggle" title="Aç/Kapat">−</button>
    </div>
    <div class="hb-seo-body">
      <input class="hb-keyword" type="text" placeholder="Odak anahtar kelime..." />
      <div class="hb-score">
        <div class="hb-ring"><span class="hb-num">—</span></div>
        <span class="hb-verdict">Anahtar kelime girin</span>
      </div>
      <ul class="hb-checks"></ul>
    </div>`;
  document.body.appendChild(panel);

  const fab = document.createElement('button');
  fab.id = 'hb-seo-fab';
  fab.textContent = 'SEO';
  fab.title = 'HaberBot Pro: canlı SEO analizi';
  document.body.appendChild(fab);

  fab.addEventListener('click', () => {
    state.open = !state.open;
    panel.style.display = state.open ? 'block' : 'none';
    if (state.open) analyze();
  });

  panel.querySelector('.hb-toggle').addEventListener('click', () => {
    state.open = false;
    panel.style.display = 'none';
  });

  panel.querySelector('.hb-keyword').addEventListener('input', e => {
    state.keyword = e.target.value.trim().toLocaleLowerCase('tr');
    analyze();
  });

  function getEditorDoc() {
    const iframe = document.querySelector('iframe.editable, iframe[title*="gövde"], iframe[title*="body"], iframe');
    try {
      if (iframe && iframe.contentDocument && iframe.contentDocument.body) return iframe.contentDocument;
    } catch { /* same-origin koruması */ }
    return document;
  }

  function analyze() {
    const doc = getEditorDoc();
    const body = doc.body;
    if (!body) return;

    const text = (body.innerText || '').trim();
    const words = text ? text.split(/\s+/).filter(Boolean) : [];
    const wordCount = words.length;
    const html = body.innerHTML || '';
    const kw = state.keyword;

    const checks = [];
    const add = (ok, label) => checks.push({ ok, label });

    const title = document.querySelector('input[aria-label*="başlık" i], input[aria-label*="Post title" i], .SimpleField--title input, input[name="title"]')?.value?.trim() || '';

    if (kw) {
      const kwCount = kw.split(/\s+/).every(w => text.toLocaleLowerCase('tr').includes(w))
        ? (text.toLocaleLowerCase('tr').match(new RegExp(escapeRe(kw), 'g')) || []).length : 0;
      const density = wordCount ? (kwCount / wordCount) * 100 : 0;
      add(kwCount > 0, `Odak anahtar kelime metinde geçiyor (${kwCount} kez, %${density.toFixed(1)})`);
      add(kwCount >= 2 && density >= 0.5 && density <= 3.5, 'Yoğunluk ideal aralıkta (%0.5–3.5)');
      add(title.toLocaleLowerCase('tr').includes(kw), 'Anahtar kelime başlıkta geçiyor');
    } else {
      checks.push({ ok: null, label: 'Odak anahtar kelime girilmedi' });
    }

    add(title.length >= 30 && title.length <= 70, `Başlık uzunluğu: ${title.length} karakter (ideal 30–70)`);
    add((html.match(/<h2[^>]*>/gi) || []).length >= 1, 'En az bir H2 başlık var');
    add((html.match(/<h3[^>]*>/gi) || []).length >= 1, 'En az bir H3 alt başlık var');
    add(wordCount >= 300, `Kelime sayısı: ${wordCount} (en az 300 önerilir)`);
    const imgs = [...doc.querySelectorAll('img')];
    const noAlt = imgs.filter(i => !i.alt || !i.alt.trim());
    add(imgs.length === 0 || noAlt.length === 0,
      imgs.length ? `Görsellerde alt etiketi ${imgs.length - noAlt.length}/${imgs.length}` : 'Görsel yok');
    const links = [...doc.querySelectorAll('a[href]')].length;
    add(links >= 1, `Bağlantı sayısı: ${links} (iç/dış bağlantı önerilir)`);
    const sentences = text.split(/[.!?]+\s/).filter(s => s.trim().length > 0);
    const avgLen = sentences.length ? wordCount / sentences.length : 0;
    add(avgLen <= 25, `Ortalama cümle uzunluğu: ${avgLen.toFixed(0)} kelime (25 altı iyi)`);
    add(/sık sorulan|sss|faq/i.test(text), 'SSS (Sık Sorulan Sorular) bölümü var');

    render(checks, title);
  }

  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function render(checks, title) {
    const list = panel.querySelector('.hb-checks');
    list.innerHTML = checks.map(c => `
      <li class="${c.ok === true ? 'pass' : c.ok === false ? 'fail' : 'warn'}">
        <span class="ico">${c.ok === true ? '✔' : c.ok === false ? '✖' : '!'}</span> ${c.label}
      </li>`).join('');

    const passed = checks.filter(c => c.ok === true).length;
    const failed = checks.filter(c => c.ok === false).length;
    const known = passed + failed;
    const score = known ? Math.round((passed / known) * 100) : null;
    panel.querySelector('.hb-num').textContent = score === null ? '—' : score;
    panel.querySelector('.hb-ring').dataset.score = score === null ? '' : String(score);
    panel.querySelector('.hb-verdict').textContent =
      score === null ? 'Analiz için içerik bekleniyor'
      : score >= 80 ? 'Harika! Yayına hazır 🟢'
      : score >= 60 ? 'İyi, birkaç iyileştirme var 🟡'
      : 'SEO zayıf, önerileri uygula 🔴';
  }

  const mo = new MutationObserver(() => {
    if (state.open) analyze();
  });
  mo.observe(document.body, { childList: true, subtree: true, characterData: true });
})();
