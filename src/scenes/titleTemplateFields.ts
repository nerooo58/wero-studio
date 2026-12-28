import { TitleScene } from '../types';

export type TitleFieldKey = 'kicker' | 'title' | 'subtitle' | (string & {});

export interface TitleTemplateFieldDef {
  key: TitleFieldKey;
  label: string;
  placeholder: string;
  defaultValue: string;
  multiline?: boolean;
  mono?: boolean;
  halfWidth?: boolean;
}

export const TITLE_MULTI_FIELD_SCHEMAS: Record<number, TitleTemplateFieldDef[]> = {
  // 21. Belgesel / Dosya Kapağı
  21: [
    {
      key: 'kicker',
      label: 'Üst Etiket',
      placeholder: 'Ör. DOSYA #04',
      defaultValue: 'DOSYA #04',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'docDatePlace',
      label: 'Tarih / Yer Bilgisi',
      placeholder: 'Ör. 14 KASIM 2024 • İSTANBUL',
      defaultValue: '14 KASIM 2024 • İSTANBUL',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'title',
      label: 'Ana Başlık',
      placeholder: 'Büyük dosya başlığını yazın',
      defaultValue: 'Kayıp Kayıtların Sırrı',
    },
    {
      key: 'subtitle',
      label: 'Kısa Özet Notu',
      placeholder: 'Dosya hakkında kısa bir özet cümlesi',
      defaultValue:
        'Yıllar sonra ortaya çıkan arşiv belgeleri ve tanık ifadeleriyle olayın perde arkası.',
      multiline: true,
    },
    {
      key: 'docSource',
      label: 'Alt Kaynak / Kanal Satırı',
      placeholder: 'Ör. KAYNAK: ARŞİV • @KANALADINIZ',
      defaultValue: 'KAYNAK: ARŞİV DOSYASI • @KANALADINIZ',
      mono: true,
    },
  ],

  // 22. İkili Karşılaştırma Girişi (Sol vs Sağ)
  22: [
    {
      key: 'title',
      label: 'Üst Soru Başlığı',
      placeholder: 'Ör. Hangisi Gerçekten Daha İyi?',
      defaultValue: 'Hangisi Gerçekten Daha İyi?',
    },
    {
      key: 'vsLeftTitle',
      label: 'Sol Taraf Başlığı',
      placeholder: 'Ör. KLASİK MOD',
      defaultValue: 'KLASİK MOD',
      halfWidth: true,
    },
    {
      key: 'vsLeftTag',
      label: 'Sol Kısa Etiket',
      placeholder: 'Ör. STABİL • KOLAY',
      defaultValue: 'STABİL • KOLAY',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'vsRightTitle',
      label: 'Sağ Taraf Başlığı',
      placeholder: 'Ör. PRO MOD',
      defaultValue: 'PRO MOD',
      halfWidth: true,
    },
    {
      key: 'vsRightTag',
      label: 'Sağ Kısa Etiket',
      placeholder: 'Ör. HIZLI • RİSKLİ',
      defaultValue: 'HIZLI • RİSKLİ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'vsBadge',
      label: 'Orta Rozet',
      placeholder: 'Ör. VS',
      defaultValue: 'VS',
      mono: true,
    },
    {
      key: 'subtitle',
      label: 'Alt Merak Cümlesi',
      placeholder: 'İzleyiciyi tutan kısa kapanış cümlesi',
      defaultValue: 'Sonuç seni gerçekten şaşırtacak — sonuna kadar izle.',
    },
  ],

  // 23. Oyun Modu / Paket Tanıtım Vitrini
  23: [
    {
      key: 'gameName',
      label: 'Oyun Adı',
      placeholder: 'Ör. CYBER FRONTIER',
      defaultValue: 'CYBER FRONTIER',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'modVersion',
      label: 'Sürüm / Durum Etiketi',
      placeholder: 'Ör. v2.4 • GÜNCEL',
      defaultValue: 'v2.4 • GÜNCEL',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'title',
      label: 'Mod / Paket Adı',
      placeholder: 'Ör. Ultra HD Gerçekçilik Paketi',
      defaultValue: 'Ultra HD Gerçekçilik Paketi',
    },
    {
      key: 'modFeat1',
      label: 'Özellik Rozeti 1',
      placeholder: 'Ör. 4K DOKU PAKETİ',
      defaultValue: '4K DOKU PAKETİ',
    },
    {
      key: 'modFeat2',
      label: 'Özellik Rozeti 2',
      placeholder: 'Ör. +45 FPS OPTİMİZASYON',
      defaultValue: '+45 FPS OPTİMİZASYON',
    },
    {
      key: 'modFeat3',
      label: 'Özellik Rozeti 3',
      placeholder: 'Ör. TEK TIKLA KURULUM',
      defaultValue: 'TEK TIKLA KURULUM',
    },
  ],

  // 24. Dizi / Bölüm Açılış Jeneriği
  24: [
    {
      key: 'epSeries',
      label: 'Seri Adı',
      placeholder: 'Ör. KARANLIK SOKAKLAR',
      defaultValue: 'KARANLIK SOKAKLAR',
      halfWidth: true,
    },
    {
      key: 'epNumber',
      label: 'Bölüm Numarası Etiketi',
      placeholder: 'Ör. BÖLÜM 07',
      defaultValue: 'BÖLÜM 07',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'title',
      label: 'Bölüm Başlığı',
      placeholder: 'Ör. Son Kavşak',
      defaultValue: 'Son Kavşak',
    },
    {
      key: 'epPrevNote',
      label: 'Üst Not ("Önceki bölümde")',
      placeholder: 'Ör. ÖNCEKİ BÖLÜMDE: Gizli mesaj çözüldü...',
      defaultValue: 'ÖNCEKİ BÖLÜMDE: Gizli mesaj çözüldü ve ekip yola çıktı.',
      multiline: true,
    },
    {
      key: 'subtitle',
      label: 'Alt Slogan',
      placeholder: 'Ör. Artık geri dönüş yok.',
      defaultValue: 'Artık geri dönüş yok.',
    },
  ],

  // 25. Acil Haber / Son Dakika Bandı
  25: [
    {
      key: 'newsFlash',
      label: 'Kırmızı Flaş Etiket',
      placeholder: 'Ör. SON DAKİKA',
      defaultValue: 'SON DAKİKA',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'newsTimestamp',
      label: 'Sağ Üst Saat / Tarih Etiketi',
      placeholder: 'Ör. CANLI • 21:45',
      defaultValue: 'CANLI • 21:45',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'title',
      label: 'Dev Manşet Satırı',
      placeholder: 'Ana flaş haber başlığı',
      defaultValue: 'Beklenen Büyük Güncelleme Resmen Yayınlandı!',
    },
    {
      key: 'subtitle',
      label: 'İkinci Alt Manşet',
      placeholder: 'Detay veren ikinci haber satırı',
      defaultValue: 'Tüm platformlarda yeni özellikler, harita ve performans iyileştirmeleri aktif edildi.',
      multiline: true,
    },
    {
      key: 'newsTicker',
      label: 'Kayan Haber Şeridi Metni',
      placeholder: 'Alt şeritte akacak haber özeti',
      defaultValue: 'Yeni yama notları yayınlandı  •  Sunucular tekrar aktif  •  İlk inceleme yayında  •  Detaylar bu videoda',
      multiline: true,
    },
  ],

  // 26. Üçlü Vurgu / Vaat Açılışı ("Bu Videoda")
  26: [
    {
      key: 'title',
      label: 'Ana Başlık',
      placeholder: 'Ör. Bu Videoda Neler Var?',
      defaultValue: 'Bu Videoda Neler Var?',
    },
    {
      key: 'promLabel1',
      label: 'Madde 1 Etiketi',
      placeholder: 'Ör. 01 • KURULUM',
      defaultValue: '01 • KURULUM',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'promText1',
      label: 'Madde 1 Kısa Metin',
      placeholder: 'İlk vaat / bölüm',
      defaultValue: 'Sıfırdan 2 dakikada hızlı ayarlar',
      halfWidth: true,
    },
    {
      key: 'promLabel2',
      label: 'Madde 2 Etiketi',
      placeholder: 'Ör. 02 • TAKTİKLER',
      defaultValue: '02 • TAKTİKLER',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'promText2',
      label: 'Madde 2 Kısa Metin',
      placeholder: 'İkinci vaat / bölüm',
      defaultValue: 'Rakiplerin bilmediği 3 kritik hamle',
      halfWidth: true,
    },
    {
      key: 'promLabel3',
      label: 'Madde 3 Etiketi',
      placeholder: 'Ör. 03 • SONUÇ',
      defaultValue: '03 • SONUÇ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'promText3',
      label: 'Madde 3 Kısa Metin',
      placeholder: 'Üçüncü vaat / bölüm',
      defaultValue: 'Gerçek maç testi ve net puan',
      halfWidth: true,
    },
  ],

  // 27. Skor / İddia / Meydan Okuma Kartı
  27: [
    {
      key: 'title',
      label: 'Üst Meydan Okuma Başlığı',
      placeholder: 'Ör. İMKANSIZ MEYDAN OKUMA',
      defaultValue: 'İMKANSIZ MEYDAN OKUMA',
    },
    {
      key: 'chalLeftLabel',
      label: 'Sol Hedef Etiketi',
      placeholder: 'Ör. HEDEF SKOR',
      defaultValue: 'HEDEF SKOR',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'chalLeftValue',
      label: 'Sol Hedef Değeri',
      placeholder: 'Ör. 100 KİLL',
      defaultValue: '100 KİLL',
      halfWidth: true,
    },
    {
      key: 'chalRightLabel',
      label: 'Sağ Süre / Limit Etiketi',
      placeholder: 'Ör. SÜRE LİMİTİ',
      defaultValue: 'SÜRE LİMİTİ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'chalRightValue',
      label: 'Sağ Süre / Limit Değeri',
      placeholder: 'Ör. 15 DAKİKA',
      defaultValue: '15 DAKİKA',
      halfWidth: true,
    },
    {
      key: 'chalSlogan',
      label: 'Orta Vurgu Sloganı',
      placeholder: 'Ör. Tek Hak. Sıfır Hata. Başarabilecek miyim?',
      defaultValue: 'Tek Hak. Sıfır Hata. Başarabilecek miyim?',
    },
    {
      key: 'subtitle',
      label: 'Alt Küçük Uyarı Notu',
      placeholder: 'Ör. Hile veya özel güç kullanılmadı.',
      defaultValue: 'Bu denemede hiçbir özel güç veya hile kullanılmadı.',
    },
  ],

  // 28. Soru – Şık Kancası (Shorts Açılışı)
  28: [
    {
      key: 'title',
      label: 'Büyük Soru Başlığı',
      placeholder: 'Ör. İlk Hangi Hamleyi Yapardın?',
      defaultValue: 'İlk Hangi Hamleyi Yapardın?',
    },
    {
      key: 'quizOptA',
      label: 'A Şıkkı Metni',
      placeholder: 'Birinci seçenek',
      defaultValue: 'Hemen saldırıp risk alırım',
    },
    {
      key: 'quizOptB',
      label: 'B Şıkkı Metni',
      placeholder: 'İkinci seçenek',
      defaultValue: 'Bekleyip güvenli oynarım',
    },
    {
      key: 'subtitle',
      label: 'Alt "Tahminini Yaz" Etiketi',
      placeholder: 'Ör. TAHMİNİNİ YORUMLARA YAZ ↓',
      defaultValue: 'TAHMİNİNİ YORUMLARA YAZ ↓',
      mono: true,
    },
  ],

  // 29. Alıntı / Çarpıcı Söz Açılışı
  29: [
    {
      key: 'kicker',
      label: 'Kısa Bağlam Etiketi',
      placeholder: 'Ör. GÜNÜN SÖZÜ',
      defaultValue: 'GÜNÜN SÖZÜ',
      mono: true,
    },
    {
      key: 'title',
      label: 'Alıntı Satırı 1',
      placeholder: 'Sözün ilk bölümü',
      defaultValue: 'Büyük işler şansla değil,',
      multiline: true,
    },
    {
      key: 'quoteLine2',
      label: 'Vurgu Kelimesi / Satır 2',
      placeholder: 'Vurgulanacak ikinci bölüm',
      defaultValue: 'vazgeçmeyenlerin sabrıyla kurulur.',
      multiline: true,
    },
    {
      key: 'quoteAuthor',
      label: 'Söyleyen / Kaynak Adı',
      placeholder: 'Ör. — MUSTAFA ARSLAN',
      defaultValue: '— MUSTAFA ARSLAN',
    },
  ],

  // 30. Zaman Çizelgesi Köprüsü (Geçmişten Bugüne)
  30: [
    {
      key: 'title',
      label: 'Ana Başlık',
      placeholder: 'Ör. Büyük Değişimin Hikâyesi',
      defaultValue: 'Büyük Değişimin Hikâyesi',
    },
    {
      key: 'tlLeftYear',
      label: 'Sol Yıl / Dönem',
      placeholder: 'Ör. 2015',
      defaultValue: '2015',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'tlLeftLabel',
      label: 'Sol Kısa Etiket',
      placeholder: 'Ör. İLK SÜRÜM',
      defaultValue: 'İLK SÜRÜM',
      halfWidth: true,
    },
    {
      key: 'tlBridgeText',
      label: 'Orta Geçiş Oku Metni',
      placeholder: 'Ör. 10 YILLIK EVRİM',
      defaultValue: '10 YILLIK EVRİM',
      mono: true,
    },
    {
      key: 'tlRightYear',
      label: 'Sağ Yıl / Dönem',
      placeholder: 'Ör. 2025',
      defaultValue: '2025',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'tlRightLabel',
      label: 'Sağ Kısa Etiket',
      placeholder: 'Ör. YENİ NESİL',
      defaultValue: 'YENİ NESİL',
      halfWidth: true,
    },
    {
      key: 'subtitle',
      label: 'Alt Özet Satırı',
      placeholder: 'Geçişi özetleyen kısa cümle',
      defaultValue: 'Piksel grafiklerden sinematik gerçekçiliğe uzanan inanılmaz yolculuk.',
      multiline: true,
    },
  ],

  // 31. Hızlı İstatistikli Kanca Girişi
  31: [
    {
      key: 'kicker',
      label: 'Üst Kategori Etiketi',
      placeholder: 'Ör. VERİ ANALİZİ',
      defaultValue: 'VERİ ANALİZİ',
      mono: true,
    },
    {
      key: 'title',
      label: 'Büyük Dikkat Çekici Başlık',
      placeholder: 'Ana kanca başlığını yazın',
      defaultValue: 'Oyuncuların %87’si Bu Hatayı Yapıyor',
      multiline: true,
    },
    {
      key: 'statLabel1',
      label: 'Veri Kutusu 1 Etiketi',
      placeholder: 'Ör. KAZANMA ORANI',
      defaultValue: 'KAZANMA ORANI',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'statValue1',
      label: 'Veri Kutusu 1 Değeri',
      placeholder: 'Ör. +42%',
      defaultValue: '+42%',
      halfWidth: true,
    },
    {
      key: 'statLabel2',
      label: 'Veri Kutusu 2 Etiketi',
      placeholder: 'Ör. SÜRE TASARRUFU',
      defaultValue: 'SÜRE TASARRUFU',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'statValue2',
      label: 'Veri Kutusu 2 Değeri',
      placeholder: 'Ör. 3.5 DK',
      defaultValue: '3.5 DK',
      halfWidth: true,
    },
  ],

  // 32. Dergi Kapağı (Editorial) Açılışı
  32: [
    {
      key: 'magBrand',
      label: 'Üst Dergi / Kanal Adı',
      placeholder: 'Ör. WERO MAG',
      defaultValue: 'WERO MAG',
      halfWidth: true,
    },
    {
      key: 'magIssue',
      label: 'Sayı / Ay Etiketi',
      placeholder: 'Ör. SAYI 12 • ARALIK',
      defaultValue: 'SAYI 12 • ARALIK',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'title',
      label: 'Dev Kapak Başlığı',
      placeholder: 'Kapak ana başlığını yazın',
      defaultValue: 'Yeni Nesil İçerik Çağı',
      multiline: true,
    },
    {
      key: 'magBadge',
      label: 'Küçük Vurgu Rozeti',
      placeholder: 'Ör. ÖZEL DOSYA',
      defaultValue: 'ÖZEL DOSYA',
      mono: true,
    },
    {
      key: 'magSubLeft',
      label: 'Sol Alt Alt-Başlık 1',
      placeholder: 'İlk kapak konusu',
      defaultValue: 'Kurgu hızını ikiye katlayan yöntemler',
      halfWidth: true,
      multiline: true,
    },
    {
      key: 'magSubRight',
      label: 'Sağ Alt Alt-Başlık 2',
      placeholder: 'İkinci kapak konusu',
      defaultValue: 'Yeni yaratıcı araçlar ve trend raporu',
      halfWidth: true,
      multiline: true,
    },
  ],

  // 33. Kural / Şart Tablosu Girişi ("Kurallar")
  33: [
    {
      key: 'title',
      label: 'Üst Başlık',
      placeholder: 'Ör. KURALLAR',
      defaultValue: 'KURALLAR',
    },
    {
      key: 'rule1',
      label: 'Kural 1 Metni',
      placeholder: 'Birinci kuralı yazın',
      defaultValue: 'Sadece tek silah ve sıfır destek eşyası',
    },
    {
      key: 'rule2',
      label: 'Kural 2 Metni',
      placeholder: 'İkinci kuralı yazın',
      defaultValue: 'Hiçbir ipucu veya durdurma hakkı yok',
    },
    {
      key: 'rule3',
      label: 'Kural 3 Metni',
      placeholder: 'Üçüncü kuralı yazın',
      defaultValue: 'Süre dolmadan hedefe ulaşmak şart',
    },
    {
      key: 'subtitle',
      label: 'Alt Kısa Not ("Kaybeden ne yapar?")',
      placeholder: 'Ör. Kaybeden izleyicinin seçtiği cezayı yapar.',
      defaultValue: 'Kaybeden: Bir sonraki videoda yorumlardaki en zor cezayı yapar.',
      multiline: true,
    },
  ],

  // 34. Sır / Gizem Dosyası Açılışı
  34: [
    {
      key: 'kicker',
      label: 'Koyu Vurgulu Üst Damga',
      placeholder: 'Ör. GİZLİ / İNCELEME',
      defaultValue: 'GİZLİ / İNCELEME',
      mono: true,
    },
    {
      key: 'title',
      label: 'Parçalı Açılan Büyük Başlık',
      placeholder: 'Ana gizem başlığı',
      defaultValue: 'Kayıp Haritanın Şifresi',
    },
    {
      key: 'mysteryQuestion',
      label: 'Gizem Sorusu Satırı',
      placeholder: 'Ör. Peki o kapının arkasında ne vardı?',
      defaultValue: 'Peki o kapının arkasında gerçekte ne vardı?',
      multiline: true,
    },
    {
      key: 'mysteryHint',
      label: 'Alt Köşe Kısa İpucu Metni',
      placeholder: 'Ör. İPUCU: 02:14’teki detaya dikkat et',
      defaultValue: 'İPUCU: 02:14’teki detaya dikkat et',
      mono: true,
    },
  ],

  // 35. Üçlü Seviye / Zorluk Girişi
  35: [
    {
      key: 'title',
      label: 'Ana Başlık',
      placeholder: 'Ör. Bu Bölüm Ne Kadar Zor?',
      defaultValue: 'Bu Bölüm Ne Kadar Zor?',
    },
    {
      key: 'lvl1',
      label: 'Aşama 1 Etiketi',
      placeholder: 'Ör. Başlangıç',
      defaultValue: 'Başlangıç',
      halfWidth: true,
    },
    {
      key: 'lvl2',
      label: 'Aşama 2 Etiketi',
      placeholder: 'Ör. Orta',
      defaultValue: 'Orta',
      halfWidth: true,
    },
    {
      key: 'lvl3',
      label: 'Aşama 3 Etiketi',
      placeholder: 'Ör. Zor',
      defaultValue: 'Zor',
      halfWidth: true,
    },
    {
      key: 'lvlActive',
      label: 'Aktif Aşama (1, 2 veya 3)',
      placeholder: '1, 2 veya 3 yazın',
      defaultValue: '3',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'subtitle',
      label: 'Kısa Açıklama Satırı',
      placeholder: 'Seviye hakkında kısa açıklama',
      defaultValue: 'İlk iki dakikayı hatasız geçenlerin sayısı oldukça az.',
      multiline: true,
    },
  ],

  // 36. Geliştirici Günlüğü (Devlog) Başlığı
  36: [
    {
      key: 'devProject',
      label: 'Proje / Oyun Adı',
      placeholder: 'Ör. PIXEL DRIFT',
      defaultValue: 'PIXEL DRIFT',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'devNumber',
      label: 'Günlük Numarası',
      placeholder: 'Ör. DEVLOG #01',
      defaultValue: 'DEVLOG #01',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'title',
      label: 'Bu Bölümün Konusu',
      placeholder: 'Geliştirici günlüğü başlığını yazın',
      defaultValue: 'Yeni Fizik Motoru ve Gece Aydınlatması',
      multiline: true,
    },
    {
      key: 'devStatus',
      label: 'Alt Durum Etiketi',
      placeholder: 'Ör. YAKINDA / TESTTE / HAZIR',
      defaultValue: 'TESTTE • v0.4',
      mono: true,
    },
  ],

  // 37. Sıfırdan Zirveye Yolculuk Girişi
  37: [
    {
      key: 'title',
      label: 'Üst Büyük Ana Başlık',
      placeholder: 'Ör. Sıfırdan Zirveye 30 Gün',
      defaultValue: 'Sıfırdan Zirveye 30 Gün',
    },
    {
      key: 'jStartLabel',
      label: 'Başlangıç Etiketi',
      placeholder: 'Ör. BAŞLANGIÇ',
      defaultValue: 'BAŞLANGIÇ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'jStartDesc',
      label: 'Başlangıç Kısa Açıklama',
      placeholder: 'Ör. 0 takipçi ve ilk video',
      defaultValue: '0 takipçi ve ilk deneme',
      halfWidth: true,
    },
    {
      key: 'jArrowText',
      label: 'Orta İlerleme / Ok Etiketi',
      placeholder: 'Ör. 30 GÜNLÜK SÜREÇ',
      defaultValue: '30 GÜNLÜK SÜREÇ',
      mono: true,
    },
    {
      key: 'jEndLabel',
      label: 'Hedef Etiketi',
      placeholder: 'Ör. ZİRVE',
      defaultValue: 'ZİRVE',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'jEndDesc',
      label: 'Hedef Kısa Açıklama',
      placeholder: 'Ör. 100K topluluk hedefi',
      defaultValue: '100K topluluk hedefi',
      halfWidth: true,
    },
  ],

  // 38. Yayın / Etkinlik Afişi Girişi
  38: [
    {
      key: 'kicker',
      label: 'Üst Küçük Slogan',
      placeholder: 'Ör. ÖZEL CANLI YAYIN',
      defaultValue: 'ÖZEL CANLI YAYIN',
      mono: true,
    },
    {
      key: 'title',
      label: 'Dev Ana Başlık',
      placeholder: 'Etkinlik / yayın başlığını yazın',
      defaultValue: 'Büyük Sezon Finali Gecesi',
      multiline: true,
    },
    {
      key: 'evDate',
      label: 'Tarih Etiketi',
      placeholder: 'Ör. 28 ARALIK',
      defaultValue: '28 ARALIK',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'evTime',
      label: 'Saat Etiketi',
      placeholder: 'Ör. 21:00',
      defaultValue: '21:00',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'evPlatform',
      label: 'Platform / Yer Bilgisi',
      placeholder: 'Ör. YOUTUBE & TWITCH',
      defaultValue: 'YOUTUBE & TWITCH',
      mono: true,
    },
    {
      key: 'subtitle',
      label: 'Alt Küçük Hatırlatma Notu',
      placeholder: 'Ör. Bildirimleri açmayı unutma!',
      defaultValue: 'Bildirimleri açmayı ve canlı sohbette yerini almayı unutma!',
    },
  ],

  // 39. Bölünmüş Başlık + Alt Etiketler (Modern YouTube)
  39: [
    {
      key: 'title',
      label: 'Sol Blok Kalın Başlık (2 Satır)',
      placeholder: 'Satır ayırmak için Enter kullanın',
      defaultValue: 'İlk Günde\nBüyümek',
      multiline: true,
    },
    {
      key: 'tag1',
      label: 'Sağ Etiket Rozeti 1',
      placeholder: 'Ör. Hızlı Kanca Tekniği',
      defaultValue: 'Hızlı Kanca Tekniği',
    },
    {
      key: 'tag2',
      label: 'Sağ Etiket Rozeti 2',
      placeholder: 'Ör. Net Ses & Ritim',
      defaultValue: 'Net Ses & Ritim',
    },
    {
      key: 'tag3',
      label: 'Sağ Etiket Rozeti 3',
      placeholder: 'Ör. Akıcı Görsel Kurgu',
      defaultValue: 'Akıcı Görsel Kurgu',
    },
    {
      key: 'channelSign',
      label: 'Alt Köşe Kanal İmzası',
      placeholder: 'Ör. @KANALADINIZ',
      defaultValue: '@KANALADINIZ',
      mono: true,
    },
  ],

  // 40. Hızlı Çizgi / Uyarı Kancası ("Sakın Yapma!")
  40: [
    {
      key: 'kicker',
      label: 'Üst Küçük Ünlem / Etiket',
      placeholder: 'Ör. ! KRİTİK UYARI',
      defaultValue: '! KRİTİK UYARI',
      mono: true,
    },
    {
      key: 'title',
      label: 'Büyük Çarpıcı Uyarı Başlığı',
      placeholder: 'Ör. Sakın Yapma!',
      defaultValue: 'Sakın Yapma!',
    },
    {
      key: 'insteadLine',
      label: '"Bunun Yerine..." Kısa Satırı',
      placeholder: 'Ör. Bunun yerine doğrudan sonuca gir.',
      defaultValue: 'Bunun yerine ilk 3 saniyede doğrudan sonuca gir.',
      multiline: true,
    },
    {
      key: 'warnWord',
      label: 'Alt Ek Vurgu Kelimesi',
      placeholder: 'Ör. FARKI GÖR',
      defaultValue: 'FARKI GÖR',
      mono: true,
    },
  ],
};

