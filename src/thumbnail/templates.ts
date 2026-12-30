export const THUMBNAIL_WIDTH = 1280;
export const THUMBNAIL_HEIGHT = 720;
export const YOUTUBE_THUMBNAIL_MAX_BYTES = 2 * 1024 * 1024; // 2 MB

export type ThumbnailCategory = 'hero' | 'compare' | 'collage' | 'gaming';

export type ThumbnailExportFormat = 'jpeg' | 'png';

export type ThumbnailLayoutId =
  | 'hero_left_text'
  | 'hero_right_text'
  | 'hero_bottom_bar'
  | 'hero_corner_badge'
  | 'hero_diagonal_banner'
  | 'hero_cinema_frame'
  | 'cmp_vs_duel'
  | 'cmp_before_after'
  | 'cmp_vertical_split'
  | 'cmp_diagonal_split'
  | 'cmp_main_pip'
  | 'col_main_two_side'
  | 'col_triple_strip'
  | 'col_asymmetric_showcase'
  | 'col_filmstrip_top'
  | 'game_reaction_frame'
  | 'game_arrow_focus'
  | 'game_score_counter'
  | 'game_promo_tag'
  | 'game_dynamic_tilt';

export interface NormalizedRect {
  x: number; // 0..1
  y: number; // 0..1
  w: number; // 0..1
  h: number; // 0..1
}

export interface ThumbnailSlotSpec {
  id: string;
  label: string;
  rect: NormalizedRect;
  /** Optional small label shown directly in the UI slot picker */
  hint: string;
}

export interface ThumbnailTemplateSpec {
  id: ThumbnailLayoutId;
  index: number; // 1..20
  name: string;
  category: ThumbnailCategory;
  categoryLabel: string;
  description: string;
  slots: ThumbnailSlotSpec[];
  supportsSubtitle: boolean;
  supportsBadge: boolean;
  supportsTag: boolean;
  supportsScore: boolean;
  supportsCompareLabels: boolean;
  supportsArrow: boolean;
  defaultAccent: string;
  defaultSecondary: string;
  defaultBg: string;
  /** Default non-placeholder sample hints used only for input placeholders, never baked as fake channel names */
  titlePlaceholder: string;
  badgePlaceholder: string;
  tagPlaceholder: string;
  scorePlaceholder: string;
}

export interface ThumbnailMediaSlotValue {
  mediaId?: string;
  sourceUrl?: string;
  sourceName?: string;
  isTempObjectUrl?: boolean;
}

export interface ThumbnailDraftState {
  templateId: ThumbnailLayoutId;
  title: string;
  subtitle: string;
  badge: string;
  tag: string;
  score: string;
  leftLabel: string;
  rightLabel: string;
  accentColor: string;
  secondaryColor: string;
  bgColor: string;
  showSafeArea: boolean;
  exportFormat: ThumbnailExportFormat;
  slots: Record<string, ThumbnailMediaSlotValue>;
}

export const THUMBNAIL_CATEGORY_LABELS: Record<'all' | ThumbnailCategory, string> = {
  all: 'Tümü (20)',
  hero: 'Kahraman (6)',
  compare: 'Kıyaslama (5)',
  collage: 'Kolaj (4)',
  gaming: 'Oyun & Devlog (5)',
};

export const THUMBNAIL_ACCENT_PRESETS: Array<{ name: string; accent: string; secondary: string }> = [
  { name: 'Wero Cyan', accent: '#06B6D4', secondary: '#F59E0B' },
  { name: 'Ateş Amber', accent: '#F59E0B', secondary: '#EF4444' },
  { name: 'Elektrik Lime', accent: '#84CC16', secondary: '#06B6D4' },
  { name: 'Vurgu Kırmızı', accent: '#EF4444', secondary: '#FACC15' },
  { name: 'Saf Altın', accent: '#FACC15', secondary: '#06B6D4' },
  { name: 'Mor Neon', accent: '#A855F7', secondary: '#22D3EE' },
];

export const THUMBNAIL_QUICK_TAGS: readonly string[] = [
  'YENİ',
  '0 TL',
  'BOMBA',
  'REKOR',
  'GÜNCELLEME',
  'ÜCRETSİZ',
];

