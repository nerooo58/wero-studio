import { Scene, SceneType, ThemePalette } from './types';
import { chartTypeFromTemplateId, createDefaultChartData } from './scenes/chartUtils';

export const THEME_PALETTES: ThemePalette[] = [
  {
    id: 'gece-studyo',
    name: 'Gece Stüdyo',
    background: '#0D1117',
    accent: '#38BDF8',
    secondaryAccent: '#818CF8',
    card: '#161C24',
    text: '#F3F6FA',
    muted: '#94A3B8',
    border: '#243040',
    subtitleHighlight: '#38BDF8',
  },
  {
    id: 'kagit-murekkep',
    name: 'Kâğıt & Mürekkep',
    background: '#F6F4EF',
    accent: '#D94F30',
    secondaryAccent: '#0F766E',
    card: '#FFFFFF',
    text: '#18181B',
    muted: '#57534E',
    border: '#E2DDD3',
    subtitleHighlight: '#F59E0B',
    isLight: true,
  },
  {
    id: 'zumrut-modern',
    name: 'Zümrüt Modern',
    background: '#0B1512',
    accent: '#22C55E',
    secondaryAccent: '#2DD4BF',
    card: '#12211C',
    text: '#EEF7F3',
    muted: '#8FAEA2',
    border: '#1E3A30',
    subtitleHighlight: '#4ADE80',
  },
  {
    id: 'kehribar-koyu',
    name: 'Kehribar Koyu',
    background: '#12100E',
    accent: '#F59E0B',
    secondaryAccent: '#FB7185',
    card: '#1E1A16',
    text: '#FAF7F2',
    muted: '#A8A29E',
    border: '#352D25',
    subtitleHighlight: '#FBBF24',
  },
  {
    id: 'okyanus-acik',
    name: 'Okyanus Açık',
    background: '#F1F5F9',
    accent: '#2563EB',
    secondaryAccent: '#0891B2',
    card: '#FFFFFF',
    text: '#0F172A',
    muted: '#475569',
    border: '#CBD5E1',
    subtitleHighlight: '#38BDF8',
    isLight: true,
  },
  {
    id: 'siber-neon-oyun',
    name: 'Siber Neon Oyun',
    background: '#070814',
    accent: '#00F0FF',
    secondaryAccent: '#FF2E97',
    card: '#10132B',
    text: '#F5F7FF',
    muted: '#9CA7D0',
    border: '#273161',
    subtitleHighlight: '#00F0FF',
  },
  {
    id: 'sinematik-gece-altin',
    name: 'Sinematik Gece ve Altın',
    background: '#0C0B0A',
    accent: '#E5B54F',
    secondaryAccent: '#9E7B34',
    card: '#181614',
    text: '#FAF5E8',
    muted: '#B5AA92',
    border: '#3A3327',
    subtitleHighlight: '#F4C95D',
  },
  {
    id: 'pastel-devlog',
    name: 'Pastel Devlog',
    background: '#16141F',
    accent: '#F9A8D4',
    secondaryAccent: '#A5B4FC',
    card: '#221F30',
    text: '#F8F5FF',
    muted: '#B9B2D3',
    border: '#3A3452',
    subtitleHighlight: '#F9A8D4',
  },
  {
    id: 'aksiyon-kizili',
    name: 'Aksiyon Kızılı',
    background: '#0E080A',
    accent: '#FF3B47',
    secondaryAccent: '#FF8A3D',
    card: '#1C1014',
    text: '#FFF4F5',
    muted: '#C4A3A8',
    border: '#472129',
    subtitleHighlight: '#FF6B57',
  },
  {
    id: 'zumrut-teknoloji',
    name: 'Zümrüt Teknoloji',
    background: '#061112',
    accent: '#10E5A0',
    secondaryAccent: '#06B6D4',
    card: '#0E2022',
    text: '#ECFEFA',
    muted: '#8BB8B2',
    border: '#1E4044',
    subtitleHighlight: '#2EF2B2',
  },
  {
    id: 'temiz-minimal-acik',
    name: 'Temiz Minimal Açık',
    background: '#FAFAFB',
    accent: '#111827',
    secondaryAccent: '#0284C7',
    card: '#FFFFFF',
    text: '#09090B',
    muted: '#52525B',
    border: '#E4E4E7',
    subtitleHighlight: '#0284C7',
    isLight: true,
  },
  {
    id: 'retro-arcade',
    name: 'Retro Arcade',
    background: '#120A1E',
    accent: '#FFBE0B',
    secondaryAccent: '#FB5607',
    card: '#1F1233',
    text: '#FFFBEB',
    muted: '#C3B2DF',
    border: '#442A69',
    subtitleHighlight: '#FFD43B',
  },
  {
    id: 'buz-mavisi-pro',
    name: 'Buz Mavisi Pro',
    background: '#08111C',
    accent: '#60A5FA',
    secondaryAccent: '#67E8F9',
    card: '#101E2E',
    text: '#F0F7FF',
    muted: '#92ABC7',
    border: '#223B58',
    subtitleHighlight: '#7DD3FC',
  },
  {
    id: 'mor-galaksi',
    name: 'Mor Galaksi',
    background: '#0B0718',
    accent: '#C084FC',
    secondaryAccent: '#38BDF8',
    card: '#17102E',
    text: '#F7F3FF',
    muted: '#B2A3D4',
    border: '#35265E',
    subtitleHighlight: '#D8B4FE',
  },
  {
    id: 'mat-toprak-belgesel',
    name: 'Mat Toprak / Belgesel',
    background: '#14110E',
    accent: '#D48A5A',
    secondaryAccent: '#8A9A5B',
    card: '#211C17',
    text: '#F7F1EA',
    muted: '#B8AA9B',
    border: '#3E342B',
    subtitleHighlight: '#E6A972',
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
  chart: {
    label: 'Grafik & Veri Tablosu',
    shortLabel: 'Grafik',
    description: 'Gerçek veriyle animasyonlu çizgi, sütun, halka grafik ve tablo',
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
    case 'chart': {
      const chartType = chartTypeFromTemplateId(templateId);
      const titlesByType = {
        line: {
          title: 'Büyüme Trendi',
          subtitle: 'Dönemsel sayısal yükseliş eğrisi',
        },
        bar: {
          title: 'Karşılaştırmalı Sütun Verisi',
          subtitle: 'Dönemlere göre net artış analizi',
        },
        pie: {
          title: 'Oransal Dağılım',
          subtitle: 'Kategorilere göre toplam paylar',
        },
        table: {
          title: 'Dönemsel Veri Tablosu',
          subtitle: 'Karşılaştırmalı özet kayıtlar',
        },
      } as const;
      return {
        id,
        type: 'chart',
        templateId,
        title: titlesByType[chartType].title,
        subtitle: titlesByType[chartType].subtitle,
        duration: 5.5,
        transition: 'fade',
        transitionDuration: 0.5,
        motionStyle: 'smooth',
        textAnimation: 'normal',
        chart: createDefaultChartData(chartType),
      };
    }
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