export function isMultiFieldTitleTemplate(templateId: number): boolean {
  return Boolean(TITLE_MULTI_FIELD_SCHEMAS[templateId]);
}

export function getTitleTemplateFields(templateId: number): TitleTemplateFieldDef[] {
  return TITLE_MULTI_FIELD_SCHEMAS[templateId] ?? [];
}

/**
 * Returns the stored value for a template field, falling back to the template's
 * curated Turkish default ONLY when the field has not yet been customized.
 */
export function getTitleFieldValue(scene: TitleScene, key: TitleFieldKey): string {
  const schema = TITLE_MULTI_FIELD_SCHEMAS[scene.templateId || 1];
  const def = schema?.find((f) => f.key === key);
  const fallback = def?.defaultValue ?? '';

  if (key === 'title') {
    return scene.title !== undefined ? scene.title : fallback;
  }
  if (key === 'subtitle') {
    return scene.subtitle !== undefined ? scene.subtitle : fallback;
  }
  if (key === 'kicker') {
    return scene.kicker !== undefined ? scene.kicker : fallback;
  }

  const stored = scene.extraFields?.[key];
  return stored !== undefined ? stored : fallback;
}

/**
 * Pure immutable update for any field in a TitleScene (base or extraFields).
 */
export function setTitleFieldValue(
  scene: TitleScene,
  key: TitleFieldKey,
  value: string
): TitleScene {
  if (key === 'title') {
    return { ...scene, title: value };
  }
  if (key === 'subtitle') {
    return { ...scene, subtitle: value };
  }
  if (key === 'kicker') {
    return { ...scene, kicker: value };
  }
  return {
    ...scene,
    extraFields: {
      ...(scene.extraFields || {}),
      [key]: value,
    },
  };
}

/**
 * Returns a fresh copy of `scene` populated with curated Turkish defaults for the
 * selected multi-field title template (only filling keys that aren't already set).
 */
export function hydrateTitleSceneDefaults(scene: TitleScene, templateId: number): TitleScene {
  const schema = TITLE_MULTI_FIELD_SCHEMAS[templateId];
  if (!schema) {
    return { ...scene, templateId };
  }

  const nextExtra: Record<string, string> = { ...(scene.extraFields || {}) };
  let nextTitle = scene.title;
  let nextSubtitle = scene.subtitle;
  let nextKicker = scene.kicker;

  for (const field of schema) {
    if (field.key === 'title') {
      nextTitle = field.defaultValue;
    } else if (field.key === 'subtitle') {
      nextSubtitle = field.defaultValue;
    } else if (field.key === 'kicker') {
      nextKicker = field.defaultValue;
    } else if (nextExtra[field.key] === undefined) {
      nextExtra[field.key] = field.defaultValue;
    }
  }

  return {
    ...scene,
    templateId,
    kicker: nextKicker,
    title: nextTitle,
    subtitle: nextSubtitle,
    extraFields: nextExtra,
  };
}
