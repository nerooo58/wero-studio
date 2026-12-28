import { MediaScene } from '../types';

export type MediaFieldKey = 'title' | 'subtitle' | (string & {});

export interface MediaTemplateFieldDef {
  key: MediaFieldKey;
  label: string;
  placeholder: string;
  defaultValue: string;
  multiline?: boolean;
  mono?: boolean;
  halfWidth?: boolean;
}

export const MEDIA_MULTI_FIELD_SCHEMAS: Record<number, MediaTemplateFieldDef[]> = {
  // 21. Belgesel Kanıt Dosyası (2 Medya)
  21: [
    {
      key: 'docTag',
      label: 'Üst Dosya Etiketi',
      placeholder: 'Ör. KANIT DOSYASI #08',
      defaultValue: 'KANIT DOSYASI #08',
      mono: true,
    },
    {
      key: 'leftTitle',
      label: 'Sol Medya Başlığı',
      placeholder: 'Ör. İLK KAYIT',
      defaultValue: 'İLK KAYIT',
      halfWidth: true,
    },
    {
      key: 'rightTitle',
      label: 'Sağ Medya Başlığı',
      placeholder: 'Ör. SON TESPİT',
      defaultValue: 'SON TESPİT',
      halfWidth: true,
    },
    {
      key: 'leftNote',
      label: 'Sol Medya Kısa Notu',
      placeholder: 'İlk kanıt hakkında kısa not',
      defaultValue: 'Olay öncesi alınan ilk görüntü',
      halfWidth: true,
      multiline: true,
    },
    {
      key: 'rightNote',
      label: 'Sağ Medya Kısa Notu',
      placeholder: 'İkinci kanıt hakkında kısa not',
      defaultValue: 'İnceleme sonrası fark edilen detay',
      halfWidth: true,
      multiline: true,
    },
    {
      key: 'subtitle',
      label: 'Alt Ortak Özet Satırı',
      placeholder: 'İki kanıtı bağlayan kısa özet',
      defaultValue: 'İki kayıt yan yana konduğunda tüm tablo netleşiyor.',
    },
  ],

  // 22. İki Oyunlu Canlı Kıyaslama (2 Medya)
  22: [
    {
      key: 'title',
      label: 'Ana Başlık',
      placeholder: 'Ör. Canlı Grafik & Performans Kıyaslaması',
      defaultValue: 'Hangisi Gerçekten Daha İyi?',
    },
    {
      key: 'game1Name',
      label: '1. Oyun Adı',
      placeholder: 'Ör. CYBER RUN',
      defaultValue: 'CYBER RUN',
      halfWidth: true,
    },
    {
      key: 'game1Score',
      label: '1. Oyun Skor / Etiket',
      placeholder: 'Ör. 118 FPS • ULTRA',
      defaultValue: '118 FPS • ULTRA',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'game2Name',
      label: '2. Oyun Adı',
      placeholder: 'Ör. NEON DRIFT',
      defaultValue: 'NEON DRIFT',
      halfWidth: true,
    },
    {
      key: 'game2Score',
      label: '2. Oyun Skor / Etiket',
      placeholder: 'Ör. 144 FPS • ULTRA',
      defaultValue: '144 FPS • ULTRA',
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
      label: 'Alt Kazanan / Not Satırı',
      placeholder: 'Ör. Kazanan: Akıcılık farkıyla 2. oyun!',
      defaultValue: 'Akıcılık ve netlik farkıyla kazananı sen seç!',
    },
  ],

  // 23. 3'lü Vitrin Galerisi (3 Medya)
  23: [
    {
      key: 'title',
      label: 'Üst Başlık',
      placeholder: 'Ör. Yeni Güncelleme Vitrini',
      defaultValue: 'Yeni Güncelleme Vitrini',
    },
    {
      key: 'mainLabel',
      label: 'Ana Medya Etiketi',
      placeholder: 'Ör. ÖNE ÇIKAN SAHNE',
      defaultValue: 'ÖNE ÇIKAN SAHNE',
      mono: true,
    },
    {
      key: 'info1',
      label: 'Alt Bilgi Kutusu 1',
      placeholder: 'Ör. Yeni Harita & Işıklandırma',
      defaultValue: 'Yeni Harita & Işıklandırma',
      halfWidth: true,
    },
    {
      key: 'info2',
      label: 'Alt Bilgi Kutusu 2',
      placeholder: 'Ör. %30 Daha Yüksek Akıcılık',
      defaultValue: '%30 Daha Yüksek Akıcılık',
      halfWidth: true,
    },
  ],

  // 24. 4'lü Turnuva / En İyi Anlar Ekranı (4 Medya)
  24: [
    {
      key: 'title',
      label: 'Üst Başlık',
      placeholder: 'Ör. Turnuvanın En İyi 4 Anı',
      defaultValue: 'Turnuvanın En İyi 4 Anı',
    },
    {
      key: 'box1Label',
      label: 'Kutu 1 Etiketi',
      placeholder: 'Ör. 01 • AÇILIŞ',
      defaultValue: '01 • AÇILIŞ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'box2Label',
      label: 'Kutu 2 Etiketi',
      placeholder: 'Ör. 02 • HAMLE',
      defaultValue: '02 • HAMLE',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'box3Label',
      label: 'Kutu 3 Etiketi',
      placeholder: 'Ör. 03 • GERİ DÖNÜŞ',
      defaultValue: '03 • GERİ DÖNÜŞ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'box4Label',
      label: 'Kutu 4 Etiketi',
      placeholder: 'Ör. 04 • FİNAL',
      defaultValue: '04 • FİNAL',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'subtitle',
      label: 'Alt Ortak Yorum / Özet Bandı',
      placeholder: 'Ör. Senin favori anın hangisiydi? Yorumlarda yaz!',
      defaultValue: 'Senin favori anın hangisiydi? Yorumlarda numarasını yaz!',
    },
  ],

  // 25. Canlı Yayın / Twitch Tarzı Çerçeve (2 Medya)
  25: [
    {
      key: 'liveBadge',
      label: 'Durum Etiketi',
      placeholder: 'Ör. CANLI',
      defaultValue: 'CANLI',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'channelName',
      label: 'Kanal Adı',
      placeholder: 'Ör. @WEROPLAY',
      defaultValue: '@WEROPLAY',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'title',
      label: 'Üst Yayın Başlığı',
      placeholder: 'Ör. Dereceli Tırmanış • Final Serisi',
      defaultValue: 'Dereceli Tırmanış • Final Serisi',
    },
    {
      key: 'subtitle',
      label: 'Alt Kısa Mesaj',
      placeholder: 'Ör. Sohbete katıl, sonraki maçı sen seç!',
      defaultValue: 'Sohbete katıl, sonraki haritayı birlikte seçelim!',
    },
  ],

  // 26. Haber Stüdyosu Yayını (1 Medya)
  26: [
    {
      key: 'newsCat',
      label: 'Sol Üst Kategori Rozeti',
      placeholder: 'Ör. SON DAKİKA',
      defaultValue: 'SON DAKİKA',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'newsTime',
      label: 'Sağ Üst Tarih / Saat Etiketi',
      placeholder: 'Ör. 28 ARALIK • 21:30',
      defaultValue: '28 ARALIK • 21:30',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'title',
      label: 'Ana Manşet',
      placeholder: 'Ana haber manşetini yazın',
      defaultValue: 'Yeni Büyük Güncelleme İlk Kez Gösterildi',
    },
    {
      key: 'subtitle',
      label: 'Alt Açıklama Satırı',
      placeholder: 'Manşeti destekleyen kısa satır',
      defaultValue: 'Oynanış görüntüleri ve ilk izlenimler stüdyomuzda.',
    },
    {
      key: 'newsTicker',
      label: 'En Alt Kayan Şerit Yazısı',
      placeholder: 'Alt haber bandında akacak metin',
      defaultValue: 'Güncelleme tüm platformlarda yayında  •  Yeni mod test edildi  •  Detaylar birazdan',
      multiline: true,
    },
  ],

  // 27. Mobil İnceleme Masası (3 Medya)
  27: [
    {
      key: 'title',
      label: 'Üst İnceleme Başlığı',
      placeholder: 'Ör. Mobil Oyun İncelemesi',
      defaultValue: 'Mobil Oyun İncelemesi',
    },
    {
      key: 'card1Label',
      label: 'Kart 1 Etiketi',
      placeholder: 'Ör. MENÜ',
      defaultValue: 'MENÜ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'card2Label',
      label: 'Kart 2 Etiketi',
      placeholder: 'Ör. OYNANIŞ',
      defaultValue: 'OYNANIŞ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'card3Label',
      label: 'Kart 3 Etiketi',
      placeholder: 'Ör. SONUÇ',
      defaultValue: 'SONUÇ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'scoreBadge',
      label: 'Puan Rozeti',
      placeholder: 'Ör. 9/10',
      defaultValue: '9/10',
      mono: true,
      halfWidth: true,
    },
  ],

  // 28. Önce → Süreç → Sonuç Üçlüsü (3 Medya)
  28: [
    {
      key: 'title',
      label: 'Ana Başlık',
      placeholder: 'Ör. Dönüşümün 3 Aşaması',
      defaultValue: 'Dönüşümün 3 Aşaması',
    },
    {
      key: 'step1Label',
      label: '1. Aşama Etiketi',
      placeholder: 'Ör. ÖNCE',
      defaultValue: 'ÖNCE',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'step1Note',
      label: '1. Aşama Notu',
      placeholder: 'Kısa açıklama',
      defaultValue: 'İlk ham fikir',
      halfWidth: true,
    },
    {
      key: 'step2Label',
      label: '2. Aşama Etiketi',
      placeholder: 'Ör. SÜREÇ',
      defaultValue: 'SÜREÇ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'step2Note',
      label: '2. Aşama Notu',
      placeholder: 'Kısa açıklama',
      defaultValue: 'Ayar & testler',
      halfWidth: true,
    },
    {
      key: 'step3Label',
      label: '3. Aşama Etiketi',
      placeholder: 'Ör. SONUÇ',
      defaultValue: 'SONUÇ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'step3Note',
      label: '3. Aşama Notu',
      placeholder: 'Kısa açıklama',
      defaultValue: 'Final görünüm',
      halfWidth: true,
    },
  ],

  // 29. Eğitim / Adım Kartı + Ekran (1 Medya)
  29: [
    {
      key: 'stepBadge',
      label: 'Adım Rozeti',
      placeholder: 'Ör. ADIM 01',
      defaultValue: 'ADIM 01',
      mono: true,
    },
    {
      key: 'title',
      label: 'Adım Başlığı',
      placeholder: 'Ör. Temel Ayarları Yap',
      defaultValue: 'Temel Ayarları Hızlıca Yap',
    },
    {
      key: 'subtitle',
      label: 'Kısa Açıklama',
      placeholder: 'Adım hakkında kısa bilgi',
      defaultValue: 'Önce sağ üst menüden aşağıdaki iki seçeneği aç:',
      multiline: true,
    },
    {
      key: 'bullet1',
      label: 'Madde 1 Notu',
      placeholder: 'İlk madde',
      defaultValue: 'Yüksek kalite önizlemeyi etkinleştir',
      halfWidth: true,
    },
    {
      key: 'bullet2',
      label: 'Madde 2 Notu',
      placeholder: 'İkinci madde',
      defaultValue: 'Otomatik kaydetme seçeneğini aç',
      halfWidth: true,
    },
    {
      key: 'tipLine',
      label: 'Alt İpucu Satırı',
      placeholder: 'Ör. İPUCU: Ctrl+S ile hızlıca kaydedebilirsin',
      defaultValue: 'İPUCU: Bu ayar tüm yeni projelerde otomatik korunur.',
      mono: true,
    },
  ],

  // 30. Sosyal Medya Gönderi Kartı (1 Medya)
  30: [
    {
      key: 'profileName',
      label: 'Profil Adı',
      placeholder: 'Ör. Wero Studio',
      defaultValue: 'Wero Studio',
      halfWidth: true,
    },
    {
      key: 'profileHandle',
      label: 'Kullanıcı Etiketi (@...)',
      placeholder: 'Ör. @werostudio',
      defaultValue: '@werostudio',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'title',
      label: 'Gönderi Metni',
      placeholder: 'Gönderi açıklamasını yazın',
      defaultValue: 'Yeni sahne paketinden ilk kare! Hangi tasarım en çok hoşunuza gitti?',
      multiline: true,
    },
    {
      key: 'postDate',
      label: 'Tarih / Etiket',
      placeholder: 'Ör. 28 Ara • 14:20',
      defaultValue: '28 Ara • 14:20',
      mono: true,
    },
    {
      key: 'metric1',
      label: 'Sayaç Kutusu 1 (Beğeni vb.)',
      placeholder: 'Ör. ♥ 14.2K',
      defaultValue: '♥ 14.2K',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'metric2',
      label: 'Sayaç Kutusu 2 (Yorum vb.)',
      placeholder: 'Ör. 💬 1.4K',
      defaultValue: '💬 1.4K',
      mono: true,
      halfWidth: true,
    },
  ],

  // 31. Çift Telefon Ekranı Kıyaslaması (2 Medya)
  31: [
    {
      key: 'title',
      label: 'Üst Başlık',
      placeholder: 'Ör. Mobil Arayüz Kıyaslaması',
      defaultValue: 'Mobil Arayüz Kıyaslaması',
    },
    {
      key: 'leftTopLabel',
      label: 'Sol Telefon Üst Etiketi',
      placeholder: 'Ör. ESKİ SÜRÜM',
      defaultValue: 'ESKİ SÜRÜM',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'rightTopLabel',
      label: 'Sağ Telefon Üst Etiketi',
      placeholder: 'Ör. YENİ SÜRÜM',
      defaultValue: 'YENİ SÜRÜM',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'leftBottomNote',
      label: 'Sol Telefon Alt Notu',
      placeholder: 'Sol telefon için kısa not',
      defaultValue: 'Daha yavaş geçişler',
      halfWidth: true,
    },
    {
      key: 'rightBottomNote',
      label: 'Sağ Telefon Alt Notu',
      placeholder: 'Sağ telefon için kısa not',
      defaultValue: 'Anında tepki & akıcılık',
      halfWidth: true,
    },
    {
      key: 'midBadge',
      label: 'Orta Karşılaştırma Rozeti',
      placeholder: 'Ör. VS',
      defaultValue: 'VS',
      mono: true,
    },
  ],

  // 32. Dergi / Makale Sayfası (2 Medya)
  32: [
    {
      key: 'pageTag',
      label: 'Sayfa / Bölüm Etiketi',
      placeholder: 'Ör. SAYFA 04 • ÖZEL ANALİZ',
      defaultValue: 'SAYFA 04 • ÖZEL ANALİZ',
      mono: true,
    },
    {
      key: 'title',
      label: 'Büyük Başlık',
      placeholder: 'Editorial sayfa başlığı',
      defaultValue: 'Modern Tasarımın Yeni Kuralları',
      multiline: true,
    },
    {
      key: 'intro',
      label: 'Kısa Giriş Paragrafı',
      placeholder: 'Kısa giriş yazısı',
      defaultValue: 'Sade hiyerarşi, güçlü kontrast ve akıcı sahne ritmi izleyiciyi ilk saniyede yakalar.',
      multiline: true,
    },
    {
      key: 'detailTitle',
      label: 'Alt Detay Başlığı',
      placeholder: 'Ör. Detay İnceleme',
      defaultValue: 'Detay İnceleme',
      halfWidth: true,
    },
    {
      key: 'sideNote',
      label: 'Kenar Notu',
      placeholder: 'Ör. NOT: 60 FPS akış önerilir.',
      defaultValue: 'NOT: Orijinal görüntü oranı korundu.',
      mono: true,
      halfWidth: true,
    },
  ],

  // 33. Top 4 Hızlı Özet Vitrini (4 Medya)
  33: [
    {
      key: 'title',
      label: 'Ana Başlık',
      placeholder: 'Ör. En İyi 4 Seçim',
      defaultValue: 'En İyi 4 Seçim',
    },
    {
      key: 'name1',
      label: '#1 Oyun / Konu Adı',
      placeholder: 'Ör. Cyber Drift',
      defaultValue: 'Cyber Drift',
      halfWidth: true,
    },
    {
      key: 'tag1',
      label: '#1 Puan / Özellik Etiketi',
      placeholder: 'Ör. 9.6 • EN İYİ',
      defaultValue: '9.6 • EN İYİ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'name2',
      label: '#2 Oyun / Konu Adı',
      placeholder: 'Ör. Nova Strike',
      defaultValue: 'Nova Strike',
      halfWidth: true,
    },
    {
      key: 'tag2',
      label: '#2 Puan / Özellik Etiketi',
      placeholder: 'Ör. 9.1 • HIZLI',
      defaultValue: '9.1 • HIZLI',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'name3',
      label: '#3 Oyun / Konu Adı',
      placeholder: 'Ör. Pixel Farm',
      defaultValue: 'Pixel Farm',
      halfWidth: true,
    },
    {
      key: 'tag3',
      label: '#3 Puan / Özellik Etiketi',
      placeholder: 'Ör. 8.8 • RAHAT',
      defaultValue: '8.8 • RAHAT',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'name4',
      label: '#4 Oyun / Konu Adı',
      placeholder: 'Ör. Orbit Quest',
      defaultValue: 'Orbit Quest',
      halfWidth: true,
    },
    {
      key: 'tag4',
      label: '#4 Puan / Özellik Etiketi',
      placeholder: 'Ör. 8.5 • YENİ',
      defaultValue: '8.5 • YENİ',
      mono: true,
      halfWidth: true,
    },
  ],

  // 34. Soru – Cevap & Kanıt Ekranı (1 Medya)
  34: [
    {
      key: 'qTag',
      label: 'Soru Etiketi',
      placeholder: 'Ör. İZLEYİCİ SORUSU',
      defaultValue: 'İZLEYİCİ SORUSU',
      mono: true,
    },
    {
      key: 'qText',
      label: 'Soru Metni',
      placeholder: 'Soruyu buraya yazın',
      defaultValue: 'Bu ayarı açınca görüntü kalitesi bozuluyor mu?',
      multiline: true,
    },
    {
      key: 'ansTitle',
      label: 'Kısa Cevap Başlığı',
      placeholder: 'Ör. NET CEVAP: HAYIR',
      defaultValue: 'NET CEVAP: HAYIR',
      mono: true,
    },
    {
      key: 'subtitle',
      label: 'Cevap Açıklaması',
      placeholder: 'Kısa cevap açıklaması',
      defaultValue: 'Aşağıdaki orijinal kayıtta netlik farkını doğrudan görebilirsin.',
      multiline: true,
    },
  ],

  // 35. Bölüm Özeti & Sonraki Hedef (2 Medya)
  35: [
    {
      key: 'title',
      label: 'Üst Bölüm Başlığı',
      placeholder: 'Ör. Bölüm 03 • Özet ve Sıradaki Adım',
      defaultValue: 'Bölüm 03 • Özet ve Sıradaki Adım',
    },
    {
      key: 'doneBadge',
      label: 'Sol Rozet ("Tamamlandı")',
      placeholder: 'Ör. ✓ TAMAMLANDI',
      defaultValue: '✓ TAMAMLANDI',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'nextBadge',
      label: 'Sağ Rozet ("Sıradaki")',
      placeholder: 'Ör. → SIRADAKİ',
      defaultValue: '→ SIRADAKİ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'doneNote',
      label: 'Sol Not',
      placeholder: 'Tamamlanan an hakkında kısa not',
      defaultValue: 'İlk görev eksiksiz bitirildi',
      halfWidth: true,
    },
    {
      key: 'nextNote',
      label: 'Sağ Not',
      placeholder: 'Sıradaki hedef hakkında kısa not',
      defaultValue: 'Şimdi final bölümüne geçiyoruz',
      halfWidth: true,
    },
  ],

  // 36. Tepki Penceresi + 2 Detay Kartı (3 Medya)
  36: [
    {
      key: 'title',
      label: 'Büyük Başlık',
      placeholder: 'Ör. İşte O Anın Tüm Detayları',
      defaultValue: 'İşte O Anın Tüm Detayları',
    },
    {
      key: 'mainTag',
      label: 'Ana Klip Etiketi',
      placeholder: 'Ör. ANA KLİP • 01:42',
      defaultValue: 'ANA KLİP • 01:42',
      mono: true,
    },
    {
      key: 'badge1',
      label: 'Küçük Rozet 1',
      placeholder: 'Ör. DETAY #1 • TEPKİ',
      defaultValue: 'DETAY #1 • TEPKİ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'badge2',
      label: 'Küçük Rozet 2',
      placeholder: 'Ör. DETAY #2 • SONUÇ',
      defaultValue: 'DETAY #2 • SONUÇ',
      mono: true,
      halfWidth: true,
    },
  ],

  // 37. Sinemaskop Şerit + Bilgi Paneli (1 Medya)
  37: [
    {
      key: 'chapTag',
      label: 'Üst Köşe Bölüm Etiketi',
      placeholder: 'Ör. BÖLÜM 04',
      defaultValue: 'BÖLÜM 04',
      mono: true,
    },
    {
      key: 'lLabel',
      label: 'Sol Etiket',
      placeholder: 'Ör. SÜRE',
      defaultValue: 'SÜRE',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'lVal',
      label: 'Sol Değer',
      placeholder: 'Ör. 08:24',
      defaultValue: '08:24',
      halfWidth: true,
    },
    {
      key: 'mLabel',
      label: 'Orta Etiket',
      placeholder: 'Ör. KALİTE',
      defaultValue: 'KALİTE',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'mVal',
      label: 'Orta Değer',
      placeholder: 'Ör. 4K 60 FPS',
      defaultValue: '4K 60 FPS',
      halfWidth: true,
    },
    {
      key: 'rLabel',
      label: 'Sağ Etiket',
      placeholder: 'Ör. DURUM',
      defaultValue: 'DURUM',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'rVal',
      label: 'Sağ Değer',
      placeholder: 'Ör. YAYINDA',
      defaultValue: 'YAYINDA',
      halfWidth: true,
    },
  ],

  // 38. Yama / Güncelleme İnceleme Ekranı (2 Medya)
  38: [
    {
      key: 'title',
      label: 'Üst Yama / Sürüm Başlığı',
      placeholder: 'Ör. Güncelleme v2.4 İncelemesi',
      defaultValue: 'Güncelleme v2.4 Karşılaştırması',
    },
    {
      key: 'oldLabel',
      label: 'Sol Etiket ("Eski Hal")',
      placeholder: 'Ör. ESKİ HAL',
      defaultValue: 'ESKİ HAL',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'newLabel',
      label: 'Sağ Etiket ("Yeni Hal")',
      placeholder: 'Ör. YENİ HAL',
      defaultValue: 'YENİ HAL',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'oldDesc',
      label: 'Sol Kısa Açıklama',
      placeholder: 'Önceki sürümdeki durum',
      defaultValue: 'Daha koyu ışık ve düşük kontrast',
      halfWidth: true,
    },
    {
      key: 'newDesc',
      label: 'Sağ Kısa Açıklama',
      placeholder: 'Yeni sürümdeki iyileşme',
      defaultValue: 'Yenilenen gölge ve net detaylar',
      halfWidth: true,
    },
    {
      key: 'subtitle',
      label: 'Alt "Ne Değişti?" Özet Bandı',
      placeholder: 'Özet bilgi satırı',
      defaultValue: 'NE DEĞİŞTİ? Aydınlatma motoru tamamen yenilendi.',
    },
  ],

  // 39. 3'lü Hareketli Albüm Masası (3 Medya)
  39: [
    {
      key: 'title',
      label: 'Üst Başlık',
      placeholder: 'Ör. Unutulmaz 3 Kare',
      defaultValue: 'Unutulmaz 3 Kare',
    },
    {
      key: 'cap1',
      label: 'Kart 1 Kısa Etiket',
      placeholder: 'Ör. İlk gün hatırası',
      defaultValue: 'İlk gün hatırası',
      halfWidth: true,
    },
    {
      key: 'cap2',
      label: 'Kart 2 Kısa Etiket',
      placeholder: 'Ör. En iyi ekip anı',
      defaultValue: 'En iyi ekip anı',
      halfWidth: true,
    },
    {
      key: 'cap3',
      label: 'Kart 3 Kısa Etiket',
      placeholder: 'Ör. Büyük final günü',
      defaultValue: 'Büyük final günü',
      halfWidth: true,
    },
    {
      key: 'datePlace',
      label: 'Ortak Tarih / Yer Notu',
      placeholder: 'Ör. ARALIK 2026 • İSTANBUL',
      defaultValue: 'ARALIK 2026 • İSTANBUL',
      mono: true,
      halfWidth: true,
    },
  ],

  // 40. Büyük Final Kolajı (4 Medya + Merkez Başlık)
  40: [
    {
      key: 'title',
      label: 'Merkez Ana Başlık',
      placeholder: 'Ör. Büyük Final',
      defaultValue: 'Büyük Final',
    },
    {
      key: 'subtitle',
      label: 'Kısa Alt Yazı',
      placeholder: 'Ör. Tüm sezonun en özel anları tek karede',
      defaultValue: 'Tüm sezonun en özel anları tek karede',
    },
    {
      key: 'channelTag',
      label: 'Kanal Adı / Etiketi',
      placeholder: 'Ör. @WEROSTUDIO',
      defaultValue: '@WEROSTUDIO',
      mono: true,
    },
  ],
};

export function isMultiFieldMediaTemplate(templateId: number): boolean {
  return Boolean(MEDIA_MULTI_FIELD_SCHEMAS[templateId]);
}

export function getMediaTemplateFields(templateId: number): MediaTemplateFieldDef[] {
  return MEDIA_MULTI_FIELD_SCHEMAS[templateId] ?? [];
}

export function getMediaFieldValue(scene: MediaScene, key: MediaFieldKey): string {
  const schema = MEDIA_MULTI_FIELD_SCHEMAS[scene.templateId || 1];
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

export function setMediaFieldValue(
  scene: MediaScene,
  key: MediaFieldKey,
  value: string
): MediaScene {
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

export function hydrateMediaSceneDefaults(scene: MediaScene, templateId: number): MediaScene {
  const schema = MEDIA_MULTI_FIELD_SCHEMAS[templateId];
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
