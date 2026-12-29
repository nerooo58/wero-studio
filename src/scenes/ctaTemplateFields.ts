import { CtaScene } from '../types';

export type CtaFieldKey = string;

export interface CtaTemplateFieldDef {
  key: CtaFieldKey;
  label: string;
  placeholder: string;
  defaultValue: string;
  multiline?: boolean;
  halfWidth?: boolean;
  mono?: boolean;
}

/**
 * Multi-field schemas for the 20 new CTA / Closing templates (IDs 21–40).
 * Base keys (`title`, `subtitle`, `channelName`, `handle`, `buttonText`) map directly
 * to CtaScene properties; all additional keys live in `scene.extraFields`.
 */
export const CTA_MULTI_FIELD_SCHEMAS: Record<number, CtaTemplateFieldDef[]> = {
  // 21. Abone + Zil Bildirim Paneli
  21: [
    { key: 'badge', label: 'Üst Rozet', placeholder: 'YENİ BÖLÜMLER', defaultValue: 'BİLDİRİMLER AÇIK', mono: true, halfWidth: true },
    { key: 'notifyNote', label: 'Zil Mesajı', placeholder: 'Ör. Tüm bildirimleri aç', defaultValue: 'Zile dokun, yeni videoyu ilk sen izle', halfWidth: true },
    { key: 'title', label: 'Ana Çağrı', placeholder: 'Ör. Aramıza Katıl', defaultValue: 'Bir Sonraki Videoyu Kaçırma' },
    { key: 'channelName', label: 'Kanal / Marka Adı', placeholder: 'Ör. Wero Studio', defaultValue: 'Wero Studio', halfWidth: true },
    { key: 'handle', label: 'Kullanıcı Adı', placeholder: 'Ör. @kanaladi', defaultValue: '', mono: true, halfWidth: true },
    { key: 'buttonText', label: 'Buton Metni', placeholder: 'Abone Ol', defaultValue: 'Abone Ol', halfWidth: true },
    { key: 'activeState', label: 'Aktif Durum Yazısı', placeholder: 'Bildirimler Açık', defaultValue: 'Abone Olundu', halfWidth: true },
  ],

  // 22. Bunu da İzle Kartı
  22: [
    { key: 'badge', label: 'Kart Etiketi', placeholder: 'BUNU DA İZLE', defaultValue: 'BUNU DA İZLE', mono: true, halfWidth: true },
    { key: 'durationTag', label: 'Video Süre Etiketi', placeholder: '12:48', defaultValue: '12:48', mono: true, halfWidth: true },
    { key: 'nextVideoTitle', label: 'Önerilen Video Başlığı', placeholder: 'Ör. En İyi 5 Kurgu Tekniği', defaultValue: 'İzlemen Gereken Bir Sonraki Bölüm' },
    { key: 'nextVideoMeta', label: 'Önerilen Video Bilgisi', placeholder: 'Ör. Rehber Serisi • Bölüm 04', defaultValue: 'Serinin Devamı • En Çok İzlenen' },
    { key: 'title', label: 'Sağ Başlık', placeholder: 'Hemen Devam Et', defaultValue: 'Sırada Ne Var?' },
    { key: 'subtitle', label: 'Kısa Açıklama', placeholder: 'Kısa davet metni', defaultValue: 'Bu videoyu sevdiysen önerilen bölümü kaçırma.' },
    { key: 'buttonText', label: 'Buton Metni', placeholder: 'Şimdi İzle', defaultValue: 'Hemen İzle', halfWidth: true },
    { key: 'channelName', label: 'Kanal Adı', placeholder: 'Wero Studio', defaultValue: 'Wero Studio', halfWidth: true },
  ],

  // 23. İkili Bölüm Önerisi
  23: [
    { key: 'title', label: 'Üst Başlık', placeholder: 'Bunu da İzle', defaultValue: 'İzlemeye Devam Et' },
    { key: 'leftTag', label: 'Sol Kart Etiketi', placeholder: 'ÖNCEKİ BÖLÜM', defaultValue: 'SİZİN İÇİN', mono: true, halfWidth: true },
    { key: 'leftDuration', label: 'Sol Kart Süre', placeholder: '09:15', defaultValue: '09:15', mono: true, halfWidth: true },
    { key: 'leftTitle', label: 'Sol Video Başlığı', placeholder: 'Öne çıkan video', defaultValue: 'Öne Çıkan Video' },
    { key: 'rightTag', label: 'Sağ Kart Etiketi', placeholder: 'SONRAKİ BÖLÜM', defaultValue: 'YENİ BÖLÜM', mono: true, halfWidth: true },
    { key: 'rightDuration', label: 'Sağ Kart Süre', placeholder: '14:32', defaultValue: '14:32', mono: true, halfWidth: true },
    { key: 'rightTitle', label: 'Sağ Video Başlığı', placeholder: 'Serinin devamı', defaultValue: 'Serinin En Yeni Bölümü' },
    { key: 'buttonText', label: 'Alt Buton Metni', placeholder: 'Abone Ol', defaultValue: 'Abone Ol', halfWidth: true },
    { key: 'handle', label: 'Kullanıcı Adı', placeholder: '@kanaladi', defaultValue: '', mono: true, halfWidth: true },
  ],

  // 24. Yorumda Soruyu Yanıtla
  24: [
    { key: 'badge', label: 'Üst Etiket', placeholder: 'SORU ZAMANI', defaultValue: 'YORUMDA BULUŞALIM', mono: true },
    { key: 'question', label: 'Ana Soru Metni', placeholder: 'İzleyicilere sorunuz...', defaultValue: 'Sence bu bölümün en iyi anı hangisiydi?', multiline: true },
    { key: 'hintText', label: 'Alt Yönlendirme', placeholder: 'Ör. En iyi yorumu sabitliyorum', defaultValue: 'Fikrini yaz, en yaratıcı yorumu sabitliyoruz!' },
    { key: 'channelName', label: 'Kanal Adı', placeholder: 'Wero Studio', defaultValue: 'Wero Studio', halfWidth: true },
    { key: 'buttonText', label: 'Buton Metni', placeholder: 'Yorum Yaz', defaultValue: 'Yorum Bırak', halfWidth: true },
  ],

  // 25. A/B Yorum Oylaması
  25: [
    { key: 'title', label: 'Oylama Başlığı', placeholder: 'Sonraki Video Hangisi Olsun?', defaultValue: 'Sıradaki Bölümde Hangisi?' },
    { key: 'optALabel', label: 'Seçenek A Metni', placeholder: 'Seçenek A', defaultValue: 'Derin İnceleme', halfWidth: true },
    { key: 'optAPct', label: 'Seçenek A Oranı (%)', placeholder: '58', defaultValue: '58', mono: true, halfWidth: true },
    { key: 'optBLabel', label: 'Seçenek B Metni', placeholder: 'Seçenek B', defaultValue: 'Hızlı Rehber', halfWidth: true },
    { key: 'optBPct', label: 'Seçenek B Oranı (%)', placeholder: '42', defaultValue: '42', mono: true, halfWidth: true },
    { key: 'subtitle', label: 'Oy Çağrısı Notu', placeholder: 'Yoruma A veya B yaz!', defaultValue: 'Karar senin — yoruma A ya da B yaz!' },
    { key: 'buttonText', label: 'Buton Metni', placeholder: 'Oy Ver', defaultValue: 'Yoruma Yaz', halfWidth: true },
    { key: 'handle', label: 'Kullanıcı Adı', placeholder: '@kanaladi', defaultValue: '', mono: true, halfWidth: true },
  ],

  // 26. Sosyal Medya Hub Kartı
  26: [
    { key: 'title', label: 'Üst Başlık', placeholder: 'Bizi Takip Et', defaultValue: 'Her Yerde Bizimle Ol' },
    { key: 'channelName', label: 'Kanal / Marka Adı', placeholder: 'Wero Studio', defaultValue: 'Wero Studio', halfWidth: true },
    { key: 'handle', label: 'Ana Kullanıcı Adı', placeholder: '@kanaladi', defaultValue: '', mono: true, halfWidth: true },
    { key: 'plat1Name', label: '1. Platform', placeholder: 'YouTube', defaultValue: 'YouTube', halfWidth: true },
    { key: 'plat1Handle', label: '1. Hesap / Bağlantı', placeholder: 'Kanal adını yaz', defaultValue: 'Her hafta yeni video', mono: true, halfWidth: true },
    { key: 'plat2Name', label: '2. Platform', placeholder: 'Instagram', defaultValue: 'Instagram', halfWidth: true },
    { key: 'plat2Handle', label: '2. Hesap / Bağlantı', placeholder: 'Kısa paylaşımlar', defaultValue: 'Kamera arkası kesitler', mono: true, halfWidth: true },
    { key: 'plat3Name', label: '3. Platform', placeholder: 'Topluluk', defaultValue: 'Topluluk', halfWidth: true },
    { key: 'plat3Handle', label: '3. Hesap / Bağlantı', placeholder: 'Bağlantı ekle', defaultValue: 'Yorumlarda buluşalım', mono: true, halfWidth: true },
    { key: 'buttonText', label: 'Buton Metni', placeholder: 'Takip Et', defaultValue: 'Abone Ol' },
  ],

  // 27. Kanal Kimliği Vitrini
  27: [
    { key: 'badge', label: 'Üst Kimlik Etiketi', placeholder: 'RESMİ KANAL', defaultValue: 'STÜDYO KAPANIŞ', mono: true },
    { key: 'channelName', label: 'Büyük Marka / Kanal Adı', placeholder: 'Wero Studio', defaultValue: 'Wero Studio' },
    { key: 'subtitle', label: 'Kanal Sloganı', placeholder: 'Kısa marka cümlesi', defaultValue: 'Her hafta yeni hikâyeler, temiz kurgular ve gerçek deneyimler.' },
    { key: 'meta1', label: 'Sol Bilgi Rozeti', placeholder: 'Ör. Her Cuma 20:00', defaultValue: 'HER HAFTA YENİ BÖLÜM', mono: true, halfWidth: true },
    { key: 'meta2', label: 'Sağ Bilgi Rozeti', placeholder: 'Ör. 4K 60 FPS', defaultValue: 'YÜKSEK KALİTE', mono: true, halfWidth: true },
    { key: 'handle', label: 'İmza / Bağlantı', placeholder: '@kanaladi', defaultValue: '', mono: true, halfWidth: true },
    { key: 'buttonText', label: 'Buton Metni', placeholder: 'Takip Et', defaultValue: 'Abone Ol', halfWidth: true },
  ],

  // 28. Bölüm Skor Özeti
  28: [
    { key: 'badge', label: 'Üst Etiket', placeholder: 'BÖLÜM KARNESİ', defaultValue: 'BÖLÜM ÖZETİ', mono: true, halfWidth: true },
    { key: 'scoreVal', label: 'Ana Puan / Skor', placeholder: '9.4', defaultValue: '9.4', mono: true, halfWidth: true },
    { key: 'scoreMax', label: 'Puan Ölçeği', placeholder: '/10', defaultValue: '/10', mono: true, halfWidth: true },
    { key: 'title', label: 'Değerlendirme Başlığı', placeholder: 'Genel Performans', defaultValue: 'Genel Değerlendirme', halfWidth: true },
    { key: 's1Label', label: '1. Kriter Adı', placeholder: 'Tempo', defaultValue: 'Tempo & Ritim', halfWidth: true },
    { key: 's1Val', label: '1. Kriter Yüzde', placeholder: '92', defaultValue: '92', mono: true, halfWidth: true },
    { key: 's2Label', label: '2. Kriter Adı', placeholder: 'Görsel Akış', defaultValue: 'Görsel Akış', halfWidth: true },
    { key: 's2Val', label: '2. Kriter Yüzde', placeholder: '95', defaultValue: '95', mono: true, halfWidth: true },
    { key: 's3Label', label: '3. Kriter Adı', placeholder: 'Anlatım', defaultValue: 'Anlatım Gücü', halfWidth: true },
    { key: 's3Val', label: '3. Kriter Yüzde', placeholder: '90', defaultValue: '90', mono: true, halfWidth: true },
    { key: 'buttonText', label: 'Buton Metni', placeholder: 'Abone Ol', defaultValue: 'Senin Puanın Kaç?' },
  ],

  // 29. Devlog İlerleme Finali
  29: [
    { key: 'badge', label: 'Sürüm / Etiket', placeholder: 'DEVLOG • v1.0', defaultValue: 'GELİŞTİRME GÜNLÜĞÜ', mono: true, halfWidth: true },
    { key: 'progressPct', label: 'Tamamlanma (%)', placeholder: '75', defaultValue: '75', mono: true, halfWidth: true },
    { key: 'title', label: 'Ana Başlık', placeholder: 'Yol Haritası Sürüyor', defaultValue: 'Bir Sonraki Güncellemede' },
    { key: 'm1', label: '1. Aşama', placeholder: 'Prototip', defaultValue: 'Temel Sistem', halfWidth: true },
    { key: 'm2', label: '2. Aşama', placeholder: 'Beta', defaultValue: 'Görsel Test', halfWidth: true },
    { key: 'm3', label: '3. Aşama', placeholder: 'Yayın', defaultValue: 'Tam Sürüm', halfWidth: true },
    { key: 'subtitle', label: 'Alt Not', placeholder: 'Geri bildirimlerinizi yazın', defaultValue: 'Gelişimi kaçırmamak için takipte kal ve fikrini yaz.' },
    { key: 'buttonText', label: 'Buton Metni', placeholder: 'Takip Et', defaultValue: 'Takipte Kal', halfWidth: true },
  ],

  // 30. Bölünmüş Sinematik Kapanış
  30: [
    { key: 'badge', label: 'Sol Üst Etiket', placeholder: 'FİNAL SAHNESİ', defaultValue: 'SON SÖZ', mono: true },
    { key: 'title', label: 'Ana Başlık', placeholder: 'İzlediğiniz İçin Teşekkürler', defaultValue: 'İzlediğin İçin Teşekkürler' },
    { key: 'subtitle', label: 'Alt Açıklama', placeholder: 'Kısa kapanış notu', defaultValue: 'Yeni videolarda yeniden buluşmak üzere.' },
    { key: 'channelName', label: 'Sağ Panel Kanal Adı', placeholder: 'Wero Studio', defaultValue: 'Wero Studio', halfWidth: true },
    { key: 'handle', label: 'Sağ Panel Handle', placeholder: '@kanaladi', defaultValue: '', mono: true, halfWidth: true },
    { key: 'scheduleNote', label: 'Yayın Notu', placeholder: 'Her hafta yeni bölüm', defaultValue: 'Her hafta yeni video', halfWidth: true },
    { key: 'buttonText', label: 'Buton Metni', placeholder: 'Abone Ol', defaultValue: 'Abone Ol', halfWidth: true },
  ],

  // 31. Köşe Çerçeveli Film Çıkışı
  31: [
    { key: 'timecode', label: 'Köşe Kodu / Yıl', placeholder: '2026 • FINAL', defaultValue: '2026 • FINAL CUT', mono: true, halfWidth: true },
    { key: 'tag', label: 'Sağ Köşe Etiketi', placeholder: 'REC END', defaultValue: 'BÖLÜM SONU', mono: true, halfWidth: true },
    { key: 'title', label: 'Sinematik Ana Başlık', placeholder: 'SON', defaultValue: 'Görüşmek Üzere' },
    { key: 'subtitle', label: 'Alt Satır', placeholder: 'Teşekkür mesajı', defaultValue: 'Zaman ayırıp izlediğiniz için teşekkürler.' },
    { key: 'channelName', label: 'İmza / Kanal Adı', placeholder: 'Wero Studio', defaultValue: 'Wero Studio', halfWidth: true },
    { key: 'handle', label: 'Bağlantı', placeholder: '@kanaladi', defaultValue: '', mono: true, halfWidth: true },
  ],

  // 32. Dev Tipografi Kapanış
  32: [
    { key: 'line1', label: '1. Dev Satır (Dolu)', placeholder: 'İZLEDİĞİN', defaultValue: 'İZLEDİĞİN', halfWidth: true },
    { key: 'line2', label: '2. Dev Satır (Kontur)', placeholder: 'TEŞEKKÜRLER', defaultValue: 'TEŞEKKÜRLER', halfWidth: true },
    { key: 'title', label: 'Vurgu Alt Başlığı', placeholder: 'Yeni videoda görüşürüz', defaultValue: 'Yeni videoda görüşmek üzere!' },
    { key: 'handle', label: 'Kullanıcı Adı', placeholder: '@kanaladi', defaultValue: '', mono: true, halfWidth: true },
    { key: 'buttonText', label: 'Buton Metni', placeholder: 'Abone Ol', defaultValue: 'Abone Ol', halfWidth: true },
  ],

  // 33. Geri Sayım Sayacı Finali
  33: [
    { key: 'countdownStart', label: 'Başlangıç Sayısı', placeholder: '5', defaultValue: '5', mono: true, halfWidth: true },
    { key: 'badge', label: 'Üst Etiket', placeholder: 'SONRAKİ BÖLÜM', defaultValue: 'SONRAKİ BÖLÜM BAŞLIYOR', mono: true, halfWidth: true },
    { key: 'title', label: 'Bölüm / Kapanış Başlığı', placeholder: 'Az Sonra Yayında', defaultValue: 'Bir Sonraki Video Hazır' },
    { key: 'subtitle', label: 'Kısa Not', placeholder: 'Alt açıklama', defaultValue: 'Geri sayım bitmeden abone olup yerini al.' },
    { key: 'buttonText', label: 'Buton Metni', placeholder: 'Abone Ol', defaultValue: 'Abone Ol', halfWidth: true },
    { key: 'channelName', label: 'Kanal Adı', placeholder: 'Wero Studio', defaultValue: 'Wero Studio', halfWidth: true },
  ],

  // 34. İzleyici Teşekkür Duvarı
  34: [
    { key: 'badge', label: 'Üst Etiket', placeholder: 'TOPLULUK', defaultValue: 'TEŞEKKÜRLER', mono: true },
    { key: 'title', label: 'Ana Teşekkür Başlığı', placeholder: 'Destekleriniz İçin Teşekkürler', defaultValue: 'Bu Videoyu Birlikte Büyüttük' },
    { key: 'chip1', label: '1. Etiket / Mesaj', placeholder: 'Harika Yorumlar', defaultValue: 'Beğenen Herkese' },
    { key: 'chip2', label: '2. Etiket / Mesaj', placeholder: 'Yeni Aboneler', defaultValue: 'Yorum Yazanlara' },
    { key: 'chip3', label: '3. Etiket / Mesaj', placeholder: 'Sadık İzleyiciler', defaultValue: 'Paylaşan Herkese' },
    { key: 'subtitle', label: 'Alt Mesaj', placeholder: 'Kısa not', defaultValue: 'Bir sonraki bölümde tekrar buluşalım.' },
    { key: 'buttonText', label: 'Buton Metni', placeholder: 'Abone Ol', defaultValue: 'Aileye Katıl' },
  ],

  // 35. Kaydet & Paylaş Şeridi
  35: [
    { key: 'title', label: 'Üst Başlık', placeholder: 'Beğendiysen Destek Ol', defaultValue: 'Bu Videoyu Faydalı Bulduysan' },
    { key: 'action1', label: '1. Aksiyon', placeholder: 'Beğen', defaultValue: 'Beğen', halfWidth: true },
    { key: 'action2', label: '2. Aksiyon', placeholder: 'Kaydet', defaultValue: 'Kaydet', halfWidth: true },
    { key: 'action3', label: '3. Aksiyon', placeholder: 'Paylaş', defaultValue: 'Paylaş', halfWidth: true },
    { key: 'subtitle', label: 'Alt Çağrı', placeholder: 'Arkadaşına göndermeyi unutma', defaultValue: 'Tek dokunuşla kaydet, sonra tekrar izle veya paylaş.' },
    { key: 'handle', label: 'Kullanıcı Adı', placeholder: '@kanaladi', defaultValue: '', mono: true, halfWidth: true },
    { key: 'buttonText', label: 'Buton Metni', placeholder: 'Abone Ol', defaultValue: 'Abone Ol', halfWidth: true },
  ],

  // 36. Seri Takip Kartı
  36: [
    { key: 'badge', label: 'Seri Adı', placeholder: 'SERİ TAKİBİ', defaultValue: 'SERİ TAKİBİ', mono: true, halfWidth: true },
    { key: 'epCurrent', label: 'Tamamlanan Bölüm', placeholder: '3', defaultValue: '3', mono: true, halfWidth: true },
    { key: 'epTotal', label: 'Toplam Bölüm', placeholder: '4', defaultValue: '4', mono: true, halfWidth: true },
    { key: 'title', label: 'Ana Başlık', placeholder: 'Bölüm Tamamlandı', defaultValue: 'Bu Bölüm Tamamlandı' },
    { key: 'nextTitle', label: 'Sıradaki Bölüm Başlığı', placeholder: 'Ör. Final Bölümü', defaultValue: 'Sırada: Büyük Final Bölümü' },
    { key: 'subtitle', label: 'Kısa Açıklama', placeholder: 'Alt not', defaultValue: 'Tüm bölümleri sırayla izlemek için seriyi kaydet.' },
    { key: 'buttonText', label: 'Buton Metni', placeholder: 'Seriyi Takip Et', defaultValue: 'Seriyi Kaydet' },
  ],

  // 37. Canlı Yayın & Takvim
  37: [
    { key: 'badge', label: 'Yayın Etiketi', placeholder: 'YAYIN TAKVİMİ', defaultValue: 'CANLI YAYIN', mono: true, halfWidth: true },
    { key: 'dayTime', label: 'Gün ve Saat', placeholder: 'CUMARTESİ • 21:00', defaultValue: 'CUMARTESİ • 21:00', mono: true, halfWidth: true },
    { key: 'title', label: 'Yayın Başlığı', placeholder: 'Sohbet ve Soru-Cevap', defaultValue: 'Haftalık Yayın & Soru-Cevap' },
    { key: 'subtitle', label: 'Kısa Konu', placeholder: 'Yeni bölüm öncesi buluşalım', defaultValue: 'Sorularını canlı yayında yanıtlıyoruz, hatırlatıcıyı aç!' },
    { key: 'channelName', label: 'Kanal Adı', placeholder: 'Wero Studio', defaultValue: 'Wero Studio', halfWidth: true },
    { key: 'buttonText', label: 'Buton Metni', placeholder: 'Hatırlatıcı Aç', defaultValue: 'Hatırlatıcı Aç', halfWidth: true },
  ],

  // 38. Kısa Özet + Son Çağrı
  38: [
    { key: 'badge', label: 'Üst Etiket', placeholder: 'HIZLI ÖZET', defaultValue: 'AKILDA KALANLAR', mono: true },
    { key: 'title', label: 'Sol Başlık', placeholder: 'Bu Videoda', defaultValue: 'Kısa Özet' },
    { key: 'point1', label: '1. Özet Madde', placeholder: 'Öne çıkan 1. fikir', defaultValue: 'Doğru kurgu izleyiciyi sonuna kadar tutar.' },
    { key: 'point2', label: '2. Özet Madde', placeholder: 'Öne çıkan 2. fikir', defaultValue: 'Net ses ve ritim anlatımın gücünü katlar.' },
    { key: 'point3', label: '3. Özet Madde', placeholder: 'Öne çıkan 3. fikir', defaultValue: 'Sade kapanış etkileşimi iki kat artırır.' },
    { key: 'channelName', label: 'Sağ Kanal Adı', placeholder: 'Wero Studio', defaultValue: 'Wero Studio', halfWidth: true },
    { key: 'buttonText', label: 'Buton Metni', placeholder: 'Abone Ol', defaultValue: 'Abone Ol', halfWidth: true },
  ],

  // 39. Başarım Açıldı Finali
  39: [
    { key: 'badge', label: 'Üst Bildirim', placeholder: 'BAŞARIM AÇILDI', defaultValue: 'BAŞARIM AÇILDI', mono: true, halfWidth: true },
    { key: 'rarity', label: 'Nadirlik / Puan', placeholder: '+100 XP', defaultValue: '+100 XP', mono: true, halfWidth: true },
    { key: 'title', label: 'Başarım Adı', placeholder: 'Sonuna Kadar İzledin!', defaultValue: 'Sonuna Kadar İzledin' },
    { key: 'subtitle', label: 'Açıklama', placeholder: 'Kısa tebrik notu', defaultValue: 'Harika dikkat! Yeni görevler için kanalı takip et.' },
    { key: 'xpPct', label: 'XP Doluluk (%)', placeholder: '88', defaultValue: '88', mono: true, halfWidth: true },
    { key: 'buttonText', label: 'Buton Metni', placeholder: 'Takip Et', defaultValue: 'Abone Ol', halfWidth: true },
  ],

  // 40. Sade Sinematik Kararma
  40: [
    { key: 'kicker', label: 'Üst İnce Etiket', placeholder: 'KAPANIŞ', defaultValue: 'TEŞEKKÜRLER', mono: true },
    { key: 'title', label: 'Ana Kapanış Cümlesi', placeholder: 'Bir sonraki hikâyede görüşmek üzere', defaultValue: 'Bir sonraki hikâyede görüşmek üzere.' },
    { key: 'channelName', label: 'Kanal / İmza', placeholder: 'Wero Studio', defaultValue: 'Wero Studio', halfWidth: true },
    { key: 'handle', label: 'Bağlantı / Kullanıcı Adı', placeholder: '@kanaladi', defaultValue: '', mono: true, halfWidth: true },
  ],
};

