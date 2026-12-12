# 🤖 HaberBot Pro — AI Haber & SEO Botu (Chrome Eklentisi)

Gemini yapay zekalı, tam otomatik haber portalı eklentisi. RSS kaynaklarından haber çeker,
**Gemini ile %100 özgünleştirir**, otomatik görsel + görsel SEO uygular, **Google Trends**
anahtar kelimelerini kullanır ve **Blogger'a otomatik yayınlar/taslak kaydeder**.
Ek olarak Blogger editörünün içine gömülen **Yoast/RankMath tarzı canlı SEO analizörü** içerir.

## ✨ Özellikler

- 📡 **Canlı haber akışı** — sınırsız RSS kaynağı ekleyin; sırayla taranır, işlenmemiş en yeni haber alınır
- 🧠 **Gemini AI ile özgünleştirme** — kaynak metin yeniden yorumlanır, kopya içerik engellenir
- 📝 **5N1K + H2/H3 + SSS yapısı** — profesyonel haber makalesi formatı
- 🎯 **SEO paketi** — SEO başlık, meta açıklama, slug, 3-5 etiket, özet
- 🖼️ **Otomatik görsel** — kaynak/og:image'dan bulunur, SEO'lu `alt` + `title` etiketi eklenir; istenirse ImgBB'ye otomatik yüklenir
- 📈 **Google Trends entegrasyonu** — güncel trend kelimeler içeriğe dahil edilir
- ⏰ **Tam otomatik zamanlama** — 5 dakikadan başlayan aralıklarla 7/24 çalışır
- 📊 **Yoast tarzı canlı SEO analizörü** — blogger.com editöründe sağ altta "SEO" düğmesi; anahtar kelime yoğunluğu, başlık yapısı, okunabilirlik, alt etiketleri, SSS kontrolü ve 0-100 puan
- 🗂️ **Yönetim paneli** — kaynak yönetimi, istatistikler, üretim geçmişi, loglar
- 🔁 **Mükerrer koruması** — aynı haber asla iki kez işlenmez
- 🛡️ **Taslak modu** — varsayılan olarak taslak kaydeder, siz onaylar sonra yayına girer

## 📦 Kurulum (3 dakika)

1. **Eklentiyi yükleyin**
   - Chrome'da `chrome://extensions` açın → sağ üstten **Geliştirici modu**'nu açın
   - **Paketlenmemiş öğe yükle** → bu klasörü (`newsbot-pro`) seçin

2. **Gemini API anahtarı alın** (ücretsiz)
   - [Google AI Studio](https://aistudio.google.com/apikey) → "Create API key" → kopyalayın
   - Eklenti paneli → **Ayarlar → 1. Gemini** alanına yapıştırın

3. **Blogger'ı bağlayın**
   - [Google Cloud Console → Credentials](https://console.cloud.google.com/apis/credentials) → **Create Credentials → OAuth client ID → Web application**
   - **Authorized redirect URIs** alanına panelde gösterilen URI'yi ekleyin:
     `https://<eklenti-kimliğiniz>.chromiumapp.org/` (kimlik panelde `Ayarlar → 2. Blogger` altında yazar)
   - Client ID + Secret'ı panele yapıştırın → **Hesabı Bağla** → **Blogları Getir** → blogunuzu seçin → **Ayarları Kaydet**

4. **Kullanın**
   - Popup'tan **"Şimdi Üret & Yayınla"** ile anında test edin
   - **Ayarlar → 5. Otomasyon**'dan açıp sıklık belirleyin; Chrome açık kaldığı sürece bot 7/24 çalışır

## 🔄 Nasıl Çalışır?

```
RSS kaynakları ──► yeni haber seç (mükerrer kontrolü)
      │
      ├─► haber sayfasından tam metin + og:image çek
      ├─► Google Trends'ten güncel kelimeler al
      │
      ▼
Gemini AI ──► özgün makale (5N1K, H2/H3, SSS)
           ──► SEO başlık + meta açıklama + slug + etiketler
           ──► görsel alt/title etiketi
      │
      ▼
Blogger API ──► taslak veya otomatik yayın
      │
      ▼
Panelde geçmiş + log + istatistik
```

## 🔒 Notlar

- **Telif:** Bot kaynağı bilgi olarak kullanır ve metni yeniden üretir; yine de yayınlamadan önce taslakları gözden geçirmeniz önerilir (varsayılan mod taslaktır).
- **Maliyet:** Gemini API'nin ücretsiz kotası günlük onlarca makaleye yeterlidir; `gemini-2.0-flash` kullanın.
- Görselleri hotlink yerine kendi sunucunuza yüklemek isterseniz [imgbb.com](https://api.imgbb.com) ücretsiz API anahtarı ekleyin.

## 🆚 Görseldeki ürüne göre farklar

| Özellik | Referans ürün | HaberBot Pro |
|---|---|---|
| Gemini özgünleştirme | ✅ | ✅ |
| Otomatik görsel + alt tag | ✅ | ✅ + ImgBB rehost seçeneği |
| Google Trends | ✅ | ✅ |
| Yoast tarzı SEO analizörü | ✅ | ✅ + 0-100 puan + canlı izleme |
| 5N1K / H2-H3 / SSS | ✅ | ✅ |
| Otomatik zamanlama | ✅ | ✅ + taslak onay modu |
| Kaynak yönetimi / log / geçmiş / istatistik | ⚠️ sınırlı | ✅ tam panel |
| Ücret | ❌ satılık | ✅ tamamen ücretsiz, kendi anahtarlarınızla |
