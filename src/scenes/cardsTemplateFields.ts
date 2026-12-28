import { CardsScene } from '../types';

export type CardsFieldKey = string;

export interface CardsTemplateFieldDef {
  key: CardsFieldKey;
  label: string;
  placeholder: string;
  defaultValue: string;
  multiline?: boolean;
  mono?: boolean;
  halfWidth?: boolean;
}

/**
 * Multi-field schemas exclusively for Kartlar / Vurgu templates 21–30.
 * Templates 1–20 continue using their original title/subtitle/cards[] fields unchanged.
 */
export const CARDS_MULTI_FIELD_SCHEMAS: Record<number, CardsTemplateFieldDef[]> = {
  // 21. Detaylı Oyun Künyesi Kartı
  21: [
    {
      key: 'categoryTag',
      label: 'Üst Kategori Etiketi',
      placeholder: 'Ör. OYUN KÜNYESİ',
      defaultValue: 'OYUN KÜNYESİ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'genreBadge',
      label: 'Tür Rozeti',
      placeholder: 'Ör. AKSİYON • RPG',
      defaultValue: 'AKSİYON • RPG',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'title',
      label: 'Oyun / Konu Adı',
      placeholder: 'Ör. Cyber Horizon',
      defaultValue: 'Cyber Horizon',
    },
    {
      key: 'devYear',
      label: 'Geliştirici / Yıl',
      placeholder: 'Ör. Nova Games • 2026',
      defaultValue: 'Nova Games • 2026',
      halfWidth: true,
    },
    {
      key: 'sizePrice',
      label: 'Boyut / Fiyat Etiketi',
      placeholder: 'Ör. 4.2 GB • ÜCRETSİZ',
      defaultValue: '4.2 GB • ÜCRETSİZ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'scoreValue',
      label: 'Vurgu Puanı',
      placeholder: 'Ör. 8.8 / 10',
      defaultValue: '8.8 / 10',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'scoreLabel',
      label: 'Puan Alt Etiketi',
      placeholder: 'Ör. EDİTÖR PUANI',
      defaultValue: 'EDİTÖR PUANI',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'subtitle',
      label: 'Kısa Özet Notu',
      placeholder: 'Oyun veya konu hakkında kısa değerlendirme',
      defaultValue: 'Akıcı savaş sistemi, temiz arayüz ve yüksek kare hızıyla öne çıkıyor.',
      multiline: true,
    },
  ],

  // 22. İki Seçenekli Karar Kartı (A mı B mi?)
  22: [
    {
      key: 'title',
      label: 'Üst Soru Başlığı',
      placeholder: 'Ör. Hangisini Seçmelisin?',
      defaultValue: 'Hangisini Seçmelisin?',
    },
    {
      key: 'midBadge',
      label: 'Orta Karşılaştırma Rozeti',
      placeholder: 'Ör. YA DA',
      defaultValue: 'YA DA',
      mono: true,
    },
    {
      key: 'leftTag',
      label: 'Sol Kart Etiketi',
      placeholder: 'Ör. SEÇENEK A',
      defaultValue: 'SEÇENEK A',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'rightTag',
      label: 'Sağ Kart Etiketi',
      placeholder: 'Ör. SEÇENEK B',
      defaultValue: 'SEÇENEK B',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'leftTitle',
      label: 'Sol Kart Başlığı',
      placeholder: 'Ör. Yüksek FPS Modu',
      defaultValue: 'Yüksek FPS Modu',
      halfWidth: true,
    },
    {
      key: 'rightTitle',
      label: 'Sağ Kart Başlığı',
      placeholder: 'Ör. Ultra Grafik Modu',
      defaultValue: 'Ultra Grafik Modu',
      halfWidth: true,
    },
    {
      key: 'leftLine1',
      label: 'Sol Özellik 1',
      placeholder: 'Ör. Sabit 120 FPS akış',
      defaultValue: 'Sabit 120 FPS akış',
      halfWidth: true,
    },
    {
      key: 'rightLine1',
      label: 'Sağ Özellik 1',
      placeholder: 'Ör. Keskin gölge ve doku',
      defaultValue: 'Keskin gölge ve doku',
      halfWidth: true,
    },
    {
      key: 'leftLine2',
      label: 'Sol Özellik 2',
      placeholder: 'Ör. Düşük gecikme süresi',
      defaultValue: 'Düşük gecikme süresi',
      halfWidth: true,
    },
    {
      key: 'rightLine2',
      label: 'Sağ Özellik 2',
      placeholder: 'Ör. Sinematik atmosfer',
      defaultValue: 'Sinematik atmosfer',
      halfWidth: true,
    },
    {
      key: 'subtitle',
      label: 'Alt Kısa Not',
      placeholder: 'Ör. Rekabetçi oyunlarda A, hikâyede B önerilir.',
      defaultValue: 'Rekabetçi maçlarda A, hikâye modunda B seçeneği daha keyifli.',
    },
  ],

  // 23. 3'lü Aşama / Yol Haritası Kartları
  23: [
    {
      key: 'title',
      label: 'Ana Başlık',
      placeholder: 'Ör. Başarıya Giden 3 Adım',
      defaultValue: 'Başarıya Giden 3 Adım',
    },
    {
      key: 's1Tag',
      label: '1. Adım Etiketi',
      placeholder: 'Ör. ADIM 01',
      defaultValue: 'ADIM 01',
      mono: true,
      halfWidth: true,
    },
    {
      key: 's1Title',
      label: '1. Kart Başlığı',
      placeholder: 'Ör. Temel Ayar',
      defaultValue: 'Temel Ayar',
      halfWidth: true,
    },
    {
      key: 's1Desc',
      label: '1. Kart Açıklaması',
      placeholder: 'Kısa açıklama',
      defaultValue: 'Doğru çözünürlük ve ses seviyesini sabitle.',
    },
    {
      key: 's2Tag',
      label: '2. Adım Etiketi',
      placeholder: 'Ör. ADIM 02',
      defaultValue: 'ADIM 02',
      mono: true,
      halfWidth: true,
    },
    {
      key: 's2Title',
      label: '2. Kart Başlığı',
      placeholder: 'Ör. Hızlı Kurgu',
      defaultValue: 'Hızlı Kurgu',
      halfWidth: true,
    },
    {
      key: 's2Desc',
      label: '2. Kart Açıklaması',
      placeholder: 'Kısa açıklama',
      defaultValue: 'İlk 3 saniyeye dikkat çeken kanca sahnesi ekle.',
    },
    {
      key: 's3Tag',
      label: '3. Adım Etiketi',
      placeholder: 'Ör. ADIM 03',
      defaultValue: 'ADIM 03',
      mono: true,
      halfWidth: true,
    },
    {
      key: 's3Title',
      label: '3. Kart Başlığı',
      placeholder: 'Ör. Temiz Çıkış',
      defaultValue: 'Temiz Çıkış',
      halfWidth: true,
    },
    {
      key: 's3Desc',
      label: '3. Kart Açıklaması',
      placeholder: 'Kısa açıklama',
      defaultValue: '60 FPS kaydı alıp doğrudan yayına gönder.',
    },
    {
      key: 'subtitle',
      label: 'Alt Sonuç Satırı',
      placeholder: 'Ör. Bu 3 adımla video temposu 2 kat artar.',
      defaultValue: 'Sonuç: Daha yüksek izlenme süresi ve net anlatım.',
    },
  ],

  // 24. Sık Yapılan Hata -> Doğru Yöntem
  24: [
    {
      key: 'title',
      label: 'Üst Başlık',
      placeholder: 'Ör. En Sık Yapılan Kurgu Hatası',
      defaultValue: 'En Sık Yapılan Kurgu Hatası',
    },
    {
      key: 'wrongTag',
      label: 'Hata Kartı Etiketi',
      placeholder: 'Ör. YANLIŞ',
      defaultValue: 'YANLIŞ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'rightTag',
      label: 'Çözüm Kartı Etiketi',
      placeholder: 'Ör. DOĞRU',
      defaultValue: 'DOĞRU',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'wrongTitle',
      label: 'Hata Başlığı',
      placeholder: 'Ör. Uzun ve yavaş girişler',
      defaultValue: 'Uzun ve yavaş girişler',
      halfWidth: true,
    },
    {
      key: 'rightTitle',
      label: 'Çözüm Başlığı',
      placeholder: 'Ör. İlk saniyede ana fikir',
      defaultValue: 'İlk saniyede ana fikir',
      halfWidth: true,
    },
    {
      key: 'wrongDesc',
      label: 'Hata Kısa Sebebi',
      placeholder: 'Neden zarar verir?',
      defaultValue: 'İzleyicinin yarısı ilk 4 saniyede videoyu kapatır.',
      multiline: true,
      halfWidth: true,
    },
    {
      key: 'rightDesc',
      label: 'Çözüm Kazanç Notu',
      placeholder: 'Ne kazandırır?',
      defaultValue: 'Net kanca cümlesi izleyiciyi sonuna kadar tutar.',
      multiline: true,
      halfWidth: true,
    },
  ],

  // 25. Büyük Ödül / Kazanan Vitrin Kartı
  25: [
    {
      key: 'winnerBadge',
      label: 'Üst Kazanan Rozeti',
      placeholder: 'Ör. ★ KAZANAN',
      defaultValue: '★ KAZANAN',
      mono: true,
    },
    {
      key: 'title',
      label: 'Ana İsim / Başlık',
      placeholder: 'Ör. Yılın En İyi Seçimi',
      defaultValue: 'Apex Pro Setup',
    },
    {
      key: 'perk1',
      label: 'Başarı / Özellik Etiketi 1',
      placeholder: 'Ör. EN HIZLI',
      defaultValue: 'EN HIZLI',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'perk2',
      label: 'Başarı / Özellik Etiketi 2',
      placeholder: 'Ör. EN NET',
      defaultValue: 'EN NET',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'perk3',
      label: 'Başarı / Özellik Etiketi 3',
      placeholder: 'Ör. FİYAT / PERF.',
      defaultValue: 'FİYAT / PERF.',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'metricValue',
      label: 'Vurgu Değeri',
      placeholder: 'Ör. 9.6/10',
      defaultValue: '9.6/10',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'subtitle',
      label: 'Kazanan Notu',
      placeholder: 'Neden kazandığını özetleyen kısa cümle',
      defaultValue: 'Tüm testlerde rakiplerinden açık ara daha dengeli sonuç verdi.',
      multiline: true,
    },
  ],

  // 26. 4'lü Hızlı Bilgi Matrisi (2x2)
  26: [
    {
      key: 'title',
      label: 'Ana Başlık',
      placeholder: 'Ör. Tek Bakışta Özet',
      defaultValue: 'Tek Bakışta Özet',
    },
    {
      key: 'm1Label',
      label: 'Kart 1 Etiketi',
      placeholder: 'Ör. PERFORMANS',
      defaultValue: 'PERFORMANS',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'm1Val',
      label: 'Kart 1 Değeri',
      placeholder: 'Ör. 144 FPS',
      defaultValue: '144 FPS',
      halfWidth: true,
    },
    {
      key: 'm1Note',
      label: 'Kart 1 Alt Notu',
      placeholder: 'Kısa açıklama',
      defaultValue: 'Yüksek ayarlarda stabil',
    },
    {
      key: 'm2Label',
      label: 'Kart 2 Etiketi',
      placeholder: 'Ör. SÜRE',
      defaultValue: 'SÜRE',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'm2Val',
      label: 'Kart 2 Değeri',
      placeholder: 'Ör. 12 SAAT',
      defaultValue: '12 SAAT',
      halfWidth: true,
    },
    {
      key: 'm2Note',
      label: 'Kart 2 Alt Notu',
      placeholder: 'Kısa açıklama',
      defaultValue: 'Ana hikâye tamamlanma',
    },
    {
      key: 'm3Label',
      label: 'Kart 3 Etiketi',
      placeholder: 'Ör. DEPOLAMA',
      defaultValue: 'DEPOLAMA',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'm3Val',
      label: 'Kart 3 Değeri',
      placeholder: 'Ör. 3.8 GB',
      defaultValue: '3.8 GB',
      halfWidth: true,
    },
    {
      key: 'm3Note',
      label: 'Kart 3 Alt Notu',
      placeholder: 'Kısa açıklama',
      defaultValue: 'Hızlı indirme boyutu',
    },
    {
      key: 'm4Label',
      label: 'Kart 4 Etiketi',
      placeholder: 'Ör. GENEL PUAN',
      defaultValue: 'GENEL PUAN',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'm4Val',
      label: 'Kart 4 Değeri',
      placeholder: 'Ör. 9.2 / 10',
      defaultValue: '9.2 / 10',
      halfWidth: true,
    },
    {
      key: 'm4Note',
      label: 'Kart 4 Alt Notu',
      placeholder: 'Kısa açıklama',
      defaultValue: 'Topluluk ortalaması',
    },
  ],

  // 27. Sürüm / Yama Özet Dosyası
  27: [
    {
      key: 'title',
      label: 'Ana Başlık',
      placeholder: 'Ör. Güncelleme Özeti',
      defaultValue: 'Güncelleme Özeti',
    },
    {
      key: 'verBadge',
      label: 'Sürüm / Tarih Rozeti',
      placeholder: 'Ör. v2.4 • ARALIK 2026',
      defaultValue: 'v2.4 • ARALIK 2026',
      mono: true,
    },
    {
      key: 'addTitle',
      label: '"EKLENEN" Kart Başlığı',
      placeholder: 'Ör. Yeni Sahne Paketleri',
      defaultValue: 'Yeni Sahne Paketleri',
      halfWidth: true,
    },
    {
      key: 'addDesc',
      label: '"EKLENEN" Kısa Metni',
      placeholder: 'Ne eklendi?',
      defaultValue: '10 yeni animasyonlu çoklu kart eklendi.',
      halfWidth: true,
    },
    {
      key: 'fixTitle',
      label: '"DÜZELTİLEN" Kart Başlığı',
      placeholder: 'Ör. Zamanlama Kayması',
      defaultValue: 'Zamanlama Kayması',
      halfWidth: true,
    },
    {
      key: 'fixDesc',
      label: '"DÜZELTİLEN" Kısa Metni',
      placeholder: 'Ne düzeltildi?',
      defaultValue: 'Ses ve altyazı eşleşmesi sabitlendi.',
      halfWidth: true,
    },
    {
      key: 'chgTitle',
      label: '"DEĞİŞEN" Kart Başlığı',
      placeholder: 'Ör. Daha Hızlı Arayüz',
      defaultValue: 'Daha Hızlı Arayüz',
      halfWidth: true,
    },
    {
      key: 'chgDesc',
      label: '"DEĞİŞEN" Kısa Metni',
      placeholder: 'Ne değişti?',
      defaultValue: 'Alt sekmelerle şablon bulmak hızlandı.',
      halfWidth: true,
    },
  ],

  // 28. İki Taraflı Mit vs Gerçek Kartı
  28: [
    {
      key: 'title',
      label: 'Üst Konu Başlığı',
      placeholder: 'Ör. Doğru Bilinen Yanlış',
      defaultValue: 'Doğru Bilinen Yanlış',
    },
    {
      key: 'mythTitle',
      label: '"SANILAN" Başlığı',
      placeholder: 'Ör. Yüksek ayar her zaman iyidir',
      defaultValue: 'Yüksek ayar her zaman iyidir',
      halfWidth: true,
    },
    {
      key: 'factTitle',
      label: '"GERÇEK" Başlığı',
      placeholder: 'Ör. Dengeli ayar daha akıcıdır',
      defaultValue: 'Dengeli ayar daha akıcıdır',
      halfWidth: true,
    },
    {
      key: 'mythDesc',
      label: '"SANILAN" Kısa Açıklaması',
      placeholder: 'Yanlış kanı detayı',
      defaultValue: 'Gölge kalitesi kapalıyken görüntü bozulur sanılır.',
      multiline: true,
      halfWidth: true,
    },
    {
      key: 'factDesc',
      label: '"GERÇEK" Kısa Açıklaması',
      placeholder: 'Gerçek veri veya bilgi',
      defaultValue: 'Orta gölge ayarı %35 daha yüksek FPS kazandırır.',
      multiline: true,
      halfWidth: true,
    },
    {
      key: 'subtitle',
      label: 'Alt Kaynak / Not Satırı',
      placeholder: 'Ör. KAYNAK: 3 farklı cihazda ölçüldü.',
      defaultValue: 'KAYNAK: 3 farklı cihazda gerçek oynanış testi.',
      mono: true,
    },
  ],

  // 29. Ekipman / Ayar Tavsiye Kartları (3 Kart)
  29: [
    {
      key: 'title',
      label: 'Üst Başlık',
      placeholder: 'Ör. Önerilen Ayar Paketi',
      defaultValue: 'Önerilen Ayar Paketi',
    },
    {
      key: 'c1Name',
      label: 'Ayar 1 Adı',
      placeholder: 'Ör. GRAFİK',
      defaultValue: 'GRAFİK',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'c1Val',
      label: 'Ayar 1 Önerilen Değer',
      placeholder: 'Ör. YÜKSEK',
      defaultValue: 'YÜKSEK',
      halfWidth: true,
    },
    {
      key: 'c1Why',
      label: 'Ayar 1 Kısa Neden',
      placeholder: 'Neden bu değer?',
      defaultValue: 'Keskinlik ve akıcılık arasında ideal denge.',
    },
    {
      key: 'c2Name',
      label: 'Ayar 2 Adı',
      placeholder: 'Ör. HASSASİYET',
      defaultValue: 'HASSASİYET',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'c2Val',
      label: 'Ayar 2 Önerilen Değer',
      placeholder: 'Ör. 1.45',
      defaultValue: '1.45',
      halfWidth: true,
    },
    {
      key: 'c2Why',
      label: 'Ayar 2 Kısa Neden',
      placeholder: 'Neden bu değer?',
      defaultValue: 'Hızlı dönüşlerde hedef takibini kolaylaştırır.',
    },
    {
      key: 'c3Name',
      label: 'Ayar 3 Adı',
      placeholder: 'Ör. SES DÜZEYİ',
      defaultValue: 'SES DÜZEYİ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'c3Val',
      label: 'Ayar 3 Önerilen Değer',
      placeholder: 'Ör. %85',
      defaultValue: '%85',
      halfWidth: true,
    },
    {
      key: 'c3Why',
      label: 'Ayar 3 Kısa Neden',
      placeholder: 'Neden bu değer?',
      defaultValue: 'Ayak seslerini net, müziği dengede tutar.',
    },
  ],

  // 30. Öne Çıkan Alıntı + Bağlam Kartı
  30: [
    {
      key: 'speakerTag',
      label: 'Konuşmacı / Kaynak Etiketi',
      placeholder: 'Ör. @WEROSTUDIO • İNCELEME',
      defaultValue: '@WEROSTUDIO • İNCELEME',
      mono: true,
    },
    {
      key: 'title',
      label: 'Kart Üst Başlığı',
      placeholder: 'Ör. Günün Altın Notu',
      defaultValue: 'Günün Altın Notu',
    },
    {
      key: 'quoteText',
      label: 'Çarpıcı Alıntı Cümlesi',
      placeholder: 'Öne çıkacak cümleyi yazın',
      defaultValue: 'İyi bir video, karmaşık efektlerden değil doğru ritim ve net fikirden doğar.',
      multiline: true,
    },
    {
      key: 'note1Label',
      label: 'Destek Kutusu 1 Etiketi',
      placeholder: 'Ör. BAĞLAM',
      defaultValue: 'BAĞLAM',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'note1Text',
      label: 'Destek Kutusu 1 Metni',
      placeholder: 'Kısa destek notu',
      defaultValue: 'YouTube & Shorts kurgusu',
      halfWidth: true,
    },
    {
      key: 'note2Label',
      label: 'Destek Kutusu 2 Etiketi',
      placeholder: 'Ör. ETKİ',
      defaultValue: 'ETKİ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'note2Text',
      label: 'Destek Kutusu 2 Metni',
      placeholder: 'Kısa destek notu',
      defaultValue: 'Daha yüksek izlenme oranı',
      halfWidth: true,
    },
  ],

  // 31. İzleyici Yorumu Vurgu Kartı
  31: [
    {
      key: 'topTag',
      label: 'Üst Küçük Etiket',
      placeholder: 'Ör. EN İYİ YORUM',
      defaultValue: 'EN İYİ YORUM',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'likeBadge',
      label: 'Beğeni Rozeti Metni',
      placeholder: 'Ör. ♥ 1.4B BEĞENİ',
      defaultValue: '♥ 1.4B BEĞENİ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'userName',
      label: 'Kullanıcı Adı',
      placeholder: 'Ör. @kerem_oyunda',
      defaultValue: '@kerem_oyunda',
    },
    {
      key: 'commentText',
      label: 'Yorum Metni',
      placeholder: 'Öne çıkan izleyici yorumunu yazın',
      defaultValue: 'Bu ayar videosu sayesinde FPS neredeyse iki katına çıktı, emeğine sağlık!',
      multiline: true,
    },
    {
      key: 'replyNote',
      label: 'Yanıt / Kanal Notu',
      placeholder: 'Ör. Kanal Yanıtı: Rica ederiz, yeni seri yolda!',
      defaultValue: 'Kanal Yanıtı: Rica ederiz, yeni bölüm bu hafta yayında!',
    },
  ],

  // 32. Risk / Ödül Terazisi Kartları
  32: [
    {
      key: 'title',
      label: 'Üst Başlık',
      placeholder: 'Ör. Bu Stratejiye Değer mi?',
      defaultValue: 'Bu Stratejiye Değer mi?',
    },
    {
      key: 'riskLevel',
      label: 'Risk Seviye Etiketi',
      placeholder: 'Ör. YÜKSEK RİSK',
      defaultValue: 'YÜKSEK RİSK',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'rewardLevel',
      label: 'Ödül Seviye Etiketi',
      placeholder: 'Ör. BÜYÜK ÖDÜL',
      defaultValue: 'BÜYÜK ÖDÜL',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'riskDesc',
      label: 'Risk Açıklaması',
      placeholder: 'Olası kayıp veya zorluk',
      defaultValue: 'Tek hatada tüm kaynakları kaybetme ihtimali var.',
      multiline: true,
      halfWidth: true,
    },
    {
      key: 'rewardDesc',
      label: 'Ödül Açıklaması',
      placeholder: 'Elde edilecek kazanç',
      defaultValue: 'Kazanırsan sezonun en güçlü ekipmanı senin olur.',
      multiline: true,
      halfWidth: true,
    },
    {
      key: 'subtitle',
      label: 'Alt Karar Satırı',
      placeholder: 'Ör. KARAR: Sadece tam hazırlıkla dene.',
      defaultValue: 'KARAR: Yüksek risk ama doğru zamanlamayla kesinlikle değer.',
    },
  ],

  // 33. 3'lü Paket / Tier Kartları (Bronz – Gümüş – Altın)
  33: [
    {
      key: 'title',
      label: 'Ana Başlık',
      placeholder: 'Ör. Hangi Paket Sana Göre?',
      defaultValue: 'Hangi Paket Sana Göre?',
    },
    {
      key: 't1Name',
      label: '1. Kart Adı',
      placeholder: 'Ör. BRONZ',
      defaultValue: 'BRONZ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 't1Price',
      label: '1. Fiyat / Değer Etiketi',
      placeholder: 'Ör. ÜCRETSİZ',
      defaultValue: 'ÜCRETSİZ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 't1F1',
      label: '1. Kart Özellik 1',
      placeholder: 'Kısa özellik',
      defaultValue: 'Temel sahne paketleri',
      halfWidth: true,
    },
    {
      key: 't1F2',
      label: '1. Kart Özellik 2',
      placeholder: 'Kısa özellik',
      defaultValue: '1080p standart çıktı',
      halfWidth: true,
    },
    {
      key: 't2Name',
      label: '2. Kart Adı',
      placeholder: 'Ör. GÜMÜŞ',
      defaultValue: 'GÜMÜŞ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 't2Price',
      label: '2. Fiyat / Değer Etiketi',
      placeholder: 'Ör. 149 TL',
      defaultValue: '149 TL',
      mono: true,
      halfWidth: true,
    },
    {
      key: 't2F1',
      label: '2. Kart Özellik 1',
      placeholder: 'Kısa özellik',
      defaultValue: 'Çoklu medya şablonları',
      halfWidth: true,
    },
    {
      key: 't2F2',
      label: '2. Kart Özellik 2',
      placeholder: 'Kısa özellik',
      defaultValue: '2K 60 FPS akıcı çıktı',
      halfWidth: true,
    },
    {
      key: 't3Name',
      label: '3. Kart Adı (Vurgulu)',
      placeholder: 'Ör. ALTIN',
      defaultValue: 'ALTIN',
      mono: true,
      halfWidth: true,
    },
    {
      key: 't3Price',
      label: '3. Fiyat / Değer Etiketi',
      placeholder: 'Ör. 299 TL',
      defaultValue: '299 TL',
      mono: true,
      halfWidth: true,
    },
    {
      key: 't3F1',
      label: '3. Kart Özellik 1',
      placeholder: 'Kısa özellik',
      defaultValue: 'Tüm Pro & Stüdyo setleri',
      halfWidth: true,
    },
    {
      key: 't3F2',
      label: '3. Kart Özellik 2',
      placeholder: 'Kısa özellik',
      defaultValue: '4K öncelikli dışa aktarma',
      halfWidth: true,
    },
  ],

  // 34. Süreç Dosyası (Başlangıç -> Sorun -> Çözüm)
  34: [
    {
      key: 'title',
      label: 'Üst Başlık',
      placeholder: 'Ör. Bir Sorunun Çözüm Hikâyesi',
      defaultValue: 'Bir Sorunun Çözüm Hikâyesi',
    },
    {
      key: 'p1Badge',
      label: 'Aşama 1 Rozeti',
      placeholder: 'Ör. 01 • BAŞLANGIÇ',
      defaultValue: '01 • BAŞLANGIÇ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'p1Title',
      label: 'Başlık 1',
      placeholder: 'İlk durum',
      defaultValue: 'İlk Kayıt Denemesi',
      halfWidth: true,
    },
    {
      key: 'p1Note',
      label: 'Not 1',
      placeholder: 'Kısa açıklama',
      defaultValue: '16 saniyelik video hazırlayıp dışa aktarmayı başlattık.',
    },
    {
      key: 'p2Badge',
      label: 'Aşama 2 Rozeti',
      placeholder: 'Ör. 02 • SORUN',
      defaultValue: '02 • SORUN',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'p2Title',
      label: 'Başlık 2',
      placeholder: 'Karşılaşılan problem',
      defaultValue: 'Beklenmedik Kayma',
      halfWidth: true,
    },
    {
      key: 'p2Note',
      label: 'Not 2',
      placeholder: 'Kısa açıklama',
      defaultValue: 'Yeni sahne öne eklendiğinde ses ve altyazı senkronu bozuluyordu.',
    },
    {
      key: 'p3Badge',
      label: 'Aşama 3 Rozeti',
      placeholder: 'Ör. 03 • ÇÖZÜM',
      defaultValue: '03 • ÇÖZÜM',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'p3Title',
      label: 'Başlık 3',
      placeholder: 'Kalıcı çözüm',
      defaultValue: 'Tam Senkron Kilidi',
      halfWidth: true,
    },
    {
      key: 'p3Note',
      label: 'Not 3',
      placeholder: 'Kısa açıklama',
      defaultValue: 'Her sahne artık kendi sesi ve altyazısıyla sabit taşınıyor.',
    },
  ],

  // 35. Üst Düzey İpucu Kartı (Pro Tip)
  35: [
    {
      key: 'tipBadge',
      label: 'İpucu Rozeti',
      placeholder: 'Ör. İPUCU #01',
      defaultValue: 'İPUCU #01',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'impactTag',
      label: 'Etki Etiketi',
      placeholder: 'Ör. ETKİ: +40% İZLENME',
      defaultValue: 'ETKİ: +40% İZLENME',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'title',
      label: 'Ana Başlık',
      placeholder: 'Dikkat çekici ipucu başlığı',
      defaultValue: 'İlk 3 Saniyeyi Asla Boş Geçme',
    },
    {
      key: 'descText',
      label: 'Detaylı Açıklama Satırı',
      placeholder: 'İpucunun neden işe yaradığını yazın',
      defaultValue: 'İzleyiciye selam vermek yerine doğrudan merak uyandıran sonucu göstererek başla.',
      multiline: true,
    },
    {
      key: 'exampleText',
      label: 'Kısa Örnek Kutusu',
      placeholder: 'Ör. "Bu tek ayar FPS değerini 2 katına çıkarıyor!"',
      defaultValue: 'ÖRNEK: "Bu tek ayarla videonun akıcılığını iki katına çıkar."',
    },
  ],

  // 36. Haber / Bilgi Bülteni İkilisi
  36: [
    {
      key: 'title',
      label: 'Ana Manşet Başlığı',
      placeholder: 'Ör. Haftanın Öne Çıkanları',
      defaultValue: 'Haftanın Öne Çıkanları',
    },
    {
      key: 'dateTag',
      label: 'Tarih Etiketi',
      placeholder: 'Ör. 28 ARALIK 2026',
      defaultValue: '28 ARALIK 2026',
      mono: true,
    },
    {
      key: 'n1Cat',
      label: 'Haber 1 Kategorisi',
      placeholder: 'Ör. OYUN',
      defaultValue: 'OYUN',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'n2Cat',
      label: 'Haber 2 Kategorisi',
      placeholder: 'Ör. GÜNCELLEME',
      defaultValue: 'GÜNCELLEME',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'n1Title',
      label: 'Haber 1 Başlığı',
      placeholder: 'Birinci başlık',
      defaultValue: 'Yeni Turnuva Takvimi Duyuruldu',
      halfWidth: true,
    },
    {
      key: 'n2Title',
      label: 'Haber 2 Başlığı',
      placeholder: 'İkinci başlık',
      defaultValue: 'Performans Modu Tüm Cihazlarda',
      halfWidth: true,
    },
    {
      key: 'n1Desc',
      label: 'Haber 1 Kısa Metni',
      placeholder: 'Kısa özet',
      defaultValue: 'Büyük final karşılaşmaları Ocak ayında canlı yayınlanacak.',
      multiline: true,
      halfWidth: true,
    },
    {
      key: 'n2Desc',
      label: 'Haber 2 Kısa Metni',
      placeholder: 'Kısa özet',
      defaultValue: 'Düşük donanımlı telefonlarda bile daha akıcı görüntü.',
      multiline: true,
      halfWidth: true,
    },
  ],

  // 37. Klasör + 3 Alt Dosya Kartı
  37: [
    {
      key: 'title',
      label: 'Klasör / Proje Adı',
      placeholder: 'Ör. Wero Proje Paketi',
      defaultValue: 'Wero Proje Paketi',
    },
    {
      key: 'subtitle',
      label: 'Kısa Özet',
      placeholder: 'Klasör içeriğinin kısa özeti',
      defaultValue: 'Yayına hazır tüm sahne ve şablon bileşenleri tek yerde.',
    },
    {
      key: 'f1Name',
      label: 'Dosya 1 Adı',
      placeholder: 'Ör. Giriş Sahnesi',
      defaultValue: 'Giriş Sahnesi',
      halfWidth: true,
    },
    {
      key: 'f1Tag',
      label: 'Dosya 1 Etiketi',
      placeholder: 'Ör. 4K HAZIR',
      defaultValue: '4K HAZIR',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'f1Desc',
      label: 'Dosya 1 Açıklaması',
      placeholder: 'Tek satır açıklama',
      defaultValue: 'Yüksek enerjili açılış ve kanca başlıkları.',
    },
    {
      key: 'f2Name',
      label: 'Dosya 2 Adı',
      placeholder: 'Ör. Ana İçerik',
      defaultValue: 'Ana İçerik',
      halfWidth: true,
    },
    {
      key: 'f2Tag',
      label: 'Dosya 2 Etiketi',
      placeholder: 'Ör. ÇOKLU ALAN',
      defaultValue: 'ÇOKLU ALAN',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'f2Desc',
      label: 'Dosya 2 Açıklaması',
      placeholder: 'Tek satır açıklama',
      defaultValue: 'Orijinal medya ve düzenli bilgi kartları.',
    },
    {
      key: 'f3Name',
      label: 'Dosya 3 Adı',
      placeholder: 'Ör. Kapanış',
      defaultValue: 'Kapanış',
      halfWidth: true,
    },
    {
      key: 'f3Tag',
      label: 'Dosya 3 Etiketi',
      placeholder: 'Ör. YAYIN',
      defaultValue: 'YAYIN',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'f3Desc',
      label: 'Dosya 3 Açıklaması',
      placeholder: 'Tek satır açıklama',
      defaultValue: 'Abone ol ve sonraki video yönlendirmeleri.',
    },
  ],

  // 38. Kim / Nerede / Ne Zaman Kartları
  38: [
    {
      key: 'title',
      label: 'Üst Konu Başlığı',
      placeholder: 'Ör. Etkinlik Bilgileri',
      defaultValue: 'Büyük Yayın Bilgileri',
    },
    {
      key: 'whoVal',
      label: '"KİM?" Değeri',
      placeholder: 'Ör. Wero & Ekip',
      defaultValue: 'Wero & Ekip',
      halfWidth: true,
    },
    {
      key: 'whoNote',
      label: '"KİM?" Kısa Notu',
      placeholder: 'Ek açıklama',
      defaultValue: 'Konuklarla canlı sohbet',
      halfWidth: true,
    },
    {
      key: 'whereVal',
      label: '"NEREDE?" Değeri',
      placeholder: 'Ör. YouTube Canlı',
      defaultValue: 'YouTube Canlı',
      halfWidth: true,
    },
    {
      key: 'whereNote',
      label: '"NEREDE?" Kısa Notu',
      placeholder: 'Ek açıklama',
      defaultValue: 'Ana kanal yayını',
      halfWidth: true,
    },
    {
      key: 'whenVal',
      label: '"NE ZAMAN?" Değeri',
      placeholder: 'Ör. Cumartesi 21:00',
      defaultValue: 'Cumartesi 21:00',
      halfWidth: true,
    },
    {
      key: 'whenNote',
      label: '"NE ZAMAN?" Kısa Notu',
      placeholder: 'Ek açıklama',
      defaultValue: 'Kaçırmamak için bildirim aç',
      halfWidth: true,
    },
    {
      key: 'subtitle',
      label: 'Alt Ortak Vurgu Satırı',
      placeholder: 'Ör. Tüm izleyiciler davetlidir — sohbet ekranı açık!',
      defaultValue: 'Tüm izleyiciler davetlidir — canlı sohbet 15 dakika önce açılır!',
    },
  ],

  // 39. Hızlı Mini Karşılaştırma Şeritleri
  39: [
    {
      key: 'title',
      label: 'Üst Başlık',
      placeholder: 'Ör. Hızlı Özellik Kıyaslaması',
      defaultValue: 'Hızlı Özellik Kıyaslaması',
    },
    {
      key: 'leftCol',
      label: 'Sol Sütun Adı',
      placeholder: 'Ör. MODEL A',
      defaultValue: 'MODEL A',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'rightCol',
      label: 'Sağ Sütun Adı',
      placeholder: 'Ör. MODEL B',
      defaultValue: 'MODEL B',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'r1Name',
      label: 'Şerit 1 Özellik Adı',
      placeholder: 'Ör. Hız / FPS',
      defaultValue: 'Hız / FPS',
    },
    {
      key: 'r1Left',
      label: 'Şerit 1 Sol Değer',
      placeholder: 'Ör. 60 FPS',
      defaultValue: '60 FPS',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'r1Right',
      label: 'Şerit 1 Sağ Değer',
      placeholder: 'Ör. 120 FPS',
      defaultValue: '120 FPS',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'r2Name',
      label: 'Şerit 2 Özellik Adı',
      placeholder: 'Ör. Depolama',
      defaultValue: 'Depolama',
    },
    {
      key: 'r2Left',
      label: 'Şerit 2 Sol Değer',
      placeholder: 'Ör. 6.4 GB',
      defaultValue: '6.4 GB',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'r2Right',
      label: 'Şerit 2 Sağ Değer',
      placeholder: 'Ör. 4.1 GB',
      defaultValue: '4.1 GB',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'r3Name',
      label: 'Şerit 3 Özellik Adı',
      placeholder: 'Ör. Genel Puan',
      defaultValue: 'Genel Puan',
    },
    {
      key: 'r3Left',
      label: 'Şerit 3 Sol Değer',
      placeholder: 'Ör. 8.1 / 10',
      defaultValue: '8.1 / 10',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'r3Right',
      label: 'Şerit 3 Sağ Değer',
      placeholder: 'Ör. 9.4 / 10',
      defaultValue: '9.4 / 10',
      mono: true,
      halfWidth: true,
    },
  ],

  // 40. Altın Kural / Önemli Uyarı Vitrini
  40: [
    {
      key: 'alertTag',
      label: 'Üst "DİKKAT" Etiketi',
      placeholder: 'Ör. ⚠ DİKKAT',
      defaultValue: '⚠ DİKKAT',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'rememberBadge',
      label: '"UNUTMA" Rozeti',
      placeholder: 'Ör. UNUTMA',
      defaultValue: 'UNUTMA',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'title',
      label: 'Büyük Kural Başlığı',
      placeholder: 'En önemli kuralı yazın',
      defaultValue: 'Yedek Almadan Ayar Değiştirme',
    },
    {
      key: 'reasonText',
      label: 'Kısa Gerekçe Satırı',
      placeholder: 'Neden önemli?',
      defaultValue: 'Beklenmedik bir hata yaşarsan tek tıkla önceki sağlam haline dönebilirsin.',
      multiline: true,
    },
    {
      key: 'subtitle',
      label: 'Küçük Kapanış Notu',
      placeholder: 'Ör. 5 saniyelik bu alışkanlık saatlerini kurtarır.',
      defaultValue: '5 saniyelik bu alışkanlık saatlerce emeğini kurtarır.',
    },
  ],
};