export function isMultiFieldCtaTemplate(templateId: number): boolean {
  return Boolean(CTA_MULTI_FIELD_SCHEMAS[templateId]);
}

export function getCtaTemplateFields(templateId: number): CtaTemplateFieldDef[] {
  return CTA_MULTI_FIELD_SCHEMAS[templateId] || [];
}

export function getCtaFieldValue(scene: CtaScene, key: CtaFieldKey): string {
  const schema = CTA_MULTI_FIELD_SCHEMAS[scene.templateId || 1];
  const def = schema?.find((f) => f.key === key);
  const fallback = def?.defaultValue ?? '';

  if (key === 'title') {
    return scene.title !== undefined ? scene.title : fallback;
  }
  if (key === 'subtitle') {
    return scene.subtitle !== undefined ? scene.subtitle : fallback;
  }
  if (key === 'channelName') {
    return scene.channelName !== undefined ? scene.channelName : fallback;
  }
  if (key === 'handle') {
    return scene.handle !== undefined ? scene.handle : fallback;
  }
  if (key === 'buttonText') {
    return scene.buttonText !== undefined ? scene.buttonText : fallback;
  }

  const stored = scene.extraFields?.[key];
  return stored !== undefined ? stored : fallback;
}

export function setCtaFieldValue(
  scene: CtaScene,
  key: CtaFieldKey,
  value: string
): CtaScene {
  if (key === 'title') return { ...scene, title: value };
  if (key === 'subtitle') return { ...scene, subtitle: value };
  if (key === 'channelName') return { ...scene, channelName: value };
  if (key === 'handle') return { ...scene, handle: value };
  if (key === 'buttonText') return { ...scene, buttonText: value };

  return {
    ...scene,
    extraFields: {
      ...(scene.extraFields || {}),
      [key]: value,
    },
  };
}

