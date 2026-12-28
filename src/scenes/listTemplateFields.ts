import { ListScene } from '../types';

export type ListFieldKey = string;

export interface ListTemplateFieldDef {
  key: ListFieldKey;
  label: string;
  placeholder: string;
  defaultValue: string;
  multiline?: boolean;
  mono?: boolean;
  halfWidth?: boolean;
}

/**
 * Multi-field schemas exclusively for Madde / Sıralama / Liste templates 21–30.
 * Templates 1–20 continue using their original title/subtitle/items[] fields unchanged.
 */
export const LIST_MULTI_FIELD_SCHEMAS: Record<number, ListTemplateFieldDef[]> = {
  // 21. Detaylı Top 5 Podyum Listesi
  21: [
    {
      key: 'title',
      label: 'Üst Başlık',
      placeholder: 'Ör. 2026’nın En İyi 5 Oyunu',
      defaultValue: '2026’nın En İyi 5 Oyunu',
    },
    {
      key: 'r1Tag',
      label: '1. Sıra Etiketi',
      placeholder: '#1',
      defaultValue: '#1',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'r1Score',
      label: '1. Puan / Etiket',
      placeholder: '9.6',
      defaultValue: '9.6 / 10',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'r1Name',
      label: '1. İsim',
      placeholder: 'Başlık / İsim',
      defaultValue: 'Cyber Horizon',
    },
    {
      key: 'r1Desc',
      label: '1. Kısa Neden / Açıklama',
      placeholder: 'Neden 1. sırada?',
      defaultValue: 'Akıcı dövüş mekaniği, güçlü sanat tasarımı ve sıfır takılma.',
    },
    {
      key: 'r2Tag',
      label: '2. Sıra Etiketi',
      placeholder: '#2',
      defaultValue: '#2',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'r2Score',
      label: '2. Puan / Etiket',
      placeholder: '9.2',
      defaultValue: '9.2 / 10',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'r2Name',
      label: '2. İsim',
      placeholder: 'Başlık / İsim',
      defaultValue: 'Atlas Drift',
    },
    {
      key: 'r2Desc',
      label: '2. Kısa Neden / Açıklama',
      placeholder: 'Kısa neden',
      defaultValue: 'Yarış fiziklerinde sınıf atlayan kontrol hissi ve zengin harita.',
    },
    {
      key: 'r3Tag',
      label: '3. Sıra Etiketi',
      placeholder: '#3',
      defaultValue: '#3',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'r3Score',
      label: '3. Puan / Etiket',
      placeholder: '8.9',
      defaultValue: '8.9 / 10',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'r3Name',
      label: '3. İsim',
      placeholder: 'Başlık / İsim',
      defaultValue: 'Kuzey Gölgeleri',
    },
    {
      key: 'r3Desc',
      label: '3. Kısa Neden / Açıklama',
      placeholder: 'Kısa neden',
      defaultValue: 'Atmosferik ses tasarımı ve gerilim dolu keşif kurgusu.',
    },
    {
      key: 'r4Tag',
      label: '4. Sıra Etiketi',
      placeholder: '#4',
      defaultValue: '#4',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'r4Score',
      label: '4. Puan / Etiket',
      placeholder: '8.5',
      defaultValue: '8.5 / 10',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'r4Name',
      label: '4. İsim',
      placeholder: 'Başlık / İsim',
      defaultValue: 'Vadi Kronikleri',
    },
    {
      key: 'r4Desc',
      label: '4. Kısa Neden / Açıklama',
      placeholder: 'Kısa neden',
      defaultValue: 'Arkadaşlarla oynaması aşırı keyifli kooperatif görevler.',
    },
    {
      key: 'r5Tag',
      label: '5. Sıra Etiketi',
      placeholder: '#5',
      defaultValue: '#5',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'r5Score',
      label: '5. Puan / Etiket',
      placeholder: '8.2',
      defaultValue: '8.2 / 10',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'r5Name',
      label: '5. İsim',
      placeholder: 'Başlık / İsim',
      defaultValue: 'Pixel Arena X',
    },
    {
      key: 'r5Desc',
      label: '5. Kısa Neden / Açıklama',
      placeholder: 'Kısa neden',
      defaultValue: 'Kısa maç süresiyle mobilde bağımlılık yapan rekabet.',
    },
  ],

  // 22. Genişletilmiş Tier List Panosu
  22: [
    {
      key: 'title',
      label: 'Üst Başlık',
      placeholder: 'Ör. En İyi Silahlar Tier List',
      defaultValue: 'Silah & Ekipman Tier List',
    },
    {
      key: 'subtitle',
      label: 'Alt Not',
      placeholder: 'Kısa değerlendirme notu',
      defaultValue: 'Güncel sezon dengesine ve turnuva verilerine göre hazırlanmıştır.',
    },
    {
      key: 'sLabel',
      label: 'S Seviye Etiketi',
      placeholder: 'S',
      defaultValue: 'S',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'sText',
      label: 'S Seviye İçeriği',
      placeholder: 'Ör. Zirve tercihler...',
      defaultValue: 'Valkyrie Rifle • Hayalet Dürbün • Nova Kılıç',
      halfWidth: true,
    },
    {
      key: 'aLabel',
      label: 'A Seviye Etiketi',
      placeholder: 'A',
      defaultValue: 'A',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'aText',
      label: 'A Seviye İçeriği',
      placeholder: 'Ör. Çok güçlü seçenekler...',
      defaultValue: 'Kızıl SMG • Akrep Tabanca • Titan Zırh',
      halfWidth: true,
    },
    {
      key: 'bLabel',
      label: 'B Seviye Etiketi',
      placeholder: 'B',
      defaultValue: 'B',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'bText',
      label: 'B Seviye İçeriği',
      placeholder: 'Ör. Dengeli seçimler...',
      defaultValue: 'Avcı Yayı • Demir Kalkan • Taktik Bıçak',
      halfWidth: true,
    },
    {
      key: 'cLabel',
      label: 'C Seviye Etiketi',
      placeholder: 'C',
      defaultValue: 'C',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'cText',
      label: 'C Seviye İçeriği',
      placeholder: 'Ör. Durumsal seçimler...',
      defaultValue: 'Hafif Pompalı • Eski Tüfek • Kısa Mızrak',
      halfWidth: true,
    },
    {
      key: 'dLabel',
      label: 'D Seviye Etiketi',
      placeholder: 'D',
      defaultValue: 'D',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'dText',
      label: 'D Seviye İçeriği',
      placeholder: 'Ör. Önerilmeyenler...',
      defaultValue: 'Başlangıç Tabancası • Kırık Sopa',
      halfWidth: true,
    },
  ],

  // 23. Kurulum Rehberi Akışı (4 Adım)
  23: [
    {
      key: 'title',
      label: 'Üst Başlık',
      placeholder: 'Ör. 5 Dakikada Kurulum Rehberi',
      defaultValue: 'Hızlı Kurulum Rehberi',
    },
    {
      key: 'reqBadge',
      label: 'Gereksinimler Etiketi',
      placeholder: 'Ör. GEREKSİNİM: 4 GB BOŞ ALAN',
      defaultValue: 'GEREKSİNİM: 4 GB BOŞ ALAN • ANDROID 10+',
      mono: true,
    },
    {
      key: 's1Title',
      label: '1. Adım Başlığı',
      placeholder: 'Ör. Dosyayı İndir',
      defaultValue: 'Resmi Paketi İndir',
      halfWidth: true,
    },
    {
      key: 's1Meta',
      label: '1. Süre / Zorluk',
      placeholder: 'Ör. 1 DK • KOLAY',
      defaultValue: '1 DK • KOLAY',
      mono: true,
      halfWidth: true,
    },
    {
      key: 's1Desc',
      label: '1. Adım Açıklaması',
      placeholder: 'Kısa açıklama',
      defaultValue: 'Güvenilir kaynaktan en güncel sürüm dosyasını cihazına kaydet.',
    },
    {
      key: 's2Title',
      label: '2. Adım Başlığı',
      placeholder: 'Ör. İzinleri Aç',
      defaultValue: 'Kurulum İznini Ver',
      halfWidth: true,
    },
    {
      key: 's2Meta',
      label: '2. Süre / Zorluk',
      placeholder: 'Ör. 30 SN • KOLAY',
      defaultValue: '30 SN • KOLAY',
      mono: true,
      halfWidth: true,
    },
    {
      key: 's2Desc',
      label: '2. Adım Açıklaması',
      placeholder: 'Kısa açıklama',
      defaultValue: 'Ayarlar bölümünden dosya yöneticisi için yükleme iznini aktifleştir.',
    },
    {
      key: 's3Title',
      label: '3. Adım Başlığı',
      placeholder: 'Ör. Kurulumu Başlat',
      defaultValue: 'Paketi Yükle ve Aç',
      halfWidth: true,
    },
    {
      key: 's3Meta',
      label: '3. Süre / Zorluk',
      placeholder: 'Ör. 2 DK • ORTA',
      defaultValue: '2 DK • ORTA',
      mono: true,
      halfWidth: true,
    },
    {
      key: 's3Desc',
      label: '3. Adım Açıklaması',
      placeholder: 'Kısa açıklama',
      defaultValue: 'Yükleme bitene kadar ekranı kapatma ve ilk açılış dosyalarını bekle.',
    },
    {
      key: 's4Title',
      label: '4. Adım Başlığı',
      placeholder: 'Ör. Ayarları Optimize Et',
      defaultValue: 'Grafik Ayarlarını Seç',
      halfWidth: true,
    },
    {
      key: 's4Meta',
      label: '4. Süre / Zorluk',
      placeholder: 'Ör. 1 DK • KOLAY',
      defaultValue: '1 DK • KOLAY',
      mono: true,
      halfWidth: true,
    },
    {
      key: 's4Desc',
      label: '4. Adım Açıklaması',
      placeholder: 'Kısa açıklama',
      defaultValue: 'Sabit 60 FPS deneyimi için gölge kalitesini dengeli moda al.',
    },
  ],

  // 24. İkili Kıyaslama Listesi (Artı / Eksi Puanlı)
  24: [
    {
      key: 'title',
      label: 'Ana Başlık',
      placeholder: 'Ör. Yeni Güncelleme Değerlendirmesi',
      defaultValue: 'Artılar ve Eksiler',
    },
    {
      key: 'proHead',
      label: 'Artı Sütunu Başlığı',
      placeholder: 'Ör. ÖNE ÇIKANLAR',
      defaultValue: 'Öne Çıkanlar',
      halfWidth: true,
    },
    {
      key: 'conHead',
      label: 'Eksi Sütunu Başlığı',
      placeholder: 'Ör. EKSİLER',
      defaultValue: 'Eksiler',
      halfWidth: true,
    },
    {
      key: 'pro1',
      label: '1. Artı Madde',
      placeholder: 'Güçlü yön 1',
      defaultValue: 'Sabit 60 FPS performans artışı ve daha az ısınma',
      halfWidth: true,
    },
    {
      key: 'con1',
      label: '1. Eksi Madde',
      placeholder: 'Zayıf yön 1',
      defaultValue: 'İlk kurulumda yüksek depolama alanı gereksinimi',
      halfWidth: true,
    },
    {
      key: 'pro2',
      label: '2. Artı Madde',
      placeholder: 'Güçlü yön 2',
      defaultValue: 'Sadeleştirilmiş menü ve tek tıkla hızlı geçişler',
      halfWidth: true,
    },
    {
      key: 'con2',
      label: '2. Eksi Madde',
      placeholder: 'Zayıf yön 2',
      defaultValue: 'Eski cihazlarda uzun açılış ve yükleme süresi',
      halfWidth: true,
    },
    {
      key: 'pro3',
      label: '3. Artı Madde',
      placeholder: 'Güçlü yön 3',
      defaultValue: 'Türkçe arayüz desteği ve düzenli aylık içerik',
      halfWidth: true,
    },
    {
      key: 'con3',
      label: '3. Eksi Madde',
      placeholder: 'Zayıf yön 3',
      defaultValue: 'Bazı kozmetik paketlerin fiyat dengesizliği',
      halfWidth: true,
    },
    {
      key: 'subtitle',
      label: 'Alt Özet Satırı',
      placeholder: 'Genel sonuç cümlesi',
      defaultValue: 'Özet: Artılar ağır basıyor; özellikle akıcılık arayanlar için kesinlikle değer.',
    },
  ],

  // 25. Kriter Bazlı İnceleme Karnesi
  25: [
    {
      key: 'title',
      label: 'Üst Başlık',
      placeholder: 'Ör. Detaylı İnceleme Karnesi',
      defaultValue: 'İnceleme Karnesi',
      halfWidth: true,
    },
    {
      key: 'subjectName',
      label: 'Konu / Ürün Adı',
      placeholder: 'Ör. Cyber Horizon',
      defaultValue: 'CYBER HORIZON',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'c1Name',
      label: '1. Kriter Adı',
      placeholder: 'Ör. Grafik & Atmosfer',
      defaultValue: 'Grafik & Atmosfer',
      halfWidth: true,
    },
    {
      key: 'c1Score',
      label: '1. Puan / Yüzde',
      placeholder: 'Ör. 9.4 / 10',
      defaultValue: '9.4 / 10',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'c1Note',
      label: '1. Kısa Yorum',
      placeholder: 'Kriter notu',
      defaultValue: 'Işıklandırma ve şehir detayları mobil standardın üzerinde.',
    },
    {
      key: 'c2Name',
      label: '2. Kriter Adı',
      placeholder: 'Ör. Oynanış & Kontrol',
      defaultValue: 'Oynanış & Kontrol',
      halfWidth: true,
    },
    {
      key: 'c2Score',
      label: '2. Puan / Yüzde',
      placeholder: 'Ör. 9.0 / 10',
      defaultValue: '9.0 / 10',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'c2Note',
      label: '2. Kısa Yorum',
      placeholder: 'Kriter notu',
      defaultValue: 'Hassas tepki süresi ve özelleştirilebilir tuş dizilimi.',
    },
    {
      key: 'c3Name',
      label: '3. Kriter Adı',
      placeholder: 'Ör. Performans / FPS',
      defaultValue: 'Performans / FPS',
      halfWidth: true,
    },
    {
      key: 'c3Score',
      label: '3. Puan / Yüzde',
      placeholder: 'Ör. 8.5 / 10',
      defaultValue: '8.5 / 10',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'c3Note',
      label: '3. Kısa Yorum',
      placeholder: 'Kriter notu',
      defaultValue: 'Orta segment cihazlarda dahi kararlı 60 FPS akışı.',
    },
    {
      key: 'c4Name',
      label: '4. Kriter Adı',
      placeholder: 'Ör. Ses & Müzik',
      defaultValue: 'Ses & Müzik',
      halfWidth: true,
    },
    {
      key: 'c4Score',
      label: '4. Puan / Yüzde',
      placeholder: 'Ör. 8.8 / 10',
      defaultValue: '8.8 / 10',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'c4Note',
      label: '4. Kısa Yorum',
      placeholder: 'Kriter notu',
      defaultValue: 'Dinamik efektler aksiyon temposunu çok iyi destekliyor.',
    },
    {
      key: 'avgLabel',
      label: 'Genel Skor Etiketi',
      placeholder: 'Ör. GENEL ORTALAMA',
      defaultValue: 'GENEL ORTALAMA',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'avgScore',
      label: 'Genel Ortalama Skor',
      placeholder: 'Ör. 8.9 / 10',
      defaultValue: '8.9 / 10',
      mono: true,
      halfWidth: true,
    },
  ],

  // 26. Geliştirilmiş İçindekiler / Zaman Damgası Tablosu
  26: [
    {
      key: 'title',
      label: 'Üst Başlık',
      placeholder: 'Ör. Video Bölümleri',
      defaultValue: 'Bölüm İçindekileri',
    },
    {
      key: 't1Time',
      label: '1. Zaman',
      placeholder: '00:00',
      defaultValue: '00:00',
      mono: true,
      halfWidth: true,
    },
    {
      key: 't1Title',
      label: '1. Bölüm Adı',
      placeholder: 'Bölüm başlığı',
      defaultValue: 'Giriş & İlk İzlenim',
      halfWidth: true,
    },
    {
      key: 't1Note',
      label: '1. Kısa Merak Notu',
      placeholder: 'Bu bölümde ne var?',
      defaultValue: 'Beklentileri karşıladı mı? İlk 30 saniyede özet.',
    },
    {
      key: 't2Time',
      label: '2. Zaman',
      placeholder: '01:15',
      defaultValue: '01:15',
      mono: true,
      halfWidth: true,
    },
    {
      key: 't2Title',
      label: '2. Bölüm Adı',
      placeholder: 'Bölüm başlığı',
      defaultValue: 'Kurulum ve Ayarlar',
      halfWidth: true,
    },
    {
      key: 't2Note',
      label: '2. Kısa Merak Notu',
      placeholder: 'Bu bölümde ne var?',
      defaultValue: 'En iyi akıcılığı veren gizli ayar kombinasyonu.',
    },
    {
      key: 't3Time',
      label: '3. Zaman',
      placeholder: '03:40',
      defaultValue: '03:40',
      mono: true,
      halfWidth: true,
    },
    {
      key: 't3Title',
      label: '3. Bölüm Adı',
      placeholder: 'Bölüm başlığı',
      defaultValue: 'Canlı Performans Testi',
      halfWidth: true,
    },
    {
      key: 't3Note',
      label: '3. Kısa Merak Notu',
      placeholder: 'Bu bölümde ne var?',
      defaultValue: 'Yoğun sahnelerde FPS ve pil tüketimi ölçümü.',
    },
    {
      key: 't4Time',
      label: '4. Zaman',
      placeholder: '06:20',
      defaultValue: '06:20',
      mono: true,
      halfWidth: true,
    },
    {
      key: 't4Title',
      label: '4. Bölüm Adı',
      placeholder: 'Bölüm başlığı',
      defaultValue: 'Büyük Hata ve Uyarı',
      halfWidth: true,
    },
    {
      key: 't4Note',
      label: '4. Kısa Merak Notu',
      placeholder: 'Bu bölümde ne var?',
      defaultValue: 'Çoğu oyuncunun fark etmediği kritik tuzak.',
    },
    {
      key: 't5Time',
      label: '5. Zaman',
      placeholder: '08:05',
      defaultValue: '08:05',
      mono: true,
      halfWidth: true,
    },
    {
      key: 't5Title',
      label: '5. Bölüm Adı',
      placeholder: 'Bölüm başlığı',
      defaultValue: 'Son Karar & Puan',
      halfWidth: true,
    },
    {
      key: 't5Note',
      label: '5. Kısa Merak Notu',
      placeholder: 'Bu bölümde ne var?',
      defaultValue: 'İndirmeye değer mi? Net final değerlendirmesi.',
    },
  ],

  // 27. Sık Sorulan Sorular (S.S.S.) Listesi
  27: [
    {
      key: 'title',
      label: 'Üst Başlık',
      placeholder: 'Ör. Sık Sorulan Sorular',
      defaultValue: 'Sık Sorulan Sorular',
    },
    {
      key: 'q1',
      label: '1. Soru',
      placeholder: 'Soru metni...',
      defaultValue: 'Ücretsiz sürümde tüm özellikler açık mı?',
    },
    {
      key: 'a1',
      label: '1. Cevap',
      placeholder: 'Kısa ve net cevap...',
      defaultValue: 'Temel modların tamamı ücretsizdir; yalnızca ek tema ve kozmetikler isteğe bağlıdır.',
      multiline: true,
    },
    {
      key: 'q2',
      label: '2. Soru',
      placeholder: 'Soru metni...',
      defaultValue: 'Eski telefonlarda kasma yapar mı?',
    },
    {
      key: 'a2',
      label: '2. Cevap',
      placeholder: 'Kısa ve net cevap...',
      defaultValue: 'Düşük grafik ön ayarı ve gölgeleri kapatma seçeneğiyle rahat çalışır.',
      multiline: true,
    },
    {
      key: 'q3',
      label: '3. Soru',
      placeholder: 'Soru metni...',
      defaultValue: 'İnternetsiz (çevrimdışı) oynanabiliyor mu?',
    },
    {
      key: 'a3',
      label: '3. Cevap',
      placeholder: 'Kısa ve net cevap...',
      defaultValue: 'Tek oyunculu hikaye bölümü çevrimdışı açılır; sıralama için bağlantı gerekir.',
      multiline: true,
    },
  ],

  // 28. Başarı / Görev Kontrol Panosu
  28: [
    {
      key: 'title',
      label: 'Üst Başlık',
      placeholder: 'Ör. Haftalık Görev Panosu',
      defaultValue: 'Görev Kontrol Panosu',
      halfWidth: true,
    },
    {
      key: 'progressTag',
      label: 'İlerleme Etiketi',
      placeholder: 'Ör. %50 TAMAMLANDI',
      defaultValue: '2 / 4 TAMAMLANDI',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'g1Name',
      label: '1. Görev Adı',
      placeholder: 'Görev başlığı',
      defaultValue: 'Senaryo & Kurgu Hazırlığı',
      halfWidth: true,
    },
    {
      key: 'g1Status',
      label: '1. Durum Etiketi',
      placeholder: 'Tamamlandı / Devam Ediyor / Bekliyor',
      defaultValue: 'Tamamlandı',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'g1Note',
      label: '1. Kısa Not',
      placeholder: 'Kısa açıklama',
      defaultValue: 'Ana başlıklar, geçişler ve kapanış çağrısı kilitlendi.',
    },
    {
      key: 'g2Name',
      label: '2. Görev Adı',
      placeholder: 'Görev başlığı',
      defaultValue: 'Ekran Kaydı & B-Roll',
      halfWidth: true,
    },
    {
      key: 'g2Status',
      label: '2. Durum Etiketi',
      placeholder: 'Tamamlandı / Devam Ediyor / Bekliyor',
      defaultValue: 'Tamamlandı',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'g2Note',
      label: '2. Kısa Not',
      placeholder: 'Kısa açıklama',
      defaultValue: '60 FPS oynanış ve menü klipleri hazırlandı.',
    },
    {
      key: 'g3Name',
      label: '3. Görev Adı',
      placeholder: 'Görev başlığı',
      defaultValue: 'Kurgu & Altyazı Senkronu',
      halfWidth: true,
    },
    {
      key: 'g3Status',
      label: '3. Durum Etiketi',
      placeholder: 'Tamamlandı / Devam Ediyor / Bekliyor',
      defaultValue: 'Devam Ediyor',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'g3Note',
      label: '3. Kısa Not',
      placeholder: 'Kısa açıklama',
      defaultValue: 'Ses seviyeleri ve vurgu animasyonları ince ayarlanıyor.',
    },
    {
      key: 'g4Name',
      label: '4. Görev Adı',
      placeholder: 'Görev başlığı',
      defaultValue: 'Kapak & Yayın Kontrolü',
      halfWidth: true,
    },
    {
      key: 'g4Status',
      label: '4. Durum Etiketi',
      placeholder: 'Tamamlandı / Devam Ediyor / Bekliyor',
      defaultValue: 'Bekliyor',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'g4Note',
      label: '4. Kısa Not',
      placeholder: 'Kısa açıklama',
      defaultValue: 'Küçük resim ve açıklama etiketleri yayın öncesi eklenecek.',
    },
  ],

  // 29. Kısa Sözlük / Terim Rehberi
  29: [
    {
      key: 'title',
      label: 'Üst Başlık',
      placeholder: 'Ör. 1 Dakikada Terim Rehberi',
      defaultValue: 'Kısa Terim Rehberi',
    },
    {
      key: 'd1Term',
      label: '1. Terim Adı',
      placeholder: 'Ör. FPS',
      defaultValue: 'FPS',
      halfWidth: true,
    },
    {
      key: 'd1Ex',
      label: '1. Örnek Etiket',
      placeholder: 'Ör. 60 FPS akıcı',
      defaultValue: 'ÖR: 60 FPS AKIŞ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'd1Def',
      label: '1. Sade Tanım',
      placeholder: 'Kısa ve anlaşılır tanım',
      defaultValue: 'Ekranda saniyede çizilen kare sayısı; arttıkça hareket daha akıcı görünür.',
    },
    {
      key: 'd2Term',
      label: '2. Terim Adı',
      placeholder: 'Ör. Ping',
      defaultValue: 'Ping (Gecikme)',
      halfWidth: true,
    },
    {
      key: 'd2Ex',
      label: '2. Örnek Etiket',
      placeholder: 'Ör. 25 ms ideal',
      defaultValue: 'ÖR: 25 MS İDEAL',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'd2Def',
      label: '2. Sade Tanım',
      placeholder: 'Kısa ve anlaşılır tanım',
      defaultValue: 'Cihazınla oyun sunucusu arasındaki veri gidiş-dönüş süresi.',
    },
    {
      key: 'd3Term',
      label: '3. Terim Adı',
      placeholder: 'Ör. Buff / Nerf',
      defaultValue: 'Buff & Nerf',
      halfWidth: true,
    },
    {
      key: 'd3Ex',
      label: '3. Örnek Etiket',
      placeholder: 'Ör. Hasar +%10',
      defaultValue: 'ÖR: HASAR +%10',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'd3Def',
      label: '3. Sade Tanım',
      placeholder: 'Kısa ve anlaşılır tanım',
      defaultValue: 'Yama notlarında bir karakterin veya silahın güçlendirilmesi ya da zayıflatılması.',
    },
    {
      key: 'd4Term',
      label: '4. Terim Adı',
      placeholder: 'Ör. Meta',
      defaultValue: 'Meta',
      halfWidth: true,
    },
    {
      key: 'd4Ex',
      label: '4. Örnek Etiket',
      placeholder: 'Ör. Sezon lideri',
      defaultValue: 'ÖR: SEZON LİDERİ',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'd4Def',
      label: '4. Sade Tanım',
      placeholder: 'Kısa ve anlaşılır tanım',
      defaultValue: 'Mevcut güncellemede kazanma oranı en yüksek olan taktik ve seçimler.',
    },
  ],

  // 30. Güncelleme Notları (Öncesi / Sonrası Satırları)
  30: [
    {
      key: 'title',
      label: 'Üst Başlık',
      placeholder: 'Ör. Güncelleme Notları',
      defaultValue: 'Güncelleme Notları',
      halfWidth: true,
    },
    {
      key: 'verTag',
      label: 'Sürüm / Tarih Etiketi',
      placeholder: 'Ör. v2.8 • NISAN 2026',
      defaultValue: 'v2.8 • YENİ SÜRÜM',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'u1Name',
      label: '1. Özellik Adı',
      placeholder: 'Ör. Ortalama Kare Hızı',
      defaultValue: 'Kare Hızı (FPS)',
    },
    {
      key: 'u1Old',
      label: '1. Eski Hal',
      placeholder: 'Ör. 45 FPS',
      defaultValue: '42–48 FPS',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'u1New',
      label: '1. Yeni Hal',
      placeholder: 'Ör. Sabit 60 FPS',
      defaultValue: 'Sabit 60 FPS',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'u2Name',
      label: '2. Özellik Adı',
      placeholder: 'Ör. Açılış Süresi',
      defaultValue: 'Uygulama Açılışı',
    },
    {
      key: 'u2Old',
      label: '2. Eski Hal',
      placeholder: 'Ör. 8.4 sn',
      defaultValue: '8.4 sn',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'u2New',
      label: '2. Yeni Hal',
      placeholder: 'Ör. 3.1 sn',
      defaultValue: '3.1 sn',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'u3Name',
      label: '3. Özellik Adı',
      placeholder: 'Ör. Pil Tüketimi',
      defaultValue: 'Saatlik Pil Tüketimi',
    },
    {
      key: 'u3Old',
      label: '3. Eski Hal',
      placeholder: 'Ör. %24 / saat',
      defaultValue: '%24 / saat',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'u3New',
      label: '3. Yeni Hal',
      placeholder: 'Ör. %15 / saat',
      defaultValue: '%15 / saat',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'u4Name',
      label: '4. Özellik Adı',
      placeholder: 'Ör. Paket Boyutu',
      defaultValue: 'İndirme Boyutu',
    },
    {
      key: 'u4Old',
      label: '4. Eski Hal',
      placeholder: 'Ör. 2.6 GB',
      defaultValue: '2.6 GB',
      mono: true,
      halfWidth: true,
    },
    {
      key: 'u4New',
      label: '4. Yeni Hal',
      placeholder: 'Ör. 1.8 GB',
      defaultValue: '1.8 GB',
      mono: true,
      halfWidth: true,
    },
  ],

  // 31. Haftalık / Günlük Yayın Takvimi Listesi
  31: [
    {
      key: 'title',
      label: 'Üst Başlık',
      placeholder: 'Ör. Haftalık Yayın Takvimi',
      defaultValue: 'Haftalık Yayın Takvimi',
    },
    { key: 'd1Day', label: '1. Gün Adı', placeholder: 'PZT', defaultValue: 'PAZARTESİ', mono: true, halfWidth: true },
    { key: 'd1Time', label: '1. Saat / Etiket', placeholder: '20:00', defaultValue: '20:00 • CANLI', mono: true, halfWidth: true },
    { key: 'd1Task', label: '1. İçerik / Görev Adı', placeholder: 'Ne yayınlanacak?', defaultValue: 'Haftanın Oyun Haberleri & Gündem' },
    { key: 'd2Day', label: '2. Gün Adı', placeholder: 'ÇAR', defaultValue: 'ÇARŞAMBA', mono: true, halfWidth: true },
    { key: 'd2Time', label: '2. Saat / Etiket', placeholder: '19:00', defaultValue: '19:00 • VİDEO', mono: true, halfWidth: true },
    { key: 'd2Task', label: '2. İçerik / Görev Adı', placeholder: 'Ne yayınlanacak?', defaultValue: 'Detaylı Kurulum & Performans Rehberi' },
    { key: 'd3Day', label: '3. Gün Adı', placeholder: 'PER', defaultValue: 'PERŞEMBE', mono: true, halfWidth: true },
    { key: 'd3Time', label: '3. Saat / Etiket', placeholder: '18:30', defaultValue: '18:30 • SHORTS', mono: true, halfWidth: true },
    { key: 'd3Task', label: '3. İçerik / Görev Adı', placeholder: 'Ne yayınlanacak?', defaultValue: '60 Saniyede Gizli İpuçları Serisi' },
    { key: 'd4Day', label: '4. Gün Adı', placeholder: 'CUM', defaultValue: 'CUMA', mono: true, halfWidth: true },
    { key: 'd4Time', label: '4. Saat / Etiket', placeholder: '21:00', defaultValue: '21:00 • İNCELEME', mono: true, halfWidth: true },
    { key: 'd4Task', label: '4. İçerik / Görev Adı', placeholder: 'Ne yayınlanacak?', defaultValue: 'Yeni Güncelleme İncelemesi & Puan' },
    { key: 'd5Day', label: '5. Gün Adı', placeholder: 'PAZ', defaultValue: 'PAZAR', mono: true, halfWidth: true },
    { key: 'd5Time', label: '5. Saat / Etiket', placeholder: '17:00', defaultValue: '17:00 • ÖZEL', mono: true, halfWidth: true },
    { key: 'd5Task', label: '5. İçerik / Görev Adı', placeholder: 'Ne yayınlanacak?', defaultValue: 'İzleyici Yorumları & Soru-Cevap' },
  ],

  // 32. En İyi 3 Seçim (Altın / Gümüş / Bronz)
  32: [
    {
      key: 'title',
      label: 'Ana Başlık',
      placeholder: 'Ör. En İyi 3 Seçim',
      defaultValue: 'Günün En İyi 3 Seçimi',
    },
    { key: 'm1Rank', label: '1. Sıra (Altın)', placeholder: '1. • ALTIN', defaultValue: '#1 ALTIN', mono: true, halfWidth: true },
    { key: 'm1Tag', label: '1. Puan / Fiyat Etiketi', placeholder: '9.8 / 10', defaultValue: '9.8 / 10', mono: true, halfWidth: true },
    { key: 'm1Name', label: '1. İsim', placeholder: 'Şampiyon seçim', defaultValue: 'Apex Pro X1', halfWidth: true },
    { key: 'm1Feat', label: '1. Öne Çıkan Özellik', placeholder: 'En güçlü yanı', defaultValue: 'Sınıfının en yüksek hızı ve sıfır gecikme tepkisi', halfWidth: true },
    { key: 'm2Rank', label: '2. Sıra (Gümüş)', placeholder: '2. • GÜMÜŞ', defaultValue: '#2 GÜMÜŞ', mono: true, halfWidth: true },
    { key: 'm2Tag', label: '2. Puan / Fiyat Etiketi', placeholder: '9.1 / 10', defaultValue: '9.1 / 10', mono: true, halfWidth: true },
    { key: 'm2Name', label: '2. İsim', placeholder: 'İkinci seçim', defaultValue: 'Nova Air S', halfWidth: true },
    { key: 'm2Feat', label: '2. Öne Çıkan Özellik', placeholder: 'En güçlü yanı', defaultValue: 'Hafif gövde ve fiyat/performans şampiyonu', halfWidth: true },
    { key: 'm3Rank', label: '3. Sıra (Bronz)', placeholder: '3. • BRONZ', defaultValue: '#3 BRONZ', mono: true, halfWidth: true },
    { key: 'm3Tag', label: '3. Puan / Fiyat Etiketi', placeholder: '8.7 / 10', defaultValue: '8.7 / 10', mono: true, halfWidth: true },
    { key: 'm3Name', label: '3. İsim', placeholder: 'Üçüncü seçim', defaultValue: 'Pulse Mini', halfWidth: true },
    { key: 'm3Feat', label: '3. Öne Çıkan Özellik', placeholder: 'En güçlü yanı', defaultValue: 'Başlangıç seviyesi için en sade ve ekonomik tercih', halfWidth: true },
  ],

  // 33. Eski vs Yeni Özellikler Tablosu
  33: [
    {
      key: 'title',
      label: 'Üst Başlık',
      placeholder: 'Ör. Eski vs Yeni Karşılaştırma',
      defaultValue: 'Eski vs Yeni Özellikler',
    },
    { key: 'leftHead', label: 'Sol Sütun Adı', placeholder: 'Ör. ESKİ SÜRÜM', defaultValue: 'ESKİ SÜRÜM', mono: true, halfWidth: true },
    { key: 'rightHead', label: 'Sağ Sütun Adı', placeholder: 'Ör. YENİ SÜRÜM', defaultValue: 'YENİ SÜRÜM', mono: true, halfWidth: true },
    { key: 'e1Title', label: '1. Satır Başlığı', placeholder: 'Ör. Yükleme Hızı', defaultValue: 'Açılış ve Yükleme' },
    { key: 'e1Left', label: '1. Sol Açıklama', placeholder: 'Eski durum', defaultValue: 'Uzun bekleme ve takılma', halfWidth: true },
    { key: 'e1Right', label: '1. Sağ Açıklama', placeholder: 'Yeni durum', defaultValue: '2 kat daha hızlı açılış', halfWidth: true },
    { key: 'e2Title', label: '2. Satır Başlığı', placeholder: 'Ör. Arayüz', defaultValue: 'Menü ve Gezinme' },
    { key: 'e2Left', label: '2. Sol Açıklama', placeholder: 'Eski durum', defaultValue: 'Karmaşık alt sekmeler', halfWidth: true },
    { key: 'e2Right', label: '2. Sağ Açıklama', placeholder: 'Yeni durum', defaultValue: 'Tek tıkla temiz erişim', halfWidth: true },
    { key: 'e3Title', label: '3. Satır Başlığı', placeholder: 'Ör. Performans', defaultValue: 'Grafik & Akıcılık' },
    { key: 'e3Left', label: '3. Sol Açıklama', placeholder: 'Eski durum', defaultValue: '45 FPS ve hızlı ısınma', halfWidth: true },
    { key: 'e3Right', label: '3. Sağ Açıklama', placeholder: 'Yeni durum', defaultValue: 'Sabit 60 FPS dengeli mod', halfWidth: true },
    { key: 'e4Title', label: '4. Satır Başlığı', placeholder: 'Ör. Pil', defaultValue: 'Pil Tüketimi' },
    { key: 'e4Left', label: '4. Sol Açıklama', placeholder: 'Eski durum', defaultValue: 'Saatte %24 düşüş', halfWidth: true },
    { key: 'e4Right', label: '4. Sağ Açıklama', placeholder: 'Yeni durum', defaultValue: 'Saatte %14 optimize', halfWidth: true },
  ],

  // 34. Hızlı Kontrol Listesi (Başlamadan Önce)
  34: [
    { key: 'title', label: 'Üst Başlık', placeholder: 'Ör. Başlamadan Önce Kontrol', defaultValue: 'Başlamadan Önce' },
    { key: 'subtitle', label: 'Kısa Alt Başlık', placeholder: 'Kısa açıklama', defaultValue: 'Sorunsuz başlangıç için şu 5 adımı mutlaka doğrula.' },
    { key: 'k1Title', label: '1. Madde Başlığı', placeholder: 'Kısa başlık', defaultValue: 'Yeterli depolama alanı', halfWidth: true },
    { key: 'k1Warn', label: '1. Uyarı / Detay Etiketi', placeholder: 'EN AZ 4 GB', defaultValue: 'EN AZ 4 GB', mono: true, halfWidth: true },
    { key: 'k2Title', label: '2. Madde Başlığı', placeholder: 'Kısa başlık', defaultValue: 'İnternet bağlantısını test et', halfWidth: true },
    { key: 'k2Warn', label: '2. Uyarı / Detay Etiketi', placeholder: 'WI-FI ÖNERİLİR', defaultValue: 'WI-FI ÖNERİLİR', mono: true, halfWidth: true },
    { key: 'k3Title', label: '3. Madde Başlığı', placeholder: 'Kısa başlık', defaultValue: 'Pil seviyesini kontrol et', halfWidth: true },
    { key: 'k3Warn', label: '3. Uyarı / Detay Etiketi', placeholder: '%50 ÜZERİ', defaultValue: '%50 ÜZERİ', mono: true, halfWidth: true },
    { key: 'k4Title', label: '4. Madde Başlığı', placeholder: 'Kısa başlık', defaultValue: 'Arka plan uygulamalarını kapat', halfWidth: true },
    { key: 'k4Warn', label: '4. Uyarı / Detay Etiketi', placeholder: 'FPS ARTIŞI', defaultValue: 'FPS ARTIŞI', mono: true, halfWidth: true },
    { key: 'k5Title', label: '5. Madde Başlığı', placeholder: 'Kısa başlık', defaultValue: 'Hesap yedeğini al', halfWidth: true },
    { key: 'k5Warn', label: '5. Uyarı / Detay Etiketi', placeholder: 'KRİTİK ADIM', defaultValue: 'KRİTİK ADIM', mono: true, halfWidth: true },
  ],

  // 35. Oyuncu / Karakter Özellikleri Listesi
  35: [
    { key: 'title', label: 'Üst İsim', placeholder: 'Ör. Kaelen • Gölge Avcısı', defaultValue: 'Kaelen Shadow', halfWidth: true },
    { key: 'roleBadge', label: 'Rol Etiketi', placeholder: 'Ör. SUİKASTÇI • S-TİER', defaultValue: 'SUİKASTÇI • S-TIER', mono: true, halfWidth: true },
    { key: 'p1Name', label: '1. Özellik Adı', placeholder: 'Ör. Hız', defaultValue: 'Hız & Çeviklik', halfWidth: true },
    { key: 'p1Val', label: '1. Sayısal Değer / Seviye', placeholder: 'Ör. 94', defaultValue: '94', mono: true, halfWidth: true },
    { key: 'p1Desc', label: '1. Kısa Açıklama', placeholder: 'Kısa not', defaultValue: 'Haritada en hızlı konum değiştiren karakterlerden biri.' },
    { key: 'p2Name', label: '2. Özellik Adı', placeholder: 'Ör. Hasar', defaultValue: 'Saldırı Gücü', halfWidth: true },
    { key: 'p2Val', label: '2. Sayısal Değer / Seviye', placeholder: 'Ör. 88', defaultValue: '88', mono: true, halfWidth: true },
    { key: 'p2Desc', label: '2. Kısa Açıklama', placeholder: 'Kısa not', defaultValue: 'Yakın mesafe kritik vuruşlarda yüksek patlama hasarı.' },
    { key: 'p3Name', label: '3. Özellik Adı', placeholder: 'Ör. Savunma', defaultValue: 'Dayanıklılık', halfWidth: true },
    { key: 'p3Val', label: '3. Sayısal Değer / Seviye', placeholder: 'Ör. 58', defaultValue: '58', mono: true, halfWidth: true },
    { key: 'p3Desc', label: '3. Kısa Açıklama', placeholder: 'Kısa not', defaultValue: 'Zırhı düşük olduğu için doğrudan çatışmada dikkat ister.' },
    { key: 'p4Name', label: '4. Özellik Adı', placeholder: 'Ör. Kontrol', defaultValue: 'Yetenek Kontrolü', halfWidth: true },
    { key: 'p4Val', label: '4. Sayısal Değer / Seviye', placeholder: 'Ör. 82', defaultValue: '82', mono: true, halfWidth: true },
    { key: 'p4Desc', label: '4. Kısa Açıklama', placeholder: 'Kısa not', defaultValue: 'Kombo zamanlamasını öğrenen oyuncuyu çok ödüllendirir.' },
  ],

  // 36. Sebep – Sonuç Zinciri Listesi
  36: [
    { key: 'title', label: 'Üst Başlık', placeholder: 'Ör. Sebep & Sonuç Zinciri', defaultValue: 'Sebep – Sonuç Zinciri' },
    { key: 'z1CauseLbl', label: '1. Sebep Etiketi', placeholder: 'SEBEP', defaultValue: 'SEBEP', mono: true, halfWidth: true },
    { key: 'z1EffectLbl', label: '1. Sonuç Etiketi', placeholder: 'SONUÇ', defaultValue: 'SONUÇ', mono: true, halfWidth: true },
    { key: 'z1Cause', label: '1. Sebep Metni', placeholder: 'Ne yapıldı?', defaultValue: 'Gölge kalitesi dengeli moda çekildi', halfWidth: true },
    { key: 'z1Effect', label: '1. Sonuç Metni', placeholder: 'Ne değişti?', defaultValue: 'Ortalama FPS +18 arttı ve akış düzeldi', halfWidth: true },
    { key: 'z2CauseLbl', label: '2. Sebep Etiketi', placeholder: 'SEBEP', defaultValue: 'SEBEP', mono: true, halfWidth: true },
    { key: 'z2EffectLbl', label: '2. Sonuç Etiketi', placeholder: 'SONUÇ', defaultValue: 'SONUÇ', mono: true, halfWidth: true },
    { key: 'z2Cause', label: '2. Sebep Metni', placeholder: 'Ne yapıldı?', defaultValue: 'İlk 3 saniyeye güçlü bir soru kancası eklendi', halfWidth: true },
    { key: 'z2Effect', label: '2. Sonuç Metni', placeholder: 'Ne değişti?', defaultValue: 'Videoyu izleme süresi %35 yükseldi', halfWidth: true },
    { key: 'z3CauseLbl', label: '3. Sebep Etiketi', placeholder: 'SEBEP', defaultValue: 'SEBEP', mono: true, halfWidth: true },
    { key: 'z3EffectLbl', label: '3. Sonuç Etiketi', placeholder: 'SONUÇ', defaultValue: 'SONUÇ', mono: true, halfWidth: true },
    { key: 'z3Cause', label: '3. Sebep Metni', placeholder: 'Ne yapıldı?', defaultValue: 'Büyük ve okunaklı altyazılar kullanıldı', halfWidth: true },
    { key: 'z3Effect', label: '3. Sonuç Metni', placeholder: 'Ne değişti?', defaultValue: 'Sessiz izleyenlerde etkileşim ikiye katlandı', halfWidth: true },
  ],

  // 37. Kategoriye Göre Öneriler (3 Grup)
  37: [
    { key: 'title', label: 'Ana Başlık', placeholder: 'Ör. Kategoriye Göre Öneriler', defaultValue: 'Seviyeye Göre Öneriler' },
    { key: 'c1Name', label: '1. Grup Adı', placeholder: 'Ör. BAŞLANGIÇ', defaultValue: 'Başlangıç', halfWidth: true },
    { key: 'c1Note', label: '1. Kısa Not', placeholder: 'Kısa özet', defaultValue: 'İlk hafta için ideal tempo', halfWidth: true },
    { key: 'c1Item1', label: '1. Grup • 1. Öneri', placeholder: 'Öneri 1', defaultValue: 'Otomatik ayar şablonunu aç', halfWidth: true },
    { key: 'c1Item2', label: '1. Grup • 2. Öneri', placeholder: 'Öneri 2', defaultValue: 'Kısa ve net başlık kullan', halfWidth: true },
    { key: 'c2Name', label: '2. Grup Adı', placeholder: 'Ör. ORTA SEVİYE', defaultValue: 'Orta Seviye', halfWidth: true },
    { key: 'c2Note', label: '2. Kısa Not', placeholder: 'Kısa özet', defaultValue: 'Düzenli kanal büyümesi', halfWidth: true },
    { key: 'c2Item1', label: '2. Grup • 1. Öneri', placeholder: 'Öneri 1', defaultValue: 'Ses dalgasını müziğe hizala', halfWidth: true },
    { key: 'c2Item2', label: '2. Grup • 2. Öneri', placeholder: 'Öneri 2', defaultValue: 'Kart geçişlerinde ritmi koru', halfWidth: true },
    { key: 'c3Name', label: '3. Grup Adı', placeholder: 'Ör. İLERİ SEVİYE', defaultValue: 'Profesyonel', halfWidth: true },
    { key: 'c3Note', label: '3. Kısa Not', placeholder: 'Kısa özet', defaultValue: 'Marka kimliği ve kalite', halfWidth: true },
    { key: 'c3Item1', label: '3. Grup • 1. Öneri', placeholder: 'Öneri 1', defaultValue: 'Özel renk paletini kaydet', halfWidth: true },
    { key: 'c3Item2', label: '3. Grup • 2. Öneri', placeholder: 'Öneri 2', defaultValue: 'Her seriye aynı açılışı uygula', halfWidth: true },
  ],

  // 38. Zamanla Değişim / Evrim Listesi
  38: [
    { key: 'title', label: 'Üst Başlık', placeholder: 'Ör. Zamanla Değişim', defaultValue: 'Yıllar İçinde Evrim' },
    { key: 'v1Year', label: '1. Yıl / Dönem', placeholder: '2020', defaultValue: '2020', mono: true, halfWidth: true },
    { key: 'v1Stage', label: '1. Aşama Adı', placeholder: 'Ör. İlk Çıkış', defaultValue: 'İlk Çıkış Sürümü', halfWidth: true },
    { key: 'v1Note', label: '1. Kısa Gelişme Notu', placeholder: 'Neler değişti?', defaultValue: 'Temel harita ve sade 2D menü ile küçük bir toplulukta başladı.' },
    { key: 'v2Year', label: '2. Yıl / Dönem', placeholder: '2022', defaultValue: '2022', mono: true, halfWidth: true },
    { key: 'v2Stage', label: '2. Aşama Adı', placeholder: 'Ör. Büyük Güncelleme', defaultValue: 'Çok Oyunculu Mod', halfWidth: true },
    { key: 'v2Note', label: '2. Kısa Gelişme Notu', placeholder: 'Neler değişti?', defaultValue: 'Çevrimiçi lig sistemi eklendi, oyuncu sayısı 5 kat arttı.' },
    { key: 'v3Year', label: '3. Yıl / Dönem', placeholder: '2024', defaultValue: '2024', mono: true, halfWidth: true },
    { key: 'v3Stage', label: '3. Aşama Adı', placeholder: 'Ör. Grafik Devrimi', defaultValue: 'Yeni Grafik Motoru', halfWidth: true },
    { key: 'v3Note', label: '3. Kısa Gelişme Notu', placeholder: 'Neler değişti?', defaultValue: 'Dinamik ışıklar ve sabit 60 FPS desteği standart oldu.' },
    { key: 'v4Year', label: '4. Yıl / Dönem', placeholder: '2026', defaultValue: '2026', mono: true, halfWidth: true },
    { key: 'v4Stage', label: '4. Aşama Adı', placeholder: 'Ör. Global Lider', defaultValue: 'Küresel Turnuva Çağı', halfWidth: true },
    { key: 'v4Note', label: '4. Kısa Gelişme Notu', placeholder: 'Neler değişti?', defaultValue: 'Mobil ve masaüstü tam çapraz oyun desteği tamamlandı.' },
  ],

  // 39. Yapılacak & Kaçınılacak Hatalar (Çift Rozetli)
  39: [
    { key: 'title', label: 'Ana Başlık', placeholder: 'Ör. Sık Yapılan Hatalar', defaultValue: 'Doğru Hamle vs Hata' },
    { key: 'h1Topic', label: '1. Konu', placeholder: 'Ör. Ekran Metni', defaultValue: 'Ekran Yazısı & Okunabilirlik' },
    { key: 'h1Do', label: '1. "BUNU YAP" Metni', placeholder: 'Doğru yaklaşım', defaultValue: 'Kısa, iri ve yüksek kontrastlı başlıklar seç.', halfWidth: true },
    { key: 'h1Dont', label: '1. "BUNU YAPMA" Metni', placeholder: 'Kaçınılacak hata', defaultValue: 'Tüm ekranı küçük paragraf metniyle doldurma.', halfWidth: true },
    { key: 'h2Topic', label: '2. Konu', placeholder: 'Ör. Ses Dengesi', defaultValue: 'Müzik & Ses Seviyesi' },
    { key: 'h2Do', label: '2. "BUNU YAP" Metni', placeholder: 'Doğru yaklaşım', defaultValue: 'Konuşma net kalsın diye müziği arka plana al.', halfWidth: true },
    { key: 'h2Dont', label: '2. "BUNU YAPMA" Metni', placeholder: 'Kaçınılacak hata', defaultValue: 'Efekt ve fon müziğini aynı yüksek seste bırakma.', halfWidth: true },
    { key: 'h3Topic', label: '3. Konu', placeholder: 'Ör. Kurgu Hızı', defaultValue: 'Sahne Süresi & Tempo' },
    { key: 'h3Do', label: '3. "BUNU YAP" Metni', placeholder: 'Doğru yaklaşım', defaultValue: 'Her 4–6 saniyede görsel hareketi yenile.', halfWidth: true },
    { key: 'h3Dont', label: '3. "BUNU YAPMA" Metni', placeholder: 'Kaçınılacak hata', defaultValue: 'Tek bir sabit ekranı 20 saniye boyunca bekletme.', halfWidth: true },
  ],

  // 40. Özet Anahtar Kelime Bulutu + Açıklama
  40: [
    { key: 'title', label: 'Üst Başlık', placeholder: 'Ör. Özet Anahtar Kelimeler', defaultValue: '5 Kelimede Özet' },
    { key: 'w1', label: '1. Anahtar Etiket', placeholder: 'Ör. HIZ', defaultValue: 'HIZLI AKIŞ', mono: true, halfWidth: true },
    { key: 'w2', label: '2. Anahtar Etiket', placeholder: 'Ör. SADE', defaultValue: 'TEMİZ ARAYÜZ', mono: true, halfWidth: true },
    { key: 'w3', label: '3. Anahtar Etiket', placeholder: 'Ör. GÜÇLÜ', defaultValue: '60 FPS DENEYİM', mono: true, halfWidth: true },
    { key: 'w4', label: '4. Anahtar Etiket', placeholder: 'Ör. MOBİL', defaultValue: 'DÜŞÜK GECİKME', mono: true, halfWidth: true },
    { key: 'w5', label: '5. Anahtar Etiket', placeholder: 'Ör. ÖNERİ', defaultValue: 'YÜKSEK KALİTE', mono: true },
    {
      key: 'subtitle',
      label: 'Tek Cümlelik Özet Notu',
      placeholder: '5 etiketi bağlayan tek cümlelik özet...',
      defaultValue: 'Tüm bu özellikler bir araya geldiğinde, her cihazda akıcı ve keyifli bir deneyim ortaya çıkıyor.',
      multiline: true,
    },
  ],
};

export function isMultiFieldListTemplate(templateId: number): boolean {
  return Boolean(LIST_MULTI_FIELD_SCHEMAS[templateId]);
}

export function getListTemplateFields(templateId: number): ListTemplateFieldDef[] {
  return LIST_MULTI_FIELD_SCHEMAS[templateId] || [];
}

export function getListFieldValue(scene: ListScene, key: ListFieldKey): string {
  const schema = LIST_MULTI_FIELD_SCHEMAS[scene.templateId || 1];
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

export function setListFieldValue(
  scene: ListScene,
  key: ListFieldKey,
  value: string
): ListScene {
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

export function hydrateListSceneDefaults(scene: ListScene, templateId: number): ListScene {
  const schema = LIST_MULTI_FIELD_SCHEMAS[templateId];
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
