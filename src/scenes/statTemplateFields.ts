import { StatScene } from '../types';

export type StatFieldKey = string;

export interface StatTemplateFieldDef {
  key: StatFieldKey;
  label: string;
  placeholder: string;
  defaultValue: string;
  multiline?: boolean;
  mono?: boolean;
  halfWidth?: boolean;
}

/**
 * Multi-field schemas exclusively for İstatistik / Büyük Sayı / Sayaç templates 21–40.
 * Templates 1–20 continue using their original numeric fields unchanged.
 */
export const STAT_MULTI_FIELD_SCHEMAS: Record<number, StatTemplateFieldDef[]> = {
  // 21. Çift Metrik Karşılaştırma Paneli
  21: [
    { key: 'title', label: 'Ana Başlık', placeholder: 'Ör. Performans Özeti', defaultValue: 'Haftalık Metrik Kıyaslama' },
    { key: 'lLabel', label: 'Sol Etiket', placeholder: 'Ör. İZLENME', defaultValue: 'TOPLAM İZLENME', mono: true, halfWidth: true },
    { key: 'rLabel', label: 'Sağ Etiket', placeholder: 'Ör. ABONE', defaultValue: 'YENİ ABONE', mono: true, halfWidth: true },
    { key: 'lVal', label: 'Sol Değer', placeholder: 'Ör. 142', defaultValue: '142.8', mono: true, halfWidth: true },
    { key: 'rVal', label: 'Sağ Değer', placeholder: 'Ör. 8.4', defaultValue: '8.4', mono: true, halfWidth: true },
    { key: 'lUnit', label: 'Sol Birim', placeholder: 'Ör. BİN', defaultValue: 'BİN', mono: true, halfWidth: true },
    { key: 'rUnit', label: 'Sağ Birim', placeholder: 'Ör. BİN', defaultValue: 'BİN', mono: true, halfWidth: true },
    { key: 'lDelta', label: 'Sol Değişim Notu', placeholder: 'Ör. +%38 artış', defaultValue: '+%38 geçen haftaya göre', halfWidth: true },
    { key: 'rDelta', label: 'Sağ Değişim Notu', placeholder: 'Ör. +%22 artış', defaultValue: '+%22 geçen haftaya göre', halfWidth: true },
    { key: 'subtitle', label: 'Alt Özet Satırı', placeholder: 'Genel sonuç cümlesi', defaultValue: 'Özet: Her iki metrikte son 30 günün en yüksek ivmesi yakalandı.' },
  ],

  // 22. 4'lü KPI Gösterge Paneli
  22: [
    { key: 'title', label: 'Üst Başlık', placeholder: 'Ör. Aylık Performans Paneli', defaultValue: 'Aylık KPI Özeti', halfWidth: true },
    { key: 'periodTag', label: 'Tarih / Dönem Etiketi', placeholder: 'Ör. NİSAN 2026', defaultValue: 'NİSAN 2026', mono: true, halfWidth: true },
    { key: 'k1Label', label: '1. Etiket', placeholder: 'Ör. GÖRÜNTÜLENME', defaultValue: 'GÖRÜNTÜLENME', mono: true, halfWidth: true },
    { key: 'k1Val', label: '1. Büyük Sayı', placeholder: 'Ör. 1.2M', defaultValue: '1.2M', mono: true, halfWidth: true },
    { key: 'k1Note', label: '1. Kısa Alt Not', placeholder: 'Alt açıklama', defaultValue: '+%42 organik artış' },
    { key: 'k2Label', label: '2. Etiket', placeholder: 'Ör. BEĞENİ ORANI', defaultValue: 'BEĞENİ ORANI', mono: true, halfWidth: true },
    { key: 'k2Val', label: '2. Büyük Sayı', placeholder: 'Ör. %9.4', defaultValue: '%9.4', mono: true, halfWidth: true },
    { key: 'k2Note', label: '2. Kısa Alt Not', placeholder: 'Alt açıklama', defaultValue: 'Kanal ortalamasının üstünde' },
    { key: 'k3Label', label: '3. Etiket', placeholder: 'Ör. ORT. İZLEME', defaultValue: 'ORT. İZLEME', mono: true, halfWidth: true },
    { key: 'k3Val', label: '3. Büyük Sayı', placeholder: 'Ör. 6:42', defaultValue: '6:42', mono: true, halfWidth: true },
    { key: 'k3Note', label: '3. Kısa Alt Not', placeholder: 'Alt açıklama', defaultValue: '+1 dk 15 sn gelişim' },
    { key: 'k4Label', label: '4. Etiket', placeholder: 'Ör. TIKLAMA (CTR)', defaultValue: 'TIKLAMA (CTR)', mono: true, halfWidth: true },
    { key: 'k4Val', label: '4. Büyük Sayı', placeholder: 'Ör. %8.6', defaultValue: '%8.6', mono: true, halfWidth: true },
    { key: 'k4Note', label: '4. Kısa Alt Not', placeholder: 'Alt açıklama', defaultValue: 'Yeni kapak tasarımı etkisi' },
  ],

  // 23. Detaylı FPS & Cihaz Performans Ekranı
  23: [
    { key: 'title', label: 'Üst Başlık', placeholder: 'Ör. Canlı FPS Testi', defaultValue: 'FPS Performans Raporu', halfWidth: true },
    { key: 'deviceName', label: 'Cihaz / Oyun Adı', placeholder: 'Ör. Cyber Horizon • Yüksek', defaultValue: 'CYBER HORIZON • YÜKSEK', mono: true, halfWidth: true },
    { key: 'avgFps', label: 'Ortalama FPS', placeholder: 'Ör. 60', defaultValue: '60', mono: true, halfWidth: true },
    { key: 'minFps', label: 'En Düşük FPS', placeholder: 'Ör. 48', defaultValue: '48', mono: true, halfWidth: true },
    { key: 'maxFps', label: 'Maksimum FPS', placeholder: 'Ör. 74', defaultValue: '74', mono: true },
    { key: 'subtitle', label: 'Kısa Performans Yorumu', placeholder: 'Değerlendirme notu', defaultValue: 'Yoğun aksiyon sahnelerinde dahi takılma olmadan akıcı 60 FPS korunuyor.' },
  ],

  // 24. Halka İçinde Yüzde + 3 Alt Detay
  24: [
    { key: 'title', label: 'Ana Başlık', placeholder: 'Ör. Başarı Oranı', defaultValue: 'Proje Tamamlanma Oranı' },
    { key: 'pctVal', label: 'Yüzde / Sayı', placeholder: 'Ör. 86', defaultValue: '86', mono: true, halfWidth: true },
    { key: 'pctUnit', label: 'Birim', placeholder: 'Ör. %', defaultValue: '%', mono: true, halfWidth: true },
    { key: 'pctLabel', label: 'Merkez Etiket', placeholder: 'Ör. TAMAMLANDI', defaultValue: 'TAMAMLANDI', mono: true },
    { key: 'd1Label', label: '1. Bilgi Etiketi', placeholder: 'Ör. Biten Bölüm', defaultValue: 'Tamamlanan Bölüm', halfWidth: true },
    { key: 'd1Val', label: '1. Bilgi Değeri', placeholder: 'Ör. 43 / 50', defaultValue: '43 / 50', mono: true, halfWidth: true },
    { key: 'd2Label', label: '2. Bilgi Etiketi', placeholder: 'Ör. Kalite Skoru', defaultValue: 'Test Doğrulaması', halfWidth: true },
    { key: 'd2Val', label: '2. Bilgi Değeri', placeholder: 'Ör. %98', defaultValue: '%98 Geçti', mono: true, halfWidth: true },
    { key: 'd3Label', label: '3. Bilgi Etiketi', placeholder: 'Ör. Kalan Süre', defaultValue: 'Tahmini Kalan', halfWidth: true },
    { key: 'd3Val', label: '3. Bilgi Değeri', placeholder: 'Ör. 4 Gün', defaultValue: '4 Gün', mono: true, halfWidth: true },
  ],

  // 25. Büyüme Grafiği (Çizgi + Dönüm Noktaları)
  25: [
    { key: 'title', label: 'Üst Başlık', placeholder: 'Ör. Abone Büyüme Eğrisi', defaultValue: 'Büyüme Trendi Analizi', halfWidth: true },
    { key: 'gainBadge', label: 'Toplam Artış Rozeti', placeholder: 'Ör. +%215 ARTIŞ', defaultValue: '+%215 ARTIŞ', mono: true, halfWidth: true },
    { key: 'p1Lbl', label: '1. Dönem', placeholder: 'OCAK', defaultValue: 'OCAK', mono: true, halfWidth: true },
    { key: 'p1Val', label: '1. Sayısal Değer', placeholder: '12', defaultValue: '12', mono: true, halfWidth: true },
    { key: 'p2Lbl', label: '2. Dönem', placeholder: 'ŞUBAT', defaultValue: 'ŞUBAT', mono: true, halfWidth: true },
    { key: 'p2Val', label: '2. Sayısal Değer', placeholder: '21', defaultValue: '21', mono: true, halfWidth: true },
    { key: 'p3Lbl', label: '3. Dönem', placeholder: 'MART', defaultValue: 'MART', mono: true, halfWidth: true },
    { key: 'p3Val', label: '3. Sayısal Değer', placeholder: '29', defaultValue: '29', mono: true, halfWidth: true },
    { key: 'p4Lbl', label: '4. Dönem', placeholder: 'NİSAN', defaultValue: 'NİSAN', mono: true, halfWidth: true },
    { key: 'p4Val', label: '4. Sayısal Değer', placeholder: '38', defaultValue: '38', mono: true, halfWidth: true },
    { key: 'subtitle', label: 'Kısa Açıklama Notu', placeholder: 'Grafik yorumu', defaultValue: 'Düzenli içerik temposu ile 4 ayda 3 kattan fazla istikrarlı büyüme sağlandı.' },
  ],

  // 26. Sütun Grafiği Yarışı (4 Seçenek)
  26: [
    { key: 'title', label: 'Ana Başlık', placeholder: 'Ör. Hız Karşılaştırması', defaultValue: 'Sütun Grafiği Yarışı', halfWidth: true },
    { key: 'unitLabel', label: 'Birim Etiketi', placeholder: 'Ör. FPS', defaultValue: 'FPS', mono: true, halfWidth: true },
    { key: 'b1Name', label: '1. Seçenek Adı', placeholder: 'Ör. Seçenek A', defaultValue: 'Model A', halfWidth: true },
    { key: 'b1Val', label: '1. Değer', placeholder: '62', defaultValue: '62', mono: true, halfWidth: true },
    { key: 'b2Name', label: '2. Seçenek Adı', placeholder: 'Ör. Seçenek B', defaultValue: 'Model B', halfWidth: true },
    { key: 'b2Val', label: '2. Değer', placeholder: '94', defaultValue: '94', mono: true, halfWidth: true },
    { key: 'b3Name', label: '3. Seçenek Adı', placeholder: 'Ör. Seçenek C', defaultValue: 'Model C', halfWidth: true },
    { key: 'b3Val', label: '3. Değer', placeholder: '78', defaultValue: '78', mono: true, halfWidth: true },
    { key: 'b4Name', label: '4. Seçenek Adı', placeholder: 'Ör. Seçenek D', defaultValue: 'Model D', halfWidth: true },
    { key: 'b4Val', label: '4. Değer', placeholder: '51', defaultValue: '51', mono: true, halfWidth: true },
    { key: 'subtitle', label: 'Alt Yorum Satırı', placeholder: 'Kısa sonuç', defaultValue: 'Lider seçenek en yakın rakibinden belirgin şekilde yüksek performans sundu.' },
  ],

  // 27. Yatay Bar Karşılaştırma (Eski vs Yeni)
  27: [
    { key: 'title', label: 'Üst Başlık', placeholder: 'Ör. Eski vs Yeni Kıyas', defaultValue: 'Güncelleme Performans Farkı', halfWidth: true },
    { key: 'totalGain', label: 'Toplam Gelişim Yüzdesi', placeholder: 'Ör. +%64 GELİŞİM', defaultValue: '+%64 GELİŞİM', mono: true, halfWidth: true },
    { key: 'c1Name', label: '1. Kriter Adı', placeholder: 'Ör. Açılış Hızı', defaultValue: 'Açılış Hızı (Puan)' },
    { key: 'c1Old', label: '1. Eski Değer', placeholder: '45', defaultValue: '45', mono: true, halfWidth: true },
    { key: 'c1New', label: '1. Yeni Değer', placeholder: '88', defaultValue: '88', mono: true, halfWidth: true },
    { key: 'c2Name', label: '2. Kriter Adı', placeholder: 'Ör. Akıcılık / FPS', defaultValue: 'Akıcılık & FPS' },
    { key: 'c2Old', label: '2. Eski Değer', placeholder: '52', defaultValue: '52', mono: true, halfWidth: true },
    { key: 'c2New', label: '2. Yeni Değer', placeholder: '92', defaultValue: '92', mono: true, halfWidth: true },
    { key: 'c3Name', label: '3. Kriter Adı', placeholder: 'Ör. Pil Verimliliği', defaultValue: 'Pil Verimliliği' },
    { key: 'c3Old', label: '3. Eski Değer', placeholder: '58', defaultValue: '58', mono: true, halfWidth: true },
    { key: 'c3New', label: '3. Yeni Değer', placeholder: '86', defaultValue: '86', mono: true, halfWidth: true },
  ],

  // 28. Skor Tabelası / Maç Sonucu Kartı
  28: [
    { key: 'title', label: 'Turnuva / Etkinlik Başlığı', placeholder: 'Ör. BÜYÜK FİNAL', defaultValue: 'WERO CUP • BÜYÜK FİNAL' },
    { key: 'matchMeta', label: 'Süre / Tur Etiketi', placeholder: 'Ör. MAÇ SONUCU • 42:18', defaultValue: 'MAÇ SONUCU • 42:18', mono: true },
    { key: 'lTeam', label: 'Sol Taraf Adı', placeholder: 'Ör. KIRMIZI TAKIM', defaultValue: 'NOVA ESPOR', halfWidth: true },
    { key: 'rTeam', label: 'Sağ Taraf Adı', placeholder: 'Ör. MAVİ TAKIM', defaultValue: 'APEX CREW', halfWidth: true },
    { key: 'lScore', label: 'Sol Skor', placeholder: '3', defaultValue: '3', mono: true, halfWidth: true },
    { key: 'rScore', label: 'Sağ Skor', placeholder: '2', defaultValue: '2', mono: true, halfWidth: true },
    { key: 'winnerNote', label: 'Kazanan Notu', placeholder: 'Ör. KAZANAN: NOVA ESPOR', defaultValue: 'KAZANAN: NOVA ESPOR • SON RAUNDDA GERİ DÖNÜŞ' },
  ],

  // 29. Hedef İlerleme Panosu (Yolculuk)
  29: [
    { key: 'title', label: 'Ana Başlık', placeholder: 'Ör. 100K Abone Yolculuğu', defaultValue: '100K Abone Yolculuğu', halfWidth: true },
    { key: 'dateTag', label: 'Hedef Tarihi Etiketi', placeholder: 'Ör. HEDEF: ARALIK 2026', defaultValue: 'HEDEF: ARALIK 2026', mono: true, halfWidth: true },
    { key: 'curVal', label: 'Mevcut Değer', placeholder: '74500', defaultValue: '74.500', mono: true, halfWidth: true },
    { key: 'goalVal', label: 'Hedef Değer', placeholder: '100000', defaultValue: '100.000', mono: true, halfWidth: true },
    { key: 'pctOverride', label: 'Yüzde (İsteğe Bağlı)', placeholder: 'Ör. 74.5', defaultValue: '74.5', mono: true, halfWidth: true },
    { key: 'remNote', label: 'Kalan Miktar Notu', placeholder: 'Ör. 25.500 kişi kaldı', defaultValue: '25.500 kişi kaldı', halfWidth: true },
  ],

  // 30. Önce / Sonra Fark Vurgusu
  30: [
    { key: 'title', label: 'Üst Konu Başlığı', placeholder: 'Ör. Optimizasyon Etkisi', defaultValue: 'Ayar Optimizasyonu Sonucu' },
    { key: 'beforeLbl', label: 'Önce Etiketi', placeholder: 'ÖNCE', defaultValue: 'ÖNCE', mono: true, halfWidth: true },
    { key: 'afterLbl', label: 'Sonra Etiketi', placeholder: 'SONRA', defaultValue: 'SONRA', mono: true, halfWidth: true },
    { key: 'beforeVal', label: 'Önce Değeri', placeholder: '32 FPS', defaultValue: '32 FPS', mono: true, halfWidth: true },
    { key: 'afterVal', label: 'Sonra Değeri', placeholder: '77 FPS', defaultValue: '77 FPS', mono: true, halfWidth: true },
    { key: 'diffBadge', label: 'Orta Fark Rozeti', placeholder: '+%140', defaultValue: '+%140' },
    { key: 'subtitle', label: 'Alt Gerekçe Satırı', placeholder: 'Neden değişti?', defaultValue: 'Gölge yumuşatma ve arka plan kısıtlamasıyla kare hızı iki katından fazla arttı.' },
  ],

  // 31. Oyun Puanı / 5 Kriterli Radar Özeti
  31: [
    { key: 'title', label: 'Üst Oyun Adı', placeholder: 'Ör. Cyber Horizon', defaultValue: 'Cyber Horizon', halfWidth: true },
    { key: 'overallScore', label: 'Genel Puan', placeholder: 'Ör. 9.0 / 10', defaultValue: '9.0 / 10', mono: true, halfWidth: true },
    { key: 'r1Name', label: '1. Kriter', placeholder: 'Grafik', defaultValue: 'Grafik', halfWidth: true },
    { key: 'r1Val', label: '1. Puan (/10)', placeholder: '9.4', defaultValue: '9.4', mono: true, halfWidth: true },
    { key: 'r2Name', label: '2. Kriter', placeholder: 'Oynanış', defaultValue: 'Oynanış', halfWidth: true },
    { key: 'r2Val', label: '2. Puan (/10)', placeholder: '9.2', defaultValue: '9.2', mono: true, halfWidth: true },
    { key: 'r3Name', label: '3. Kriter', placeholder: 'Ses', defaultValue: 'Ses', halfWidth: true },
    { key: 'r3Val', label: '3. Puan (/10)', placeholder: '8.7', defaultValue: '8.7', mono: true, halfWidth: true },
    { key: 'r4Name', label: '4. Kriter', placeholder: 'Akıcılık', defaultValue: 'Akıcılık', halfWidth: true },
    { key: 'r4Val', label: '4. Puan (/10)', placeholder: '9.0', defaultValue: '9.0', mono: true, halfWidth: true },
    { key: 'r5Name', label: '5. Kriter', placeholder: 'İçerik', defaultValue: 'İçerik', halfWidth: true },
    { key: 'r5Val', label: '5. Puan (/10)', placeholder: '8.5', defaultValue: '8.5', mono: true, halfWidth: true },
    { key: 'subtitle', label: 'Alt Karar Cümlesi', placeholder: 'Son karar', defaultValue: 'Kategorisinde bu yılın en dengeli ve tavsiye edilen yapımı.' },
  ],

  // 32. Kronometre & Tur Süresi Kartı
  32: [
    { key: 'title', label: 'Üst Başlık', placeholder: 'Ör. Hız Testi Kronometresi', defaultValue: 'Kronometre & Tur Süresi' },
    { key: 'timeStart', label: 'Başlangıç Süresi', placeholder: '00:00.0', defaultValue: '00:00.0', mono: true, halfWidth: true },
    { key: 'timeEnd', label: 'Bitiş Süresi (Hedef)', placeholder: '01:24.6', defaultValue: '01:24.6', mono: true, halfWidth: true },
    { key: 'bestLbl', label: 'En İyi Tur Etiketi', placeholder: 'EN İYİ TUR', defaultValue: 'EN İYİ TUR', mono: true, halfWidth: true },
    { key: 'bestVal', label: 'En İyi Tur Süresi', placeholder: '00:19.4', defaultValue: '00:19.4', mono: true, halfWidth: true },
    { key: 'avgLbl', label: 'Ortalama Süre Etiketi', placeholder: 'ORTALAMA TUR', defaultValue: 'ORTALAMA TUR', mono: true, halfWidth: true },
    { key: 'avgVal', label: 'Ortalama Süre Değeri', placeholder: '00:21.1', defaultValue: '00:21.1', mono: true, halfWidth: true },
  ],

  // 33. Maliyet / Bütçe Dağılım Halkası
  33: [
    { key: 'title', label: 'Ana Başlık', placeholder: 'Ör. Bütçe Dağılımı', defaultValue: 'Aylık Bütçe Dağılımı' },
    { key: 'totalLbl', label: 'Toplam Etiket', placeholder: 'TOPLAM BÜTÇE', defaultValue: 'TOPLAM BÜTÇE', mono: true, halfWidth: true },
    { key: 'totalVal', label: 'Toplam Tutar', placeholder: '₺24.000', defaultValue: '₺24.000', mono: true, halfWidth: true },
    { key: 'i1Name', label: '1. Kalem Adı', placeholder: 'Donanım', defaultValue: 'Donanım & Ekipman', halfWidth: true },
    { key: 'i1Val', label: '1. Tutar / Yüzde', placeholder: '₺12.000 • %50', defaultValue: '₺12.000 • %50', mono: true, halfWidth: true },
    { key: 'i2Name', label: '2. Kalem Adı', placeholder: 'Yazılım', defaultValue: 'Yazılım & Lisans', halfWidth: true },
    { key: 'i2Val', label: '2. Tutar / Yüzde', placeholder: '₺7.200 • %30', defaultValue: '₺7.200 • %30', mono: true, halfWidth: true },
    { key: 'i3Name', label: '3. Kalem Adı', placeholder: 'Tanıtım', defaultValue: 'Tanıtım & Diğer', halfWidth: true },
    { key: 'i3Val', label: '3. Tutar / Yüzde', placeholder: '₺4.800 • %20', defaultValue: '₺4.800 • %20', mono: true, halfWidth: true },
    { key: 'subtitle', label: 'Alt Tasarruf / Sonuç Notu', placeholder: 'Sonuç', defaultValue: 'Önceki aya göre %14 tasarruf edilerek hedef bütçenin altında kalındı.' },
  ],

  // 34. Canlı Kanal İstatistik Özeti
  34: [
    { key: 'title', label: 'Kanal Adı', placeholder: 'Ör. Wero Studio', defaultValue: 'Wero Studio', halfWidth: true },
    { key: 'periodTag', label: 'Dönem Etiketi', placeholder: 'SON 28 GÜN', defaultValue: 'SON 28 GÜN', mono: true, halfWidth: true },
    { key: 'subVal', label: 'Abone Sayısı', placeholder: '84.200', defaultValue: '84.200', mono: true, halfWidth: true },
    { key: 'subDelta', label: 'Abone Artışı', placeholder: '+4.850', defaultValue: '+4.850', mono: true, halfWidth: true },
    { key: 'viewVal', label: 'İzlenme Sayısı', placeholder: '1.8M', defaultValue: '1.8M', mono: true, halfWidth: true },
    { key: 'viewDelta', label: 'İzlenme Artışı', placeholder: '+%34', defaultValue: '+%34', mono: true, halfWidth: true },
    { key: 'watchVal', label: 'İzlenme Süresi / Saat', placeholder: '42.600 sa', defaultValue: '42.600 sa', mono: true, halfWidth: true },
    { key: 'watchDelta', label: 'Süre Artışı', placeholder: '+%29', defaultValue: '+%29', mono: true, halfWidth: true },
  ],

  // 35. Seviye / XP & Başarı Rozeti
  35: [
    { key: 'title', label: 'Başlık', placeholder: 'Ör. Oyuncu Seviyesi', defaultValue: 'Sezon İlerlemesi & XP' },
    { key: 'levelTag', label: 'Mevcut Seviye', placeholder: 'LVL 42', defaultValue: 'LVL 42', mono: true, halfWidth: true },
    { key: 'curXp', label: 'Mevcut XP', placeholder: '8450', defaultValue: '8450', mono: true, halfWidth: true },
    { key: 'goalXp', label: 'Hedef XP', placeholder: '10000', defaultValue: '10000', mono: true },
    { key: 'rewardNote', label: 'Sonraki Seviye Ödül / Not', placeholder: 'Ör. Altın Çerçeve açılacak', defaultValue: 'Sonraki ödül: Efsanevi Altın Profil Çerçevesi (+1550 XP kaldı)' },
  ],

  // 36. Kazanma / Beraberlik / Kaybetme Dağılımı
  36: [
    { key: 'title', label: 'Ana Başlık', placeholder: 'Ör. Sezon Maç Karnesi', defaultValue: 'Maç Sonuç Dağılımı', halfWidth: true },
    { key: 'totalMatches', label: 'Toplam Maç Sayısı', placeholder: '50 MAÇ', defaultValue: '50 MAÇ', mono: true, halfWidth: true },
    { key: 'winVal', label: 'Kazanma Sayısı', placeholder: '34', defaultValue: '34', mono: true, halfWidth: true },
    { key: 'winPct', label: 'Kazanma %', placeholder: '%68', defaultValue: '%68', mono: true, halfWidth: true },
    { key: 'drawVal', label: 'Beraberlik Sayısı', placeholder: '6', defaultValue: '6', mono: true, halfWidth: true },
    { key: 'drawPct', label: 'Beraberlik %', placeholder: '%12', defaultValue: '%12', mono: true, halfWidth: true },
    { key: 'lossVal', label: 'Kaybetme Sayısı', placeholder: '10', defaultValue: '10', mono: true, halfWidth: true },
    { key: 'lossPct', label: 'Kaybetme %', placeholder: '%20', defaultValue: '%20', mono: true, halfWidth: true },
    { key: 'subtitle', label: 'Kısa Yorum', placeholder: 'Kısa değerlendirme', defaultValue: 'Üst üste 7 maçlık yenilmezlik serisiyle lig liderliği korundu.' },
  ],

  // 37. İndirim / Değer / Fiyat Etiketi Sayacı
  37: [
    { key: 'title', label: 'Ürün / Oyun Adı', placeholder: 'Ör. Cyber Horizon Deluxe', defaultValue: 'Cyber Horizon Deluxe' },
    { key: 'oldPrice', label: 'Eski Fiyat (Üstü Çizili)', placeholder: '₺1.199', defaultValue: '₺1.199', mono: true, halfWidth: true },
    { key: 'newPrice', label: 'Yeni Fiyat (Vurgu)', placeholder: '₺359', defaultValue: '₺359', mono: true, halfWidth: true },
    { key: 'discountBadge', label: 'İndirim Yüzdesi Rozeti', placeholder: '-%70 İNDİRİM', defaultValue: '-%70 İNDİRİM', mono: true },
    { key: 'campaignNote', label: 'Süre / Kampanya Notu', placeholder: 'Ör. Pazar 23:59’a kadar geçerli', defaultValue: 'Bahar Fırsatı • Pazar 23:59’a kadar geçerli' },
  ],

  // 38. Zaman Çizelgesi Milestone Sayacı
  38: [
    { key: 'title', label: 'Üst Başlık', placeholder: 'Ör. Kilometre Taşları', defaultValue: 'Büyüme Kilometre Taşları' },
    { key: 'm1Stage', label: '1. Tarih / Aşama', placeholder: '2024 • BAŞLANGIÇ', defaultValue: '2024 • BAŞLANGIÇ', mono: true, halfWidth: true },
    { key: 'm1Num', label: '1. Ulaşılan Sayı', placeholder: '1.000', defaultValue: '1.000', mono: true, halfWidth: true },
    { key: 'm1Note', label: '1. Kısa Not', placeholder: 'Kısa açıklama', defaultValue: 'İlk 10 video ile sadık çekirdek topluluk kuruldu.' },
    { key: 'm2Stage', label: '2. Tarih / Aşama', placeholder: '2025 • BÜYÜME', defaultValue: '2025 • BÜYÜME', mono: true, halfWidth: true },
    { key: 'm2Num', label: '2. Ulaşılan Sayı', placeholder: '25.000', defaultValue: '25.000', mono: true, halfWidth: true },
    { key: 'm2Note', label: '2. Kısa Not', placeholder: 'Kısa açıklama', defaultValue: 'Viral inceleme serisiyle aylık izlenme 10 kat arttı.' },
    { key: 'm3Stage', label: '3. Tarih / Aşama', placeholder: '2026 • ZİRVE', defaultValue: '2026 • ZİRVE', mono: true, halfWidth: true },
    { key: 'm3Num', label: '3. Ulaşılan Sayı', placeholder: '100.000', defaultValue: '100.000', mono: true, halfWidth: true },
    { key: 'm3Note', label: '3. Kısa Not', placeholder: 'Kısa açıklama', defaultValue: 'Gümüş plaket hedefine ulaşıldı, yeni stüdyo açıldı.' },
  ],

  // 39. Hız / Sıralama / Derece Rozeti
  39: [
    { key: 'title', label: 'Üst Konu Başlığı', placeholder: 'Ör. Global Sıralama', defaultValue: 'Küresel Liderlik Sırası' },
    { key: 'rankNum', label: 'Dev Sıra / Derece', placeholder: '#1 veya TOP %5', defaultValue: '#1', mono: true, halfWidth: true },
    { key: 'dateTag', label: 'Tarih Etiketi', placeholder: 'NİSAN 2026', defaultValue: 'NİSAN 2026', mono: true, halfWidth: true },
    { key: 'compareNote', label: 'Karşılaştırma Notu', placeholder: 'Ör. 120.000 oyuncu arasında', defaultValue: '120.000+ aktif oyuncu arasından zirvede' },
    { key: 'subtitle', label: 'Kısa Açıklama', placeholder: 'Kısa yorum', defaultValue: 'Üst üste üçüncü haftada hız ve doğruluk kategorisinde en yüksek derece.' },
  ],

  // 40. 3'lü İlerleme Çubuğu Özeti
  40: [
    { key: 'title', label: 'Ana Başlık', placeholder: 'Ör. Sezon Hedef Durumu', defaultValue: '3’lü İlerleme Özeti' },
    { key: 'b1Title', label: '1. Çubuk Başlığı', placeholder: 'Video Üretimi', defaultValue: 'Video Üretimi', halfWidth: true },
    { key: 'b1Val', label: '1. Değer / Yüzde', placeholder: '18 / 20 (%90)', defaultValue: '90%', mono: true, halfWidth: true },
    { key: 'b1Sub', label: '1. Kısa Alt Etiket', placeholder: '2 video kaldı', defaultValue: '18 / 20 video yayında' },
    { key: 'b2Title', label: '2. Çubuk Başlığı', placeholder: 'İzlenme Hedefi', defaultValue: 'İzlenme Hedefi', halfWidth: true },
    { key: 'b2Val', label: '2. Değer / Yüzde', placeholder: '76%', defaultValue: '76%', mono: true, halfWidth: true },
    { key: 'b2Sub', label: '2. Kısa Alt Etiket', placeholder: '760K / 1M', defaultValue: '760K / 1M toplam izlenme' },
    { key: 'b3Title', label: '3. Çubuk Başlığı', placeholder: 'Topluluk Etkileşimi', defaultValue: 'Topluluk Hedefi', halfWidth: true },
    { key: 'b3Val', label: '3. Değer / Yüzde', placeholder: '84%', defaultValue: '84%', mono: true, halfWidth: true },
    { key: 'b3Sub', label: '3. Kısa Alt Etiket', placeholder: 'Yorum & beğeni', defaultValue: '42K / 50K etkileşim' },
    { key: 'subtitle', label: 'Alt Toplam Sonuç Bandı', placeholder: 'Genel ortalama...', defaultValue: 'GENEL İLERLEME: %83 — HEDEFLERİN ÇOĞU TAMAMLANMAK ÜZERE' },
  ],
};

export function isMultiFieldStatTemplate(templateId: number): boolean {
  return Boolean(STAT_MULTI_FIELD_SCHEMAS[templateId]);
}

export function getStatTemplateFields(templateId: number): StatTemplateFieldDef[] {
  return STAT_MULTI_FIELD_SCHEMAS[templateId] || [];
}

export function getStatFieldValue(scene: StatScene, key: StatFieldKey): string {
  const schema = STAT_MULTI_FIELD_SCHEMAS[scene.templateId || 1];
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

export function setStatFieldValue(
  scene: StatScene,
  key: StatFieldKey,
  value: string
): StatScene {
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

export function hydrateStatSceneDefaults(scene: StatScene, templateId: number): StatScene {
  const schema = STAT_MULTI_FIELD_SCHEMAS[templateId];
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