export const THUMBNAIL_TEMPLATES: readonly ThumbnailTemplateSpec[] = [
  // ===== 1. KAHRAMAN / 1 MEDYALI DÜZENLER (6) =====
  {
    id: 'hero_left_text',
    index: 1,
    name: 'Sol Yazı, Sağ Kahraman',
    category: 'hero',
    categoryLabel: 'Kahraman',
    description: 'Sol keskin koyu blokta dev başlık, sağda geniş açılı medya.',
    slots: [
      { id: 'main', label: 'Ana Görsel', rect: { x: 0.36, y: 0, w: 0.64, h: 1 }, hint: 'Sağ kahraman kare' },
    ],
    supportsSubtitle: true,
    supportsBadge: true,
    supportsTag: false,
    supportsScore: false,
    supportsCompareLabels: false,
    supportsArrow: false,
    defaultAccent: '#06B6D4',
    defaultSecondary: '#F59E0B',
    defaultBg: '#090B10',
    titlePlaceholder: 'DEV YENİLİK GELDİ',
    badgePlaceholder: 'DEVLOG',
    tagPlaceholder: 'YENİ',
    scorePlaceholder: '9.4/10',
  },
  {
    id: 'hero_right_text',
    index: 2,
    name: 'Sağ Yazı, Sol Kahraman',
    category: 'hero',
    categoryLabel: 'Kahraman',
    description: 'Solda net medya alanı, sağda yüksek kontrastlı dikey başlık paneli.',
    slots: [
      { id: 'main', label: 'Ana Görsel', rect: { x: 0, y: 0, w: 0.62, h: 1 }, hint: 'Sol kahraman kare' },
    ],
    supportsSubtitle: true,
    supportsBadge: true,
    supportsTag: false,
    supportsScore: false,
    supportsCompareLabels: false,
    supportsArrow: false,
    defaultAccent: '#F59E0B',
    defaultSecondary: '#06B6D4',
    defaultBg: '#0D0F14',
    titlePlaceholder: 'SONUNDA BAŞARDIK',
    badgePlaceholder: 'BÖLÜM',
    tagPlaceholder: 'YENİ',
    scorePlaceholder: '10/10',
  },
  {
    id: 'hero_bottom_bar',
    index: 3,
    name: 'Alt Şerit Dev Başlık',
    category: 'hero',
    categoryLabel: 'Kahraman',
    description: 'Tam ekran medya, altta okunaklı kontrast şerit ve sol vurgu çizgisi.',
    slots: [
      { id: 'main', label: 'Ana Görsel', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Tam ekran sahne' },
    ],
    supportsSubtitle: true,
    supportsBadge: true,
    supportsTag: false,
    supportsScore: false,
    supportsCompareLabels: false,
    supportsArrow: false,
    defaultAccent: '#06B6D4',
    defaultSecondary: '#FACC15',
    defaultBg: '#08090B',
    titlePlaceholder: 'BU DETAYI KAÇIRMA',
    badgePlaceholder: 'İPUCU',
    tagPlaceholder: 'BOMBA',
    scorePlaceholder: '9.0',
  },
  {
    id: 'hero_corner_badge',
    index: 4,
    name: 'Köşe Rozetli Başlık',
    category: 'hero',
    categoryLabel: 'Kahraman',
    description: 'Sol üstte net rozet, sol altta iki katmanlı yüksek kontrast başlık.',
    slots: [
      { id: 'main', label: 'Ana Görsel', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Tam ekran sahne' },
    ],
    supportsSubtitle: true,
    supportsBadge: true,
    supportsTag: false,
    supportsScore: false,
    supportsCompareLabels: false,
    supportsArrow: false,
    defaultAccent: '#FACC15',
    defaultSecondary: '#06B6D4',
    defaultBg: '#090B0E',
    titlePlaceholder: 'İLK BAKIŞ',
    badgePlaceholder: 'CANLI',
    tagPlaceholder: 'YENİ',
    scorePlaceholder: '#1',
  },
  {
    id: 'hero_diagonal_banner',
    index: 5,
    name: 'Çapraz Bantlı Vitrin',
    category: 'hero',
    categoryLabel: 'Kahraman',
    description: 'Tam ekran medya üzerinde dinamik çapraz kontrast şeridi ve başlık.',
    slots: [
      { id: 'main', label: 'Ana Görsel', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Tam ekran sahne' },
    ],
    supportsSubtitle: false,
    supportsBadge: true,
    supportsTag: true,
    supportsScore: false,
    supportsCompareLabels: false,
    supportsArrow: false,
    defaultAccent: '#EF4444',
    defaultSecondary: '#FACC15',
    defaultBg: '#0A0B0F',
    titlePlaceholder: 'HER ŞEY DEĞİŞTİ',
    badgePlaceholder: 'GÜNCELLEME',
    tagPlaceholder: 'BOMBA',
    scorePlaceholder: '99+',
  },
  {
    id: 'hero_cinema_frame',
    index: 6,
    name: 'Çerçeveli Sinematik',
    category: 'hero',
    categoryLabel: 'Kahraman',
    description: 'Koyu mat çerçeve içinde orijinal medya ve alt merkez sade başlık.',
    slots: [
      { id: 'main', label: 'Ana Görsel', rect: { x: 0.05, y: 0.06, w: 0.9, h: 0.72 }, hint: 'Çerçeve içi sahne' },
    ],
    supportsSubtitle: true,
    supportsBadge: true,
    supportsTag: false,
    supportsScore: false,
    supportsCompareLabels: false,
    supportsArrow: false,
    defaultAccent: '#06B6D4',
    defaultSecondary: '#E5E7EB',
    defaultBg: '#0B0D11',
    titlePlaceholder: 'BİR YILLIK EMEK',
    badgePlaceholder: 'BELGESEL',
    tagPlaceholder: 'YENİ',
    scorePlaceholder: '2026',
  },

  // ===== 2. KIYASLAMA / 2 MEDYALI DÜZENLER (5) =====
  {
    id: 'cmp_vs_duel',
    index: 7,
    name: 'VS Düellosu',
    category: 'compare',
    categoryLabel: 'Kıyaslama',
    description: 'İki eşit panel, ortada keskin VS rozeti ve üstte büyük başlık.',
    slots: [
      { id: 'left', label: 'Sol Görsel', rect: { x: 0, y: 0, w: 0.495, h: 1 }, hint: 'Birinci taraf' },
      { id: 'right', label: 'Sağ Görsel', rect: { x: 0.505, y: 0, w: 0.495, h: 1 }, hint: 'İkinci taraf' },
    ],
    supportsSubtitle: false,
    supportsBadge: false,
    supportsTag: false,
    supportsScore: false,
    supportsCompareLabels: true,
    supportsArrow: false,
    defaultAccent: '#EF4444',
    defaultSecondary: '#06B6D4',
    defaultBg: '#08090B',
    titlePlaceholder: 'HANGİSİ DAHA İYİ?',
    badgePlaceholder: 'VS',
    tagPlaceholder: 'BOMBA',
    scorePlaceholder: 'VS',
  },
  {
    id: 'cmp_before_after',
    index: 8,
    name: 'Öncesi / Sonrası',
    category: 'compare',
    categoryLabel: 'Kıyaslama',
    description: 'Sol ve sağ panelde ÖNCESİ/SONRASI etiketleri, altta ana başlık bandı.',
    slots: [
      { id: 'left', label: 'Öncesi', rect: { x: 0, y: 0, w: 0.495, h: 1 }, hint: 'Eski hal' },
      { id: 'right', label: 'Sonrası', rect: { x: 0.505, y: 0, w: 0.495, h: 1 }, hint: 'Yeni hal' },
    ],
    supportsSubtitle: false,
    supportsBadge: false,
    supportsTag: false,
    supportsScore: false,
    supportsCompareLabels: true,
    supportsArrow: false,
    defaultAccent: '#84CC16',
    defaultSecondary: '#94A3B8',
    defaultBg: '#090B0E',
    titlePlaceholder: 'İnanılmaz Dönüşüm',
    badgePlaceholder: 'YENİ',
    tagPlaceholder: 'YENİ',
    scorePlaceholder: '2X',
  },
  {
    id: 'cmp_vertical_split',
    index: 9,
    name: 'Dikey Bölünmüş Sahne',
    category: 'compare',
    categoryLabel: 'Kıyaslama',
    description: 'Ortada kontrast ayırıcı çizgi ve alt merkez yüzen başlık plakası.',
    slots: [
      { id: 'left', label: 'Sol Sahne', rect: { x: 0, y: 0, w: 0.49, h: 1 }, hint: 'Sol kare' },
      { id: 'right', label: 'Sağ Sahne', rect: { x: 0.51, y: 0, w: 0.49, h: 1 }, hint: 'Sağ kare' },
    ],
    supportsSubtitle: true,
    supportsBadge: true,
    supportsTag: false,
    supportsScore: false,
    supportsCompareLabels: false,
    supportsArrow: false,
    defaultAccent: '#06B6D4',
    defaultSecondary: '#F59E0B',
    defaultBg: '#0A0C10',
    titlePlaceholder: 'İKİ FARKLI DÜNYA',
    badgePlaceholder: 'KIYAS',
    tagPlaceholder: 'YENİ',
    scorePlaceholder: '2/2',
  },
  {
    id: 'cmp_diagonal_split',
    index: 10,
    name: 'Çapraz Bölünmüş Ekran',
    category: 'compare',
    categoryLabel: 'Kıyaslama',
    description: 'Dinamik çapraz kesimle ayrılan iki medya ve eğik vurgu şeridi.',
    slots: [
      { id: 'left', label: 'Sol Üst Sahne', rect: { x: 0, y: 0, w: 0.58, h: 1 }, hint: 'Sol çapraz' },
      { id: 'right', label: 'Sağ Alt Sahne', rect: { x: 0.42, y: 0, w: 0.58, h: 1 }, hint: 'Sağ çapraz' },
    ],
    supportsSubtitle: false,
    supportsBadge: true,
    supportsTag: true,
    supportsScore: false,
    supportsCompareLabels: false,
    supportsArrow: false,
    defaultAccent: '#A855F7',
    defaultSecondary: '#22D3EE',
    defaultBg: '#09090D',
    titlePlaceholder: 'BÜYÜK KAPIŞMA',
    badgePlaceholder: 'DÜELLO',
    tagPlaceholder: 'REKOR',
    scorePlaceholder: '9.8',
  },
  {
    id: 'cmp_main_pip',
    index: 11,
    name: 'Ana Ekran + Köşe Kare',
    category: 'compare',
    categoryLabel: 'Kıyaslama',
    description: 'Tam ekran ana sahne, sağ üstte çerçeveli küçük karşılaştırma karesi.',
    slots: [
      { id: 'main', label: 'Ana Ekran', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Arka ana sahne' },
      { id: 'inset', label: 'Köşe Kare', rect: { x: 0.67, y: 0.06, w: 0.28, h: 0.36 }, hint: 'Üst köşe detay' },
    ],
    supportsSubtitle: true,
    supportsBadge: true,
    supportsTag: false,
    supportsScore: false,
    supportsCompareLabels: false,
    supportsArrow: true,
    defaultAccent: '#06B6D4',
    defaultSecondary: '#FACC15',
    defaultBg: '#090B0E',
    titlePlaceholder: 'GİZLİ AYRINTI',
    badgePlaceholder: 'DETAY',
    tagPlaceholder: 'YENİ',
    scorePlaceholder: '+1',
  },

  // ===== 3. KOLAJ & VİTRİN / 3 MEDYALI DÜZENLER (4) =====
  {
    id: 'col_main_two_side',
    index: 12,
    name: 'Ana Görsel + 2 Yan Kare',
    category: 'collage',
    categoryLabel: 'Kolaj',
    description: 'Solda büyük ana vitrin, sağda alt alta 2 kare, sol altta başlık bandı.',
    slots: [
      { id: 'main', label: 'Ana Görsel', rect: { x: 0, y: 0, w: 0.65, h: 1 }, hint: 'Sol büyük alan' },
      { id: 'sideTop', label: 'Sağ Üst', rect: { x: 0.66, y: 0, w: 0.34, h: 0.49 }, hint: 'Üst yan kare' },
      { id: 'sideBottom', label: 'Sağ Alt', rect: { x: 0.66, y: 0.51, w: 0.34, h: 0.49 }, hint: 'Alt yan kare' },
    ],
    supportsSubtitle: true,
    supportsBadge: true,
    supportsTag: false,
    supportsScore: false,
    supportsCompareLabels: false,
    supportsArrow: false,
    defaultAccent: '#06B6D4',
    defaultSecondary: '#F59E0B',
    defaultBg: '#08090B',
    titlePlaceholder: '3 DEV ÖZELLİK',
    badgePlaceholder: 'VİTRİN',
    tagPlaceholder: 'YENİ',
    scorePlaceholder: '3/3',
  },
  {
    id: 'col_triple_strip',
    index: 13,
    name: 'Üçlü Yatay Şerit',
    category: 'collage',
    categoryLabel: 'Kolaj',
    description: '3 eşit dikey medya sütunu ve ortadan geçen güçlü başlık şeridi.',
    slots: [
      { id: 'one', label: '1. Sütun', rect: { x: 0, y: 0, w: 0.326, h: 1 }, hint: 'Sol kare' },
      { id: 'two', label: '2. Sütun', rect: { x: 0.337, y: 0, w: 0.326, h: 1 }, hint: 'Orta kare' },
      { id: 'three', label: '3. Sütun', rect: { x: 0.674, y: 0, w: 0.326, h: 1 }, hint: 'Sağ kare' },
    ],
    supportsSubtitle: false,
    supportsBadge: true,
    supportsTag: false,
    supportsScore: false,
    supportsCompareLabels: false,
    supportsArrow: false,
    defaultAccent: '#F59E0B',
    defaultSecondary: '#06B6D4',
    defaultBg: '#08090B',
    titlePlaceholder: 'EN İYİ 3 AN',
    badgePlaceholder: 'ÖZET',
    tagPlaceholder: 'TOP 3',
    scorePlaceholder: 'TOP 3',
  },
  {
    id: 'col_asymmetric_showcase',
    index: 14,
    name: 'Asimetrik Vitrin',
    category: 'collage',
    categoryLabel: 'Kolaj',
    description: 'Solda 2 yatay kare, sağda uzun dikey vitrin, sol üstte rozet ve alt başlık.',
    slots: [
      { id: 'leftTop', label: 'Sol Üst', rect: { x: 0.025, y: 0.04, w: 0.48, h: 0.44 }, hint: 'Sol üst kare' },
      { id: 'leftBottom', label: 'Sol Alt', rect: { x: 0.025, y: 0.51, w: 0.48, h: 0.44 }, hint: 'Sol alt kare' },
      { id: 'rightTall', label: 'Sağ Uzun', rect: { x: 0.525, y: 0.04, w: 0.45, h: 0.91 }, hint: 'Sağ vitrin' },
    ],
    supportsSubtitle: false,
    supportsBadge: true,
    supportsTag: true,
    supportsScore: false,
    supportsCompareLabels: false,
    supportsArrow: false,
    defaultAccent: '#06B6D4',
    defaultSecondary: '#A855F7',
    defaultBg: '#0C0E13',
    titlePlaceholder: 'HEPSİ TEK VİDEODA',
    badgePlaceholder: 'KOLAJ',
    tagPlaceholder: 'YENİ',
    scorePlaceholder: '3X',
  },
  {
    id: 'col_filmstrip_top',
    index: 15,
    name: 'Üst Kolaj + Alt Sahne',
    category: 'collage',
    categoryLabel: 'Kolaj',
    description: 'Üstte 2 eşit kare, altta geniş ana sahne ve orta birleşim başlığı.',
    slots: [
      { id: 'topLeft', label: 'Üst Sol', rect: { x: 0, y: 0, w: 0.495, h: 0.41 }, hint: 'Üst sol kare' },
      { id: 'topRight', label: 'Üst Sağ', rect: { x: 0.505, y: 0, w: 0.495, h: 0.41 }, hint: 'Üst sağ kare' },
      { id: 'bottomWide', label: 'Alt Geniş', rect: { x: 0, y: 0.425, w: 1, h: 0.575 }, hint: 'Alt geniş sahne' },
    ],
    supportsSubtitle: true,
    supportsBadge: false,
    supportsTag: false,
    supportsScore: false,
    supportsCompareLabels: false,
    supportsArrow: false,
    defaultAccent: '#22D3EE',
    defaultSecondary: '#F59E0B',
    defaultBg: '#08090B',
    titlePlaceholder: 'SÜREÇ VE SONUÇ',
    badgePlaceholder: 'SERİ',
    tagPlaceholder: 'YENİ',
    scorePlaceholder: '#1',
  },

  // ===== 4. OYUN & DEVLOG ODAKLI DÜZENLER (5) =====
  {
    id: 'game_reaction_frame',
    index: 16,
    name: 'Köşe Tepki Çerçeveli',
    category: 'gaming',
    categoryLabel: 'Oyun & Devlog',
    description: 'Tam ekran oyun karesi, sol altta kalın çerçeveli tepki karesi ve üst başlık.',
    slots: [
      { id: 'main', label: 'Oyun Sahnesi', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Ana oyun karesi' },
      { id: 'reaction', label: 'Tepki Karesi', rect: { x: 0.04, y: 0.49, w: 0.27, h: 0.44 }, hint: 'Yüz / tepki görseli' },
    ],
    supportsSubtitle: false,
    supportsBadge: true,
    supportsTag: false,
    supportsScore: false,
    supportsCompareLabels: false,
    supportsArrow: false,
    defaultAccent: '#FACC15',
    defaultSecondary: '#EF4444',
    defaultBg: '#08090B',
    titlePlaceholder: 'BUNA İNANAMADIM!',
    badgePlaceholder: 'TEPKİ',
    tagPlaceholder: 'BOMBA',
    scorePlaceholder: 'OHA!',
  },
  {
    id: 'game_arrow_focus',
    index: 17,
    name: 'Ok & Daire Vurgulu',
    category: 'gaming',
    categoryLabel: 'Oyun & Devlog',
    description: 'Hedef daire ve dikkat çekici ok ile belirli bir detayı öne çıkarır.',
    slots: [
      { id: 'main', label: 'Ana Görsel', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Tam ekran detay' },
    ],
    supportsSubtitle: false,
    supportsBadge: true,
    supportsTag: false,
    supportsScore: false,
    supportsCompareLabels: false,
    supportsArrow: true,
    defaultAccent: '#EF4444',
    defaultSecondary: '#FACC15',
    defaultBg: '#08090B',
    titlePlaceholder: 'ŞURAYA BAK!',
    badgePlaceholder: 'GİZLİ',
    tagPlaceholder: 'YENİ',
    scorePlaceholder: '!',
  },
  {
    id: 'game_score_counter',
    index: 18,
    name: 'Sayaç / Skor Rozetli',
    category: 'gaming',
    categoryLabel: 'Oyun & Devlog',
    description: 'Sağ üstte net skor veya gün sayacı kartı, sol altta güçlü başlık.',
    slots: [
      { id: 'main', label: 'Ana Görsel', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Tam ekran sahne' },
    ],
    supportsSubtitle: true,
    supportsBadge: true,
    supportsTag: false,
    supportsScore: true,
    supportsCompareLabels: false,
    supportsArrow: false,
    defaultAccent: '#06B6D4',
    defaultSecondary: '#FACC15',
    defaultBg: '#080A0E',
    titlePlaceholder: 'YENİ REKOR GELDİ',
    badgePlaceholder: 'SKOR',
    tagPlaceholder: 'REKOR',
    scorePlaceholder: '9.4/10',
  },
  {
    id: 'game_promo_tag',
    index: 19,
    name: 'Fiyat / Etiket Vurgulu',
    category: 'gaming',
    categoryLabel: 'Oyun & Devlog',
    description: 'Sağ üstte eğik parlak etiket (0 TL, BOMBA, YENİ) ve altta dev başlık.',
    slots: [
      { id: 'main', label: 'Ana Görsel', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Tam ekran vitrin' },
    ],
    supportsSubtitle: true,
    supportsBadge: false,
    supportsTag: true,
    supportsScore: false,
    supportsCompareLabels: false,
    supportsArrow: false,
    defaultAccent: '#84CC16',
    defaultSecondary: '#FACC15',
    defaultBg: '#090B0E',
    titlePlaceholder: 'TAM SÜRÜM YAYINDA',
    badgePlaceholder: 'YENİ',
    tagPlaceholder: '0 TL',
    scorePlaceholder: '0 TL',
  },
  {
    id: 'game_dynamic_tilt',
    index: 20,
    name: 'Dinamik Eğik Başlık',
    category: 'gaming',
    categoryLabel: 'Oyun & Devlog',
    description: 'Hafif açılı medya kartı üzerinde çarpıcı eğik başlık plakası.',
    slots: [
      { id: 'main', label: 'Ana Görsel', rect: { x: 0.31, y: 0.06, w: 0.65, h: 0.88 }, hint: 'Açılı vitrin karesi' },
    ],
    supportsSubtitle: false,
    supportsBadge: true,
    supportsTag: true,
    supportsScore: false,
    supportsCompareLabels: false,
    supportsArrow: false,
    defaultAccent: '#06B6D4',
    defaultSecondary: '#F59E0B',
    defaultBg: '#0A0D13',
    titlePlaceholder: 'SINIRLARI ZORLADIK',
    badgePlaceholder: 'DEVLOG',
    tagPlaceholder: 'YENİ',
    scorePlaceholder: '#1',
  },
];

const TEMPLATE_MAP = new Map<ThumbnailLayoutId, ThumbnailTemplateSpec>(
  THUMBNAIL_TEMPLATES.map((t) => [t.id, t])
);

export function getThumbnailTemplateById(id: ThumbnailLayoutId): ThumbnailTemplateSpec {
  return TEMPLATE_MAP.get(id) ?? THUMBNAIL_TEMPLATES[0];
}

export function getThumbnailTemplatesByCategory(
  category: 'all' | ThumbnailCategory
): ThumbnailTemplateSpec[] {
  if (category === 'all') return [...THUMBNAIL_TEMPLATES];
  return THUMBNAIL_TEMPLATES.filter((t) => t.category === category);
}

export function createInitialThumbnailDraft(params?: {
  templateId?: ThumbnailLayoutId;
  projectTitle?: string;
  firstImageMediaId?: string;
  firstImageUrl?: string;
  firstImageName?: string;
}): ThumbnailDraftState {
  const tpl = getThumbnailTemplateById(params?.templateId ?? 'hero_left_text');
  const slots: Record<string, ThumbnailMediaSlotValue> = {};
  if (params?.firstImageMediaId && params?.firstImageUrl && tpl.slots[0]) {
    slots[tpl.slots[0].id] = {
      mediaId: params.firstImageMediaId,
      sourceUrl: params.firstImageUrl,
      sourceName: params.firstImageName,
      isTempObjectUrl: false,
    };
  }
  return {
    templateId: tpl.id,
    title: sanitizeThumbnailText(params?.projectTitle ?? '', 56),
    subtitle: '',
    badge: '',
    tag: '',
    score: '',
    leftLabel: 'ÖNCESİ',
    rightLabel: 'SONRASI',
    accentColor: tpl.defaultAccent,
    secondaryColor: tpl.defaultSecondary,
    bgColor: tpl.defaultBg,
    showSafeArea: true,
    exportFormat: 'jpeg',
    slots,
  };
}

/**
 * Strips known fake placeholder strings and keeps Turkish characters intact.
 */
const FORBIDDEN_PLACEHOLDER_PATTERNS = [
  /\bkanal\s+ad[ıi]n[ıi]z\b/gi,
  /@\s*kanal\b/gi,
  /\blorem\s+ipsum\b/gi,
  /\blorem\b/gi,
  /\btbd\b/gi,
];

export function sanitizeThumbnailText(raw: string, maxLen = 64): string {
  let out = (raw || '').replace(/\s+/g, ' ').trim();
  for (const re of FORBIDDEN_PLACEHOLDER_PATTERNS) {
    out = out.replace(re, '').replace(/\s{2,}/g, ' ').trim();
  }
  if (out.length > maxLen) {
    out = out.slice(0, maxLen).trim();
  }
  return out;
}

export function validateThumbnailDraft(draft: ThumbnailDraftState): {
  valid: boolean;
  filledSlotCount: number;
  requiredSlotCount: number;
  warnings: string[];
} {
  const tpl = getThumbnailTemplateById(draft.templateId);
  const requiredSlotCount = tpl.slots.length;
  let filledSlotCount = 0;
  for (const slot of tpl.slots) {
    const val = draft.slots[slot.id];
    if (val && (val.sourceUrl || val.mediaId)) {
      filledSlotCount += 1;
    }
  }
  const warnings: string[] = [];
  if (filledSlotCount === 0) {
    warnings.push('En az bir medya yuvasına görsel veya video karesi seçin.');
  } else if (filledSlotCount < requiredSlotCount) {
    warnings.push(`${requiredSlotCount - filledSlotCount} boş medya yuvası kaldı.`);
  }
  const cleanTitle = sanitizeThumbnailText(draft.title, 64);
  if (!cleanTitle) {
    warnings.push('Dikkat çekici kısa bir kapak başlığı yazabilirsiniz.');
  }
  return {
    valid: filledSlotCount > 0,
    filledSlotCount,
    requiredSlotCount,
    warnings,
  };
}

export function formatThumbnailFileName(
  title: string,
  format: ThumbnailExportFormat,
  templateId?: ThumbnailLayoutId
): string {
  const base = (title || templateId || 'wero-kapak')
    .toLocaleLowerCase('tr-TR')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  const stem = base || 'wero-kapak';
  const ext = format === 'png' ? 'png' : 'jpg';
  return `${stem}-kapak-1280x720.${ext}`;
}

export interface WrappedTextFitResult {
  fontSize: number;
  lines: string[];
  lineHeight: number;
}

/**
 * Pure word-boundary line wrapper that shrinks font size until the text fits
 * cleanly without cutting any Turkish word in the middle.
 */
export function fitThumbnailTextLines(params: {
  text: string;
  maxWidth: number;
  maxHeight: number;
  maxFontSize: number;
  minFontSize: number;
  maxLines: number;
  measureTextWidth: (str: string, fontSize: number) => number;
  lineHeightFactor?: number;
}): WrappedTextFitResult {
  const clean = (params.text || '').replace(/\s+/g, ' ').trim();
  const lhFactor = params.lineHeightFactor ?? 1.08;
  if (!clean) {
    return {
      fontSize: params.maxFontSize,
      lines: [],
      lineHeight: Math.round(params.maxFontSize * lhFactor),
    };
  }

  const words = clean.split(' ');
  const wrapWithSize = (fontSize: number): { lines: string[]; overflowedWidth: boolean } => {
    const lines: string[] = [];
    let current = '';
    let overflowedWidth = false;

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (params.measureTextWidth(candidate, fontSize) <= params.maxWidth) {
        current = candidate;
      } else {
        if (current) {
          lines.push(current);
          current = word;
        } else {
          // Single word exceeds width -> mark overflow so we keep shrinking instead of splitting mid-word
          lines.push(word);
          current = '';
          overflowedWidth = true;
        }
        if (params.measureTextWidth(word, fontSize) > params.maxWidth) {
          overflowedWidth = true;
        }
      }
    }
    if (current) {
      lines.push(current);
    }
    return { lines, overflowedWidth };
  };

  let chosenSize = params.minFontSize;
  let chosenLines: string[] = [clean];

  for (let size = Math.round(params.maxFontSize); size >= Math.round(params.minFontSize); size -= 2) {
    const { lines, overflowedWidth } = wrapWithSize(size);
    const totalHeight = lines.length * size * lhFactor;
    if (!overflowedWidth && lines.length <= params.maxLines && totalHeight <= params.maxHeight) {
      chosenSize = size;
      chosenLines = lines;
      break;
    }
    // Keep best candidate at current step in case even minFontSize slightly overflows
    chosenSize = size;
    chosenLines = lines;
  }

  if (chosenLines.length > params.maxLines) {
    const kept = chosenLines.slice(0, params.maxLines);
    kept[params.maxLines - 1] = chosenLines.slice(params.maxLines - 1).join(' ');
    // Ensure last line fits width if possible
    while (
      kept[params.maxLines - 1].includes(' ') &&
      params.measureTextWidth(kept[params.maxLines - 1], chosenSize) > params.maxWidth
    ) {
      const parts = kept[params.maxLines - 1].split(' ');
      parts.pop();
      kept[params.maxLines - 1] = parts.join(' ');
    }
    chosenLines = kept;
  }

  return {
    fontSize: chosenSize,
    lines: chosenLines,
    lineHeight: Math.round(chosenSize * lhFactor),
  };
}

export const THUMBNAIL_JPEG_QUALITY_LADDER: readonly number[] = [
  0.92, 0.86, 0.8, 0.74, 0.68, 0.6, 0.52, 0.45,
];

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
