# Wero Studio

Wero Studio; **16:9 (YouTube)** ve **9:16 (Shorts / Reels)** formatlarında yerel medya işleme, kelime bazlı kilitli altyazı ve 6 ajanlı **AI Otomatik Kurgu Yönetmeni** sunan bir video stüdyosudur.

---

## 3 Çalışma Modu (Ne Zaman Kullanılır?)

| Mod | Ne Zaman Tercih Edilir? | API / İnternet | Sınırlar |
| --- | --- | --- | --- |
| **Hibrit (Kod + AI)** *(Önerilen)* | Günlük üretimde hız, kota tasarrufu ve kalite dengesi istendiğinde. | Yalnızca belirsiz ve yaratıcılık gerektiren noktalarda çağrılır. | Temel iskeleti yerel motor kurar; AI yalnızca kanca, başlık, iyileştirme ve denetime katkı verir. |
| **Tam AI** | Tüm aktif analiz, etiketleme, tasarım, metin ve kalite kontrol aşamalarında maksimum yaratıcılık istendiğinde. | API Havuzu aktif olmalıdır. | Sağlayıcı kotası/hız sınırına (RPM/TPD) tabidir; hata durumunda otomatik yedek/yerel koruma devreye girer. |
| **Sadece Yerel** | İnternetsiz ortamda, API anahtarı olmadan veya sıfır kota harcayarak kurgu yaparken. | **0 API / 0 ağ çağrısı**. | Yaratıcı metin zenginleştirmesi cihaz içi kurallarla sınırlıdır; görsel/ses analizi tamamen yerel sinyallerle yapılır. |

---

## API Havuzu ve Güvenlik İlkeleri

- **Sıfır Gömülü Anahtar:** Kaynak kodda veya APK içinde hiçbir API anahtarı bulunmaz.
- **Yalnızca Cihaz İçi Saklama:** Groq ve Gemini anahtarları yalnızca kullanıcının cihazındaki yerel depolamada (`localStorage`) tutulur; harici bir Wero sunucusuna gönderilmez veya çıktı planlarına yazılmaz.
- **Otomatik Havuz & Kota Koruması:** Havuzdaki anahtarlar hız/günlük sınır durumuna göre yönetilir; geçersiz veya limiti dolmuş anahtarlar oturum boyunca güvenle atlanır.
- **Ham Medya Bütünlüğü:** Yüklenen fotoğraf, video ve ses dosyalarına **asla** filtre, renk değişimi veya bozma uygulanmaz.
- **Merkezi Kural Öncelik Sırası (1 → 6):**
  1. Kullanıcı prompt kuralları (yasaklı/zorunlu kelimeler, format, süre, görselsiz mod) ve manuel seçimler
  2. Ham medya bütünlüğü ve çökme koruması (sıfır boş yuva, sıfır filtre)
  3. Altyazı kilidi (`relStartSec` / `relEndSec`) ve çakışmasız konuşma sürekliliği
  4. Sahne süresi sınırları (`2–30 sn`), 9:16 güvenli alanlar, kontrast ve tutarlı geçiş ailesi
  5. AI yaratıcı plan ve metin önerileri
  6. Yerel motor varsayılanları

---

## Yerel Analiz Önbelleği

- Video/görsel yerel analiz sonuçları, ses transkriptleri, beat haritaları ve odak noktaları **parmak izi (fingerprint)** tabanlı olarak cihaz içi önbellekte tutulur (`wero_studio_analysis_cache_v1`).
- Önbellek boyutu Android WebView güvenliği için sınırlıdır (`~1.8 MB`, en fazla `60` kayıt) ve aynı medya tekrar eklendiğinde hem süreyi hem API kotasını düşürür.
- AI Kurgu penceresinden önbellek istatistikleri görüntülenebilir veya tek tıkla temizlenebilir.

---

## Geliştirici & Doğrulama Komutları

Tüm testler **mock API** ve bellek içi depolama kullanır; gerçek API anahtarı veya internet bağlantısı gerektirmez.

```bash
# Tip kontrolü (TypeScript)
npm run typecheck    # (mevcut `npm run lint` ile aynıdır)

# ESLint (kritik hata, React Hook ve senkron/validasyon kuralları)
npm run lint:eslint

# Birim ve 3 mod mock-API testleri
npm test

# 3 senaryolu çıktı kalitesi ölçüm seti (0–100 sayısal puan)
npm run benchmark

# Tüm kalite kontrollerini tek seferde çalıştır
npm run check

# Üretim derlemesi
npm run build
```

### Test ve Ölçüm Dosyaları

- `tests/promptRulebook.test.ts` — Türkçe prompt çözümleme (format, süre aralığı, yasaklı/zorunlu kelimeler, koruma kuralları)
- `tests/semanticAndPriority.test.ts` — 4 sinyalli konu–medya eşleştirmesi, uyumsuz medya reddi ve merkezi kural öncelikleri
- `tests/subtitleSyncLock.test.ts` — Kelime bazlı altyazı kilidi, tekrarlı taşıma ve klip bölme sonrası sıfır kayma
- `tests/validationAndCleanup.test.ts` — Yer tutucu/ham kamera adı temizliği, 21–40 şablon doğrulaması, %100 medya yerleşimi ve geçiş ailesi tutarlılığı
- `tests/threeModesMock.test.ts` — Hibrit, Tam AI ve Sadece Yerel modlarının mock API ile temel akış doğrulaması
- `tests/qualityBenchmark.ts` — Yatay YouTube devlog, dikey komik Shorts ve çevrimdışı belgesel senaryolarında sayısal kalite ölçüm seti

---

## Yeni Sürüm Notları (v1.0.31)

- ESLint v9 yapılandırması (`eslint.config.mjs`) eklendi.
- Mock API ile çalışan birim/entegrasyon test paketi (`tests/*.test.ts`) ve 3 senaryolu çıktı kalitesi ölçüm seti (`tests/qualityBenchmark.ts`) eklendi.
- `README.md` kullanıcı ve geliştirici rehberi eklendi.
- `promptRulebook.ts` içinde cümle sonu noktasının `@kanal` adına yapışmasını önleyen güvenli düzeltme yapıldı.