export function hydrateCtaSceneDefaults(scene: CtaScene, templateId: number): CtaScene {
  const schema = CTA_MULTI_FIELD_SCHEMAS[templateId];
  if (!schema) {
    return { ...scene, templateId };
  }

  const nextExtra: Record<string, string> = { ...(scene.extraFields || {}) };
  let nextTitle = scene.title;
  let nextSubtitle = scene.subtitle;
  let nextChannelName = scene.channelName;
  let nextHandle = scene.handle;
  let nextButtonText = scene.buttonText;

  // Never keep legacy placeholder defaults visible when switching into pro/studio closing templates
  const isLegacyPlaceholder = (val?: string) => {
    const v = (val || '').trim().toLocaleLowerCase('tr-TR');
    return v === 'kanal adınız' || v === '@kanaladiniz' || v === '@kanal' || v === 'kanal adı';
  };

  for (const field of schema) {
    if (field.key === 'title') {
      nextTitle = field.defaultValue;
    } else if (field.key === 'subtitle') {
      nextSubtitle = field.defaultValue;
    } else if (field.key === 'channelName') {
      if (!nextChannelName || isLegacyPlaceholder(nextChannelName)) {
        nextChannelName = field.defaultValue;
      }
    } else if (field.key === 'handle') {
      if (!nextHandle || isLegacyPlaceholder(nextHandle)) {
        nextHandle = field.defaultValue;
      }
    } else if (field.key === 'buttonText') {
      if (!nextButtonText) {
        nextButtonText = field.defaultValue;
      }
    } else if (nextExtra[field.key] === undefined) {
      nextExtra[field.key] = field.defaultValue;
    }
  }

  return {
    ...scene,
    templateId,
    title: nextTitle,
    subtitle: nextSubtitle,
    channelName: isLegacyPlaceholder(nextChannelName) ? '' : nextChannelName,
    handle: isLegacyPlaceholder(nextHandle) ? '' : nextHandle,
    buttonText: nextButtonText,
    extraFields: nextExtra,
  };
}