export function isMultiFieldCardsTemplate(templateId: number): boolean {
  return Boolean(CARDS_MULTI_FIELD_SCHEMAS[templateId]);
}

export function getCardsTemplateFields(templateId: number): CardsTemplateFieldDef[] {
  return CARDS_MULTI_FIELD_SCHEMAS[templateId] ?? [];
}

export function getCardsFieldValue(scene: CardsScene, key: CardsFieldKey): string {
  const schema = CARDS_MULTI_FIELD_SCHEMAS[scene.templateId || 1];
  const def = schema?.find((f) => f.key === key);
  const fallback = def?.defaultValue ?? '';

  if (key === 'title') {
    return scene.title !== undefined ? scene.title : fallback;
  }
  if (key === 'subtitle') {
    return scene.subtitle !== undefined ? scene.subtitle : fallback;
  }

  const stored = scene.extraFields?.[key];
  return stored !== undefined ? stored : fallback;
}

export function setCardsFieldValue(
  scene: CardsScene,
  key: CardsFieldKey,
  value: string
): CardsScene {
  if (key === 'title') {
    return { ...scene, title: value };
  }
  if (key === 'subtitle') {
    return { ...scene, subtitle: value };
  }
  return {
    ...scene,
    extraFields: {
      ...(scene.extraFields || {}),
      [key]: value,
    },
  };
}

export function hydrateCardsSceneDefaults(scene: CardsScene, templateId: number): CardsScene {
  const schema = CARDS_MULTI_FIELD_SCHEMAS[templateId];
  if (!schema) {
    return { ...scene, templateId };
  }

  const nextExtra: Record<string, string> = { ...(scene.extraFields || {}) };
  let nextTitle = scene.title;
  let nextSubtitle = scene.subtitle;

  for (const field of schema) {
    if (field.key === 'title') {
      nextTitle = field.defaultValue;
    } else if (field.key === 'subtitle') {
      nextSubtitle = field.defaultValue;
    } else if (nextExtra[field.key] === undefined) {
      nextExtra[field.key] = field.defaultValue;
    }
  }

  return {
    ...scene,
    templateId,
    title: nextTitle,
    subtitle: nextSubtitle,
    extraFields: nextExtra,
  };
}
