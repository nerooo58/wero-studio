import { SceneType } from '../../types';
import { getMediaSlotCount } from '../mediaSlots';
import { TEMPLATE_CATALOG, TemplateMeta } from './catalog';

export interface TemplateSubCategory {
  id: string;
  label: string;
  description: string;
  match: (tpl: TemplateMeta) => boolean;
}

const idIn = (ids: number[]) => {
  const set = new Set(ids);
  return (tpl: TemplateMeta) => set.has(tpl.id);
};

export const TEMPLATE_SUB_CATEGORIES: Record<SceneType, TemplateSubCategory[]> = {
  title: [
    {
      id: 'all',
      label: 'Tümü',
      description: 'Bu kategorideki tüm başlık ve açılış şablonları',
      match: () => true,
    },
    {
      id: 'multi_text',
      label: 'Çoklu Yazı Alanlı',
      description: 'Birden fazla özel yazı kutusu, rozet ve alt satır içeren detaylı açılışlar',
      match: (tpl) => tpl.group === 'pro' || tpl.group === 'studio',
    },
    {
      id: 'hooks_shorts',
      label: 'Kanca & Shorts',
      description: 'İlk saniyede dikkat çeken hızlı YouTube Shorts ve merak kancaları',
      match: idIn([1, 11, 14, 18, 27, 28, 31, 34, 40]),
    },
    {
      id: 'versus_rank',
      label: 'VS & Karşılaştırma',
      description: 'İkili karşılaştırma, sıralama, seviye ve süreç açılışları',
      match: idIn([13, 19, 20, 22, 30, 35, 37]),
    },
    {
      id: 'youtube_news',
      label: 'Haber & Belgesel',
      description: 'Dosya kapağı, bölüm jeneriği, dergi ve son dakika yayın açılışları',
      match: idIn([6, 16, 21, 24, 25, 32, 38]),
    },
    {
      id: 'game_guide',
      label: 'Oyun & Rehber',
      description: 'Oyun bölümü, mod tanıtımı, kural tablosu ve rehber girişleri',
      match: idIn([12, 15, 17, 23, 26, 33, 36]),
    },
    {
      id: 'clean_kinetic',
      label: 'Sade & Kinetik',
      description: 'Daktilo, alıntı, minimalist çizgi ve dinamik tipografi açılışları',
      match: idIn([2, 3, 4, 5, 7, 8, 9, 10, 29, 39]),
    },
  ],

  media: [
    {
      id: 'all',
      label: 'Tümü',
      description: 'Tüm tekli ve çoklu medya sahne şablonları',
      match: () => true,
    },
    {
      id: 'single_media',
      label: 'Tekli Medya',
      description: 'Tek görsel veya tek video klip için orijinal çerçeve şablonları',
      match: (tpl) => getMediaSlotCount(tpl.id) === 1,
    },
    {
      id: 'multi_media',
      label: 'Çoklu Medya',
      description: '2, 3 veya 4 görsel/videoyu aynı anda gösteren kolaj ve kıyaslamalar',
      match: (tpl) => getMediaSlotCount(tpl.id) >= 2,
    },
    {
      id: 'multi_2',
      label: '2’li Kıyaslama',
      description: 'Yan yana, önce/sonra, tepki veya çift telefon karşılaştırma sahneleri',
      match: (tpl) => getMediaSlotCount(tpl.id) === 2,
    },
    {
      id: 'multi_3_4',
      label: '3–4’lü Kolaj',
      description: 'Vitrin galerisi, albüm masası, 2×2 ızgara ve final kolajları',
      match: (tpl) => getMediaSlotCount(tpl.id) >= 3,
    },
    {
      id: 'multi_text',
      label: 'Çoklu Yazı Alanlı',
      description: 'Özel başlık, rozet, etiket ve açıklama kutuları içeren pro sahneler',
      match: (tpl) => tpl.group === 'pro' || tpl.group === 'studio',
    },
    {
      id: 'youtube_social',
      label: 'YouTube & Yayın',
      description: 'Canlı yayın, haber stüdyosu, telefon, sinemaskop ve sosyal medya kartları',
      match: idIn([4, 5, 8, 11, 12, 19, 25, 26, 30, 31, 34, 37]),
    },
    {
      id: 'review_guide',
      label: 'İnceleme & Rehber',
      description: 'Puanlama, adım adım eğitim, yama inceleme ve dergi sahneleri',
      match: idIn([13, 14, 15, 21, 22, 27, 28, 29, 32, 33, 35, 38]),
    },
  ],

  cards: [
    {
      id: 'all',
      label: 'Tümü',
      description: 'Tüm bilgi kartı şablonları',
      match: () => true,
    },
    {
      id: 'multi_text',
      label: 'Çoklu Yazı Alanlı',
      description: 'Birden fazla özel yazı kutusu, rozet ve alt not içeren pro kartlar',
      match: (tpl) => tpl.group === 'pro' || tpl.group === 'studio',
    },
    {
      id: 'compare_review',
      label: 'Kıyas & İnceleme',
      description: 'A/B, artı-eksi, risk/ödül, tier paket, mit/gerçek ve kıyas şeritleri',
      match: idIn([7, 11, 12, 16, 17, 22, 24, 25, 28, 32, 33, 39]),
    },
    {
      id: 'game_guide',
      label: 'Oyun & Rehber',
      description: 'Oyun künyesi, pro ipucu, ayar tavsiyesi, uyarı ve yama kartları',
      match: idIn([13, 14, 15, 18, 19, 20, 21, 27, 29, 35, 38, 40]),
    },
    {
      id: 'grid_flow',
      label: 'Izgara & Akış',
      description: '2×2 bilgi matrisi, yol haritası, süreç dosyası, klasör ve haber ikilisi',
      match: idIn([4, 5, 8, 9, 10, 23, 26, 34, 36, 37]),
    },
    {
      id: 'dynamic_focus',
      label: 'Dinamik & Odak',
      description: 'Tek-tek odaklanan, alıntı, izleyici yorumu, karusel ve yelpaze kartlar',
      match: idIn([1, 2, 3, 6, 30, 31]),
    },
  ],

  list: [
    {
      id: 'all',
      label: 'Tümü',
      description: 'Tüm liste ve sıralama şablonları',
      match: () => true,
    },
    {
      id: 'multi_text',
      label: 'Çoklu Yazı Alanlı',
      description: 'Özel çoklu metin kutucuklarına sahip pro liste şablonları',
      match: (tpl) => tpl.group === 'pro' || tpl.group === 'studio',
    },
    {
      id: 'ranking_tier',
      label: 'Sıralama & Tier',
      description: 'Top 5 podyum, En İyi 3 madalya, karakter özellikleri, Tier List ve karne',
      match: idIn([1, 8, 9, 11, 12, 15, 21, 22, 25, 32, 35]),
    },
    {
      id: 'compare_perf',
      label: 'Kıyas & Performans',
      description: 'Eski/Yeni tablosu, Artı/Eksi, Sebep-Sonuç, Doğru/Hata ve performans',
      match: idIn([6, 10, 14, 16, 24, 30, 33, 36, 39]),
    },
    {
      id: 'guide_steps',
      label: 'Rehber & Kontrol',
      description: 'Yayın takvimi, hızlı kontrol listesi, kurulum akışı, zaman damgaları ve evrim',
      match: idIn([2, 3, 7, 13, 17, 19, 20, 23, 26, 28, 31, 34, 38]),
    },
    {
      id: 'clean_info',
      label: 'Sade & Sözlük',
      description: 'Öneri grupları, anahtar kelime bulutu, S.S.S. ve terim rehberi düzenleri',
      match: idIn([4, 5, 18, 27, 29, 37, 40]),
    },
  ],

  stat: [
    {
      id: 'all',
      label: 'Tümü',
      description: 'Tüm istatistik ve sayı şablonları',
      match: () => true,
    },
    {
      id: 'multi_text',
      label: 'Çoklu Yazı Alanlı',
      description: 'Özel çoklu metin/sayı kutucuklarına sahip pro ve stüdyo şablonları',
      match: (tpl) => tpl.group === 'pro' || tpl.group === 'studio',
    },
    {
      id: 'counter_score',
      label: 'Sayaç & Skor',
      description: 'Dönen sayaç, kronometre, skor tabelası, derece rozeti ve fiyat sayacı',
      match: idIn([1, 6, 7, 12, 13, 14, 18, 28, 32, 34, 37, 39]),
    },
    {
      id: 'chart_progress',
      label: 'Grafik & İlerleme',
      description: 'Halka, çizgi grafik, sütun yarışı, radar, XP barı ve dağılım şeritleri',
      match: idIn([2, 3, 4, 10, 11, 16, 17, 19, 23, 24, 25, 26, 29, 31, 33, 35, 36, 40]),
    },
    {
      id: 'compare_kpi',
      label: 'Kıyas & Değer',
      description: 'Önce/sonra, çift metrik, 4’lü KPI, kilometre taşı ve bar kıyaslama',
      match: idIn([5, 8, 9, 15, 20, 21, 22, 27, 30, 38]),
    },
  ],

  cta: [
    {
      id: 'all',
      label: 'Tümü',
      description: 'Tüm kapanış ve harekete geçirici (CTA) şablonları',
      match: () => true,
    },
    {
      id: 'youtube_end',
      label: 'Abone & End Screen',
      description: 'Abone ol, zil şeridi, sonraki video ekranları, geri sayım ve seri takibi',
      match: idIn([1, 2, 13, 15, 19, 20, 21, 22, 23, 33, 35, 36]),
    },
    {
      id: 'comment_poll',
      label: 'Yorum & Anket',
      description: 'Bölüm oylaması, soru balonu, A/B anket, skor ve yayın takvimi',
      match: idIn([10, 11, 12, 14, 18, 24, 25, 37]),
    },
    {
      id: 'brand_outro',
      label: 'Marka & Jenerik',
      description: 'Kanal kimliği, sosyal hub, skor/devlog özeti, dev tipografi ve sinematik finaller',
      match: idIn([3, 4, 5, 6, 7, 8, 9, 16, 17, 26, 27, 28, 29, 30, 31, 32, 34, 38, 39, 40]),
    },
  ],

  chart: [
    {
      id: 'all',
      label: 'Tümü',
      description: 'Tüm animasyonlu veri grafik ve tablo şablonları',
      match: () => true,
    },
    {
      id: 'series',
      label: 'Trend & Kıyas',
      description: 'Çizgi/alan ve sütun grafik şablonları',
      match: idIn([1, 2]),
    },
    {
      id: 'ratio_table',
      label: 'Dağılım & Tablo',
      description: 'Halka grafik ve veri tablosu şablonları',
      match: idIn([3, 4]),
    },
  ],
};

export interface SubCategoryWithCount extends TemplateSubCategory {
  count: number;
}

export function getSubCategoriesForType(type: SceneType): SubCategoryWithCount[] {
  const list = TEMPLATE_CATALOG[type];
  return TEMPLATE_SUB_CATEGORIES[type].map((sub) => ({
    ...sub,
    count: list.filter(sub.match).length,
  }));
}

export function filterTemplatesBySubCategory(
  type: SceneType,
  subCategoryId: string
): TemplateMeta[] {
  const list = TEMPLATE_CATALOG[type];
  const sub = TEMPLATE_SUB_CATEGORIES[type].find((s) => s.id === subCategoryId);
  if (!sub || sub.id === 'all') return list;
  return list.filter(sub.match);
}
