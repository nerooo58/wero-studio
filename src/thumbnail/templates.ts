export const THUMBNAIL_WIDTH = 1280;
export const THUMBNAIL_HEIGHT = 720;
export const YOUTUBE_THUMBNAIL_MAX_BYTES = 2 * 1024 * 1024; // 2 MB

export type ThumbnailCategory = 'minimal' | 'split' | 'viral' | 'depth';

export type ThumbnailExportFormat = 'jpeg' | 'png';

export type ThumbnailLayoutId =
  | 'tl_two_line_yellow'
  | 'tl_two_line_red_strip'
  | 'tl_question_hero'
  | 'tc_single_line'
  | 'tc_two_color'
  | 'top_yellow_banner_vs'
  | 'tr_sharp_white'
  | 'tr_two_color'
  | 'bc_two_color'
  | 'bl_title_tilted_tag'
  | 'split_diagonal_glow'
  | 'split_vertical_vs'
  | 'collage_triple_clean'
  | 'behind_big_tilt_text'
  | 'bl_single_word_mystery'
  | 'tr_logo_tilt_number'
  | 'bl_two_choices'
  | 'center_focus_vignette'
  | 'left_char_right_screen'
  | 'cinematic_top_bottom';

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
  hint: string;
}

export interface ThumbnailForegroundSpec {
  anchor: 'right' | 'left' | 'center';
  /** Approximate max box (normalized 0..1) where optional transparent PNG is contained cleanly */
  box: NormalizedRect;
  hint: string;
}

export interface ThumbnailTemplateSpec {
  id: ThumbnailLayoutId;
  index: number; // 1..20
  name: string;
  category: ThumbnailCategory;
  categoryLabel: string;
  description: string;
  /** Full-bleed edge-to-edge background media slots (1, 2, or 3) */
  slots: ThumbnailSlotSpec[];
  /** Optional transparent PNG character / mascot / logo foreground slot */
  foreground: ThumbnailForegroundSpec;
  supportsTag: boolean;
  supportsNumber: boolean;
  supportsChoices: boolean;
  /** True when the giant headline sits deliberately behind the optional foreground PNG */
  textBehindForeground?: boolean;
  /** Default single accent color matching the template's viral mood */
  defaultAccentColor: string;
  titlePlaceholder: string;
  accentPlaceholder: string;
  tagPlaceholder: string;
  numberPlaceholder: string;
}

export interface ThumbnailMediaSlotValue {
  mediaId?: string;
  sourceUrl?: string;
  sourceName?: string;
  isTempObjectUrl?: boolean;
}

export interface ThumbnailFocusOverlay {
  /** Big high-contrast red arrow */
  showArrow?: boolean;
  /** Normalized position (0.08..0.92) and angle in degrees */
  arrowPos?: { x: number; y: number; angleDeg?: number };
  /** Giant question mark "?" */
  showQuestionMark?: boolean;
  /** Normalized position (0.08..0.92) */
  questionPos?: { x: number; y: number };
  /** "Öncesi / Sonrası" vertical split comparison mode */
  showBeforeAfter?: boolean;
  beforeLabel?: string;
  afterLabel?: string;
}

export interface ThumbnailDraftState {
  templateId: ThumbnailLayoutId;
  /** Ana Yazı (Beyaz) */
  title: string;
  /** Vurgu Yazısı (Renkli) */
  accentText: string;
  /** Optional tiny tilted tag (e.g. PART 2, YENİ) */
  tag: string;
  /** Optional big number/label (e.g. #1, 2, 99) */
  bigNumber: string;
  /** Optional two clean choice labels (for bl_two_choices) */
  choiceLeft: string;
  choiceRight: string;
  accentColor: string;
  showSafeArea: boolean;
  exportFormat: ThumbnailExportFormat;
  /** Background media slots keyed by slot.id */
  slots: Record<string, ThumbnailMediaSlotValue>;
  /** Optional transparent PNG foreground character/mascot/logo */
  foregroundMedia?: ThumbnailMediaSlotValue;
  /** Optional toggleable viral focus overlays (zero filter on user media) */
  focusOverlay?: ThumbnailFocusOverlay;
}

