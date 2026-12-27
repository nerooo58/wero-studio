import { Scene, SceneType, ThemePalette } from './types';

export const THEME_PALETTES: ThemePalette[] = [
  {
    id: 'gece-studyo',
    name: 'Gece Stüdyo',
    background: '#0D1117',
    accent: '#38BDF8',
    card: '#161C24',
    text: '#F3F6FA',
    muted: '#94A3B8',
  },
  {
    id: 'kagit-murekkep',
    name: 'Kâğıt & Mürekkep',
    background: '#F6F4EF',
    accent: '#D94F30',
    card: '#FFFFFF',
    text: '#18181B',
    muted: '#57534E',
  },
  {
    id: 'zumrut-modern',
    name: 'Zümrüt Modern',
    background: '#0B1512',
    accent: '#22C55E',
    card: '#12211C',
    text: '#EEF7F3',
    muted: '#8FAEA2',
  },
  {
    id: 'kehribar-koyu',
    name: 'Kehribar Koyu',
    background: '#12100E',
    accent: '#F59E0B',
    card: '#1E1A16',
    text: '#FAF7F2',
    muted: '#A8A29E',
  },
  {
    id: 'okyanus-acik',
    name: 'Okyanus Açık',
    background: '#F1F5F9',
    accent: '#2563EB',
    card: '#FFFFFF',
    text: '#0F172A',
    muted: '#475569',
  },
];

export const SCENE_TYPE_META: Record<
  SceneType,
  { label: string; shortLabel: string; description: string }
> = {
  title: {
    label: 'Başlık / Açılış',
    shortLabel: 'Açılış',
    description: 'Hareketli tipografi ve geometrik vurgu animasyonu',
  },
  media: {
    label: 'Kendi Medya Sahnesi',
    shortLabel: 'Medya',
    description: 'Görsel veya video klibi hiç bozulmadan oynatır',
  },
  cards: {
    label: 'Kartlar / Vurgu',
    shortLabel: 'Kartlar',
    description: '1–4 adet düzenlenebilir kartı sırayla getirir',
  },
  list: {
    label: 'Madde / Karşılaştırma',
    shortLabel: 'Liste',
    description: '2–5 maddelik temiz bilgi veya sıralama listesi',
  },
  stat: {
    label: 'İstatistik / Sayaç',
    shortLabel: 'Sayaç',
    description: 'Hızla artan büyük rakam, süre veya puan vurgusu',
  },
  cta: {
    label: 'Kapanış / Çağrı (CTA)',
    shortLabel: 'Kapanış',
    description: 'Kanal adı, mesaj ve sade kapanış animasyonu',
  },
};

export { TRANSITION_LABELS_FULL as TRANSITION_LABELS } from './engine/animations';

let idCounter = 100;
export function createId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}

export function createSceneByType(type: SceneType, templateId = 1): Scene {
  const id = createId('scene');
  switch (type) {
    case 'title':
      return {
        id,
        type: 'title',
        templateId,
        kicker: 'YENİ BÖLÜM',
        title: 'Her Fikir Bir Hikâyedir',
        subtitle: 'Konunuza göre saniyeler içinde temiz hareketli grafik videolar hazırlayın',
        duration: 4,
        transition: 'irisCircle',
        transitionDuration: 0.65,
        motionStyle: 'smooth',
        textAnimation: 'maskSlide',
      };
    case 'media':
      return {
        id,
        type: 'media',
        templateId,
        title: 'Kendi Medyanız',
        subtitle: 'Görsel veya video hiçbir filtre uygulanmadan birebir gösterilir',
        duration: 5,
        transition: 'fade',
        transitionDuration: 0.55,
        motionStyle: 'smooth',
        textAnimation: 'normal',
        layout: 'framed',
        fit: 'contain',
        showCaption: true,
        muteVideo: true,
        mediaStartOffset: 0,
      };
    case 'cards':
      return {
        id,
        type: 'cards',
        templateId,
        title: 'Öne Çıkan Üç Adım',
        subtitle: 'Her kartı kendi başlık ve açıklamanızla kolayca özelleştirin',
        duration: 5,
        transition: 'slideLeft',
        transitionDuration: 0.55,
        motionStyle: 'bouncy',
        textAnimation: 'wordBounce',
        cards: [
          {
            id: createId('card'),
            label: '01',
            title: 'Sahneyi Seçin',
            description: 'Açılış, kartlar, liste, sayaç veya kendi medya sahnelerini sıralayın.',
          },
          {
            id: createId('card'),
            label: '02',
            title: 'Medyanızı Ekleyin',
            description: 'Ses, fotoğraf ve video kliplerini bozulmadan projeye dahil edin.',
          },
          {
            id: createId('card'),
            label: '03',
            title: 'Videoyu İndirin',
            description: '16:9 veya 9:16 formatında gerçek zamanlı olarak dışa aktarın.',
          },
        ],
      };
    case 'list':
      return {
        id,
        type: 'list',
        templateId,
        title: 'Temel Özellikler',
        subtitle: 'Hızlı kurgu ve net anlatım için sade yapı',
        duration: 5,
        transition: 'diagonalWipe',
        transitionDuration: 0.6,
        motionStyle: 'smooth',
        textAnimation: 'maskSlide',
        style: 'numbered',
        items: [
          { id: createId('item'), title: 'Tarayıcıda çalışır, kurulum gerektirmez', value: 'Hazır' },
          { id: createId('item'), title: 'YouTube ve Shorts formatına tek tık geçiş', value: '16:9 / 9:16' },
          { id: createId('item'), title: 'Yüklenen dosyalar orijinal hâliyle korunur', value: '0 Filtre' },
          { id: createId('item'), title: 'Sesle senkron canlı dalga formu ve kayıt', value: '30 FPS' },
        ],
      };
    case 'stat':
      return {
        id,
        type: 'stat',
        templateId,
        title: 'Tamamen Yerel İşleme',
        subtitle: 'Medya dosyalarınız cihazınızdan çıkmadan doğrudan tarayıcıda işlenir',
        duration: 4,
        transition: 'zoomIn',
        transitionDuration: 0.55,
        motionStyle: 'elastic',
        textAnimation: 'expandFade',
        value: 100,
        prefix: '%',
        suffix: '',
        decimals: 0,
        barProgress: 100,
        showBar: true,
        unitLabel: 'Cihaz İçi Üretim',
      };
    case 'cta':
      return {
        id,
        type: 'cta',
        templateId,
        title: 'İzlediğiniz İçin Teşekkürler',
        subtitle: 'Yeni videoları kaçırmamak için kanala göz atın',
        duration: 4,
        transition: 'splitCurtain',
        transitionDuration: 0.65,
        motionStyle: 'smooth',
        textAnimation: 'wordBounce',
        channelName: 'Kanal Adınız',
        handle: '@kanaladiniz',
        buttonText: 'Abone Ol',
      };
  }
}

export function createInitialScenes(): Scene[] {
  return [
    createSceneByType('title', 1),
    createSceneByType('cards', 4),
    createSceneByType('stat', 2),
    createSceneByType('list', 1),
    createSceneByType('cta', 1),
  ];
}