export const THUMBNAIL_CATEGORY_LABELS: Record<'all' | ThumbnailCategory, string> = {
  all: 'Tümü (20)',
  minimal: 'Sade Dev (7)',
  viral: 'Yüksek Etki (6)',
  split: 'Bölünmüş & Kolaj (4)',
  depth: 'Karakter & Derinlik (3)',
};

/** 6 one-tap high-contrast accent colors requested for Ana/Vurgu text */
export const THUMBNAIL_ACCENT_SWATCHES: ReadonlyArray<{
  id: string;
  name: string;
  hex: string;
  textOnSolid: string;
}> = [
  { id: 'yellow', name: 'Sarı', hex: '#FACC15', textOnSolid: '#08090B' },
  { id: 'red', name: 'Kırmızı', hex: '#EF4444', textOnSolid: '#FFFFFF' },
  { id: 'purple', name: 'Mor', hex: '#A855F7', textOnSolid: '#FFFFFF' },
  { id: 'cyan', name: 'Camgöbeği', hex: '#06B6D4', textOnSolid: '#050B0E' },
  { id: 'green', name: 'Yeşil', hex: '#22C55E', textOnSolid: '#051008' },
  { id: 'white', name: 'Beyaz', hex: '#FFFFFF', textOnSolid: '#08090B' },
];

export const THUMBNAIL_QUICK_TAGS: readonly string[] = [
  'YENİ',
  'PART 2',
  '0 TL',
  'BOMBA',
  'CANLI',
  'FINAL',
];

export function getContrastingTextColor(hex: string): string {
  const match = THUMBNAIL_ACCENT_SWATCHES.find(
    (s) => s.hex.toLowerCase() === (hex || '').toLowerCase()
  );
  if (match) return match.textOnSolid;
  const clean = (hex || '').replace('#', '');
  if (clean.length !== 6) return '#08090B';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.56 ? '#08090B' : '#FFFFFF';
}

export const THUMBNAIL_TEMPLATES: readonly ThumbnailTemplateSpec[] = [
  // 1
  {
    id: 'tl_two_line_yellow',
    index: 1,
    name: 'Sol Üst Dev 2 Satır',
    category: 'minimal',
    categoryLabel: 'Sade Dev',
    description: 'Tam ekran sahne üzerinde sol üstte dev beyaz + sarı vurgu kelime.',
    slots: [{ id: 'bg', label: 'Arka Plan', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Tam ekran sahne' }],
    foreground: { anchor: 'right', box: { x: 0.56, y: 0.08, w: 0.42, h: 0.92 }, hint: 'Sağ alt/orta karakter PNG' },
    supportsTag: false,
    supportsNumber: false,
    supportsChoices: false,
    defaultAccentColor: '#FACC15',
    titlePlaceholder: 'BUNA HAZIR',
    accentPlaceholder: 'MISIN?',
    tagPlaceholder: 'YENİ',
    numberPlaceholder: '#1',
  },
  // 2
  {
    id: 'tl_two_line_red_strip',
    index: 2,
    name: 'Sol Üst Kırmızı Şerit',
    category: 'viral',
    categoryLabel: 'Yüksek Etki',
    description: 'Beyaz üst satır + tek satır parlak kırmızı/renkli vurgu bandı.',
    slots: [{ id: 'bg', label: 'Arka Plan', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Tam ekran sahne' }],
    foreground: { anchor: 'right', box: { x: 0.58, y: 0.08, w: 0.40, h: 0.92 }, hint: 'Sağ ön plan PNG' },
    supportsTag: false,
    supportsNumber: false,
    supportsChoices: false,
    defaultAccentColor: '#EF4444',
    titlePlaceholder: 'KİMSE GÖRMÜYOR',
    accentPlaceholder: 'SANIYORSUN',
    tagPlaceholder: 'YENİ',
    numberPlaceholder: '2',
  },
  // 3
  {
    id: 'tl_question_hero',
    index: 3,
    name: 'Sol Üst Dev Soru',
    category: 'minimal',
    categoryLabel: 'Sade Dev',
    description: 'Sol üstte saf beyaz dev soru başlığı, sağda tertemiz aksiyon alanı.',
    slots: [{ id: 'bg', label: 'Arka Plan', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Tam ekran sahne' }],
    foreground: { anchor: 'right', box: { x: 0.54, y: 0.06, w: 0.44, h: 0.94 }, hint: 'Sağ tepki PNG' },
    supportsTag: false,
    supportsNumber: false,
    supportsChoices: false,
    defaultAccentColor: '#FFFFFF',
    titlePlaceholder: 'NEDEN',
    accentPlaceholder: 'OLDU?',
    tagPlaceholder: 'YENİ',
    numberPlaceholder: '?',
  },
  // 4
  {
    id: 'tc_single_line',
    index: 4,
    name: 'Üst Orta Dev Tek Satır',
    category: 'minimal',
    categoryLabel: 'Sade Dev',
    description: 'Tam ekran aksiyon sahnesi üstünde ortalı dev beyaz tek satır başlık.',
    slots: [{ id: 'bg', label: 'Arka Plan', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Tam ekran karanlık/aksiyon' }],
    foreground: { anchor: 'center', box: { x: 0.25, y: 0.24, w: 0.50, h: 0.76 }, hint: 'Orta alt karakter PNG' },
    supportsTag: false,
    supportsNumber: false,
    supportsChoices: false,
    defaultAccentColor: '#FFFFFF',
    titlePlaceholder: 'SONUNDA BAŞARDIK',
    accentPlaceholder: '',
    tagPlaceholder: 'YENİ',
    numberPlaceholder: '#1',
  },
  // 5
  {
    id: 'tc_two_color',
    index: 5,
    name: 'Üst Orta İki Renk',
    category: 'minimal',
    categoryLabel: 'Sade Dev',
    description: 'Tam ekran üzerinde üst ortada beyaz + renkli iki kelimelik dev vurgu.',
    slots: [{ id: 'bg', label: 'Arka Plan', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Tam ekran sahne' }],
    foreground: { anchor: 'center', box: { x: 0.24, y: 0.26, w: 0.52, h: 0.74 }, hint: 'Alt orta karakter PNG' },
    supportsTag: false,
    supportsNumber: false,
    supportsChoices: false,
    defaultAccentColor: '#FACC15',
    titlePlaceholder: 'EN İYİ',
    accentPlaceholder: 'TAKTİK',
    tagPlaceholder: 'YENİ',
    numberPlaceholder: '10',
  },
  // 6
  {
    id: 'top_yellow_banner_vs',
    index: 6,
    name: 'Üst Sarı Bant + VS',
    category: 'split',
    categoryLabel: 'Bölünmüş & Kolaj',
    description: 'Üstte tam genişlik sarı bantta siyah yazı, altta iki tam ekran sahne.',
    slots: [
      { id: 'left', label: 'Sol Sahne', rect: { x: 0, y: 0.19, w: 0.5, h: 0.81 }, hint: 'Sol taraf' },
      { id: 'right', label: 'Sağ Sahne', rect: { x: 0.5, y: 0.19, w: 0.5, h: 0.81 }, hint: 'Sağ taraf' },
    ],
    foreground: { anchor: 'center', box: { x: 0.34, y: 0.30, w: 0.32, h: 0.70 }, hint: 'Orta karakter PNG' },
    supportsTag: false,
    supportsNumber: false,
    supportsChoices: false,
    defaultAccentColor: '#FACC15',
    titlePlaceholder: 'HANGİSİ DAHA İYİ?',
    accentPlaceholder: '',
    tagPlaceholder: 'VS',
    numberPlaceholder: 'VS',
  },
  // 7
  {
    id: 'tr_sharp_white',
    index: 7,
    name: 'Sağ Üst Keskin Beyaz',
    category: 'minimal',
    categoryLabel: 'Sade Dev',
    description: 'Solda ana olay, sağ üstte derin gölgeli saf beyaz keskin başlık.',
    slots: [{ id: 'bg', label: 'Arka Plan', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Sol/orta odaklı sahne' }],
    foreground: { anchor: 'left', box: { x: 0.02, y: 0.08, w: 0.42, h: 0.92 }, hint: 'Sol ön plan PNG' },
    supportsTag: false,
    supportsNumber: false,
    supportsChoices: false,
    defaultAccentColor: '#FFFFFF',
    titlePlaceholder: 'GİZLİ',
    accentPlaceholder: 'DETAY',
    tagPlaceholder: 'YENİ',
    numberPlaceholder: '1',
  },
  // 8
  {
    id: 'tr_two_color',
    index: 8,
    name: 'Sağ Üst İki Renk',
    category: 'viral',
    categoryLabel: 'Yüksek Etki',
    description: 'Altta ve solda geniş sahne, sağ üstte beyaz + renkli net başlık.',
    slots: [{ id: 'bg', label: 'Arka Plan', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Tam ekran sahne' }],
    foreground: { anchor: 'left', box: { x: 0.02, y: 0.10, w: 0.42, h: 0.90 }, hint: 'Sol karakter PNG' },
    supportsTag: false,
    supportsNumber: false,
    supportsChoices: false,
    defaultAccentColor: '#FACC15',
    titlePlaceholder: 'BÜYÜK',
    accentPlaceholder: 'DEĞİŞİM',
    tagPlaceholder: 'YENİ',
    numberPlaceholder: '2',
  },
  // 9
  {
    id: 'bc_two_color',
    index: 9,
    name: 'Alt Orta İki Renk',
    category: 'viral',
    categoryLabel: 'Yüksek Etki',
    description: 'Üstte temiz sahne, altta merkezde dev beyaz + sarı/yeşil vurgu başlık.',
    slots: [{ id: 'bg', label: 'Arka Plan', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Tam ekran üst sahne' }],
    foreground: { anchor: 'center', box: { x: 0.30, y: 0.04, w: 0.40, h: 0.68 }, hint: 'Üst orta karakter PNG' },
    supportsTag: false,
    supportsNumber: false,
    supportsChoices: false,
    defaultAccentColor: '#22C55E',
    titlePlaceholder: '0 TL İLE',
    accentPlaceholder: 'BAŞLADIK',
    tagPlaceholder: '0 TL',
    numberPlaceholder: '0',
  },
  // 10
  {
    id: 'bl_title_tilted_tag',
    index: 10,
    name: 'Alt Sol + Eğik Etiket',
    category: 'viral',
    categoryLabel: 'Yüksek Etki',
    description: 'Sol üstte tek eğik PART 2 / YENİ etiketi, sol altta dev başlık.',
    slots: [{ id: 'bg', label: 'Arka Plan', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Tam ekran sahne' }],
    foreground: { anchor: 'right', box: { x: 0.56, y: 0.06, w: 0.42, h: 0.94 }, hint: 'Sağ karakter PNG' },
    supportsTag: true,
    supportsNumber: false,
    supportsChoices: false,
    defaultAccentColor: '#FACC15',
    titlePlaceholder: 'GERİ',
    accentPlaceholder: 'DÖNDÜK',
    tagPlaceholder: 'PART 2',
    numberPlaceholder: '2',
  },
  // 11
  {
    id: 'split_diagonal_glow',
    index: 11,
    name: 'Çapraz Işıklı Bölünmüş',
    category: 'split',
    categoryLabel: 'Bölünmüş & Kolaj',
    description: 'Çapraz ışıklı ince çizgiyle ayrılmış 2 tam ekran sahne ve sol üst başlık.',
    slots: [
      { id: 'left', label: 'Sol Sahne', rect: { x: 0, y: 0, w: 0.58, h: 1 }, hint: 'Sol çapraz' },
      { id: 'right', label: 'Sağ Sahne', rect: { x: 0.42, y: 0, w: 0.58, h: 1 }, hint: 'Sağ çapraz' },
    ],
    foreground: { anchor: 'center', box: { x: 0.36, y: 0.20, w: 0.28, h: 0.80 }, hint: 'Orta karakter PNG' },
    supportsTag: false,
    supportsNumber: false,
    supportsChoices: false,
    defaultAccentColor: '#06B6D4',
    titlePlaceholder: 'ESKİ VS',
    accentPlaceholder: 'YENİ',
    tagPlaceholder: 'VS',
    numberPlaceholder: 'VS',
  },
  // 12
  {
    id: 'split_vertical_vs',
    index: 12,
    name: 'Dikey VS + Orta Karakter',
    category: 'split',
    categoryLabel: 'Bölünmüş & Kolaj',
    description: 'Ortadan ikiye bölünmüş 2 sahne, üstte beyaz başlık, merkezde karakter PNG.',
    slots: [
      { id: 'left', label: 'Sol Sahne', rect: { x: 0, y: 0, w: 0.5, h: 1 }, hint: 'Sol taraf' },
      { id: 'right', label: 'Sağ Sahne', rect: { x: 0.5, y: 0, w: 0.5, h: 1 }, hint: 'Sağ taraf' },
    ],
    foreground: { anchor: 'center', box: { x: 0.31, y: 0.22, w: 0.38, h: 0.78 }, hint: 'Ortada öne çıkan PNG' },
    supportsTag: false,
    supportsNumber: false,
    supportsChoices: false,
    defaultAccentColor: '#EF4444',
    titlePlaceholder: 'KİM KAZANIR?',
    accentPlaceholder: '',
    tagPlaceholder: 'VS',
    numberPlaceholder: 'VS',
  },
  // 13
  {
    id: 'collage_triple_clean',
    index: 13,
    name: 'Üçlü Temiz Kolaj',
    category: 'split',
    categoryLabel: 'Bölünmüş & Kolaj',
    description: 'Ana arka plan + altta/solda 2 keskin parça, üst sağda 2 renk dev başlık.',
    slots: [
      { id: 'bg', label: 'Ana Sahne', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Tam ekran arka plan' },
      { id: 'slice1', label: 'Sol Alt Kare', rect: { x: 0, y: 0.55, w: 0.33, h: 0.45 }, hint: 'Sol keskin parça' },
      { id: 'slice2', label: 'Orta Alt Kare', rect: { x: 0.335, y: 0.55, w: 0.33, h: 0.45 }, hint: 'Orta keskin parça' },
    ],
    foreground: { anchor: 'right', box: { x: 0.64, y: 0.24, w: 0.34, h: 0.76 }, hint: 'Sağ karakter PNG' },
    supportsTag: false,
    supportsNumber: false,
    supportsChoices: false,
    defaultAccentColor: '#FACC15',
    titlePlaceholder: '3 BÜYÜK',
    accentPlaceholder: 'YENİLİK',
    tagPlaceholder: 'TOP 3',
    numberPlaceholder: '3',
  },
  // 14
  {
    id: 'behind_big_tilt_text',
    index: 14,
    name: 'Arkada Dev Eğik Yazı',
    category: 'depth',
    categoryLabel: 'Karakter & Derinlik',
    description: 'Ön plan karakter/nesne katmanının hemen arkasında kalan dev eğik başlık.',
    slots: [{ id: 'bg', label: 'Arka Plan', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Tam ekran sahne' }],
    foreground: { anchor: 'center', box: { x: 0.22, y: 0.08, w: 0.56, h: 0.92 }, hint: 'Yazı önüne geçen PNG' },
    supportsTag: false,
    supportsNumber: false,
    supportsChoices: false,
    textBehindForeground: true,
    defaultAccentColor: '#A855F7',
    titlePlaceholder: 'EFSANE',
    accentPlaceholder: 'GÜN',
    tagPlaceholder: 'YENİ',
    numberPlaceholder: '#1',
  },
  // 15
  {
    id: 'bl_single_word_mystery',
    index: 15,
    name: 'Sol Alt Gizem Tek Kelime',
    category: 'minimal',
    categoryLabel: 'Sade Dev',
    description: 'Karanlık gerilim/gizem hissi veren sol altta tek dev beyaz kelime.',
    slots: [{ id: 'bg', label: 'Arka Plan', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Tam ekran atmosfer' }],
    foreground: { anchor: 'right', box: { x: 0.54, y: 0.06, w: 0.44, h: 0.94 }, hint: 'Sağ gizemli PNG' },
    supportsTag: false,
    supportsNumber: false,
    supportsChoices: false,
    defaultAccentColor: '#FFFFFF',
    titlePlaceholder: 'KAÇIŞ',
    accentPlaceholder: '',
    tagPlaceholder: '',
    numberPlaceholder: '',
  },
  // 16
  {
    id: 'tr_logo_tilt_number',
    index: 16,
    name: 'Eğik Başlık + Dev Rakam',
    category: 'viral',
    categoryLabel: 'Yüksek Etki',
    description: 'Oyun logosu havasında eğik konturlu başlık ve sağında dev sarı rakam.',
    slots: [{ id: 'bg', label: 'Arka Plan', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Tam ekran oyun sahnesi' }],
    foreground: { anchor: 'left', box: { x: 0.02, y: 0.14, w: 0.40, h: 0.86 }, hint: 'Sol karakter PNG' },
    supportsTag: false,
    supportsNumber: true,
    supportsChoices: false,
    defaultAccentColor: '#FACC15',
    titlePlaceholder: 'OYUN',
    accentPlaceholder: 'BÖLÜM',
    tagPlaceholder: 'YENİ',
    numberPlaceholder: '2',
  },
  // 17
  {
    id: 'bl_two_choices',
    index: 17,
    name: 'Alt Sol İki Seçim',
    category: 'viral',
    categoryLabel: 'Yüksek Etki',
    description: 'Tam ekran sahne + sol altta başlık ve iki sade seçim etiketi.',
    slots: [{ id: 'bg', label: 'Arka Plan', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Tam ekran sahne' }],
    foreground: { anchor: 'right', box: { x: 0.56, y: 0.06, w: 0.42, h: 0.94 }, hint: 'Sağ karakter PNG' },
    supportsTag: false,
    supportsNumber: false,
    supportsChoices: true,
    defaultAccentColor: '#06B6D4',
    titlePlaceholder: 'SEÇİMİNİ',
    accentPlaceholder: 'YAP',
    tagPlaceholder: '',
    numberPlaceholder: '',
  },
  // 18
  {
    id: 'center_focus_vignette',
    index: 18,
    name: 'Merkez Odak + Üst Başlık',
    category: 'depth',
    categoryLabel: 'Karakter & Derinlik',
    description: 'Yumuşak dairesel kenar karartması ile merkezdeki olayı öne çıkarır.',
    slots: [{ id: 'bg', label: 'Arka Plan', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Merkez odaklı sahne' }],
    foreground: { anchor: 'center', box: { x: 0.28, y: 0.22, w: 0.44, h: 0.78 }, hint: 'Merkez odak PNG' },
    supportsTag: false,
    supportsNumber: false,
    supportsChoices: false,
    defaultAccentColor: '#FACC15',
    titlePlaceholder: 'TEK',
    accentPlaceholder: 'ŞANS',
    tagPlaceholder: 'YENİ',
    numberPlaceholder: '1',
  },
  // 19
  {
    id: 'left_char_right_screen',
    index: 19,
    name: 'Sol Karakter + Sağ Ekran',
    category: 'depth',
    categoryLabel: 'Karakter & Derinlik',
    description: 'Solda temiz ön plan karakter, sağda ana sahne, sol üstte 2 renk başlık.',
    slots: [{ id: 'bg', label: 'Sağ Ana Sahne', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Tam ekran sağ odaklı sahne' }],
    foreground: { anchor: 'left', box: { x: 0.02, y: 0.20, w: 0.40, h: 0.80 }, hint: 'Sol ön plan karakter PNG' },
    supportsTag: false,
    supportsNumber: false,
    supportsChoices: false,
    defaultAccentColor: '#FACC15',
    titlePlaceholder: 'BUNA BAK',
    accentPlaceholder: 'ŞİMDİ',
    tagPlaceholder: 'YENİ',
    numberPlaceholder: '#1',
  },
  // 20
  {
    id: 'cinematic_top_bottom',
    index: 20,
    name: 'Sinematik Boşluklu Sade',
    category: 'minimal',
    categoryLabel: 'Sade Dev',
    description: 'En sade viral anlatım kapağı: üstte geniş nefes alanı, tek güçlü başlık.',
    slots: [{ id: 'bg', label: 'Arka Plan', rect: { x: 0, y: 0, w: 1, h: 1 }, hint: 'Geniş sinematik kare' }],
    foreground: { anchor: 'center', box: { x: 0.26, y: 0.26, w: 0.48, h: 0.74 }, hint: 'Alt orta PNG (isteğe bağlı)' },
    supportsTag: false,
    supportsNumber: false,
    supportsChoices: false,
    defaultAccentColor: '#06B6D4',
    titlePlaceholder: 'HER ŞEY',
    accentPlaceholder: 'DEĞİŞTİ',
    tagPlaceholder: '',
    numberPlaceholder: '',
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

/** Splits a short headline into clean (white primary, colored accent) halves when desired */
export function splitHeadlineForDualColor(raw: string): { primary: string; accent: string } {
  const words = sanitizeThumbnailText(raw, 48).split(' ').filter(Boolean);
  if (words.length <= 1) {
    return { primary: words[0] ?? '', accent: '' };
  }
  const accent = words.pop() ?? '';
  return { primary: words.join(' '), accent };
}

export function createInitialThumbnailDraft(params?: {
  templateId?: ThumbnailLayoutId;
  projectTitle?: string;
  firstImageMediaId?: string;
  firstImageUrl?: string;
  firstImageName?: string;
}): ThumbnailDraftState {
  const tpl = getThumbnailTemplateById(params?.templateId ?? 'tl_two_line_yellow');
  const slots: Record<string, ThumbnailMediaSlotValue> = {};
  if (params?.firstImageMediaId && params?.firstImageUrl && tpl.slots[0]) {
    slots[tpl.slots[0].id] = {
      mediaId: params.firstImageMediaId,
      sourceUrl: params.firstImageUrl,
      sourceName: params.firstImageName,
      isTempObjectUrl: false,
    };
  }
  const cleanProjectTitle = sanitizeThumbnailText(params?.projectTitle ?? '', 44);
  return {
    templateId: tpl.id,
    title: cleanProjectTitle,
    accentText: '',
    tag: '',
    bigNumber: '',
    choiceLeft: 'EVET',
    choiceRight: 'HAYIR',
    accentColor: tpl.defaultAccentColor,
    showSafeArea: true,
    exportFormat: 'jpeg',
    slots,
  };
}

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
    warnings.push('En az bir arka plan görseli veya video karesi seçin.');
  } else if (filledSlotCount < requiredSlotCount) {
    warnings.push(`${requiredSlotCount - filledSlotCount} boş arka plan yuvası kaldı.`);
  }
  if (!sanitizeThumbnailText(draft.title, 64) && !sanitizeThumbnailText(draft.accentText, 48)) {
    warnings.push('Kısa ve cesur 2–3 kelimelik başlık yazabilirsiniz.');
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
 * Word-boundary line wrapper that shrinks font size until the text fits cleanly
 * without splitting any Turkish word mid-character.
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
  const lhFactor = params.lineHeightFactor ?? 0.96;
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
          lines.push(word);
          current = '';
          overflowedWidth = true;
        }
        if (params.measureTextWidth(word, fontSize) > params.maxWidth) {
          overflowedWidth = true;
        }
      }
    }
    if (current) lines.push(current);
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
    chosenSize = size;
    chosenLines = lines;
  }

  if (chosenLines.length > params.maxLines) {
    const kept = chosenLines.slice(0, params.maxLines);
    kept[params.maxLines - 1] = chosenLines.slice(params.maxLines - 1).join(' ');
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
