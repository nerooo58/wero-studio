import {
  Aperture,
  ArrowLeft,
  ArrowRight,
  Ban,
  BookOpen,
  CircleDot,
  Clock,
  Columns2,
  Diamond,
  Film,
  FlipVertical2,
  Focus,
  Grid3x3,
  Hexagon,
  Image as ImageIcon,
  Keyboard,
  Layers,
  Maximize2,
  Minimize2,
  Moon,
  Music,
  RotateCw,
  Rows3,
  ScanLine,
  Slash,
  Sparkles,
  Sun,
  Type,
  VolumeX,
  Waves,
  Wind,
  Zap,
} from 'lucide-react';
import {
  ALL_TRANSITIONS,
  BACKGROUND_MOTION_LABELS,
  TEXT_ANIMATION_LABELS,
  TRANSITION_CATEGORY_LABELS,
  TRANSITION_CATEGORY_MAP,
} from '../engine/animations';
import { formatTime } from '../engine/easing';
import { TRANSITION_LABELS } from '../presets';
import { BackgroundMotion, MediaItem, TextAnimation, TransitionType } from '../types';
import { StudioSelectOption } from './StudioSelect';

const TRANSITION_HINTS: Record<TransitionType, string> = {
  // Klasik
  fade: 'Mikro ölçekli akıcı çapraz çözülme',
  slideLeft: 'Paralaks ve kenar gölgeli sola kayma',
  slideRight: 'Paralaks ve kenar gölgeli sağa kayma',
  zoomIn: 'Derinlikli merkezden yakınlaşarak açılış',
  zoomOut: 'Yumuşak geri çekilerek sahne değişimi',
  whipPan: 'Hız çizgili enerjik savurma geçişi',
  irisCircle: 'Parlak halkalı dairesel perde açılışı',
  diagonalWipe: 'Tema çizgili diyagonal kesme süpürme',
  splitCurtain: 'Ortadan iki yana açılan sahne perdesi',
  verticalFlip: '3B gölge derinlikli dikey çevirme',
  blinds: 'Sıralı panjur şeritleriyle açılış',
  flash: 'Kamera flaşı eğrisiyle parlak kesim',
  none: 'Efektsiz doğrudan temiz kesme',
  // Sinematik
  lightLeak: 'Sıcak film ışık sızması geçişi',
  dipToBlack: 'Sinematik siyaha yumuşak kararma',
  dipToWhite: 'Ferah beyaza açılıp sönme',
  letterboxShutter: 'Sinema bantları kapanıp açılarak geçiş',
  focusShift: 'Optik odak kayması ve yumuşak çözülme',
  // Dinamik
  zoomPunch: 'Elastik hızlı kamera sıçrama darbesi',
  spinWhip: 'Enerjik dönerek savurma geçişi',
  wedgeWipe: 'Keskin açılı üçgen kama süpürmesi',
  staggeredStrips: 'Ters yönlü hızlı şerit akışı',
  clockSweep: 'Işıklı ibreli saat yönü taraması',
  dualCrossSlide: 'İki yarının ters yönde kayarak buluşması',
  // Geometrik & Maske
  diamondReveal: 'Merkezden büyüyen elmas maske açılışı',
  hexMosaic: 'Petek altıgen dalga açılışı',
  lineCurtain: 'Kalem çizgi süpürmesiyle sahne değişimi',
  mosaicGrid: 'Sıralı kutu ızgara açılış dalgası',
  pageFlip: 'Gölge kıvrımlı kitap sayfası çevirme',
  waveWipe: 'Akıcı sinüs dalgalı perde geçişi',
  // Vurgu & Flaş
  shutterFlash: 'Mekanik deklanşör ve flaş kesimi',
  colorScanline: 'Üç şeritli hızlı renk taraması',
  neonSweep: 'Tema renginde parlak neon süpürme',
};

function getTransitionIcon(tr: TransitionType) {
  switch (tr) {
    case 'fade':
      return <Layers className="w-4 h-4" />;
    case 'slideLeft':
      return <ArrowLeft className="w-4 h-4" />;
    case 'slideRight':
      return <ArrowRight className="w-4 h-4" />;
    case 'zoomIn':
      return <Maximize2 className="w-4 h-4" />;
    case 'zoomOut':
      return <Minimize2 className="w-4 h-4" />;
    case 'whipPan':
      return <Wind className="w-4 h-4" />;
    case 'irisCircle':
      return <CircleDot className="w-4 h-4" />;
    case 'diagonalWipe':
    case 'wedgeWipe':
      return <Slash className="w-4 h-4" />;
    case 'splitCurtain':
    case 'dualCrossSlide':
      return <Columns2 className="w-4 h-4" />;
    case 'verticalFlip':
      return <FlipVertical2 className="w-4 h-4" />;
    case 'blinds':
    case 'staggeredStrips':
      return <Rows3 className="w-4 h-4" />;
    case 'flash':
    case 'neonSweep':
      return <Zap className="w-4 h-4" />;
    case 'lightLeak':
      return <Sparkles className="w-4 h-4" />;
    case 'dipToBlack':
      return <Moon className="w-4 h-4" />;
    case 'dipToWhite':
      return <Sun className="w-4 h-4" />;
    case 'letterboxShutter':
      return <Film className="w-4 h-4" />;
    case 'focusShift':
      return <Focus className="w-4 h-4" />;
    case 'zoomPunch':
      return <Maximize2 className="w-4 h-4" />;
    case 'spinWhip':
      return <RotateCw className="w-4 h-4" />;
    case 'clockSweep':
      return <Clock className="w-4 h-4" />;
    case 'diamondReveal':
      return <Diamond className="w-4 h-4" />;
    case 'hexMosaic':
      return <Hexagon className="w-4 h-4" />;
    case 'lineCurtain':
    case 'colorScanline':
      return <ScanLine className="w-4 h-4" />;
    case 'mosaicGrid':
      return <Grid3x3 className="w-4 h-4" />;
    case 'pageFlip':
      return <BookOpen className="w-4 h-4" />;
    case 'waveWipe':
      return <Waves className="w-4 h-4" />;
    case 'shutterFlash':
      return <Aperture className="w-4 h-4" />;
    case 'none':
      return <Ban className="w-4 h-4" />;
  }
}

export function buildTransitionOptions(): StudioSelectOption[] {
  return ALL_TRANSITIONS.map((tr) => ({
    value: tr,
    label: TRANSITION_LABELS[tr],
    description: TRANSITION_HINTS[tr],
    group: TRANSITION_CATEGORY_LABELS[TRANSITION_CATEGORY_MAP[tr]],
    icon: getTransitionIcon(tr),
  }));
}

const TEXT_ANIMATION_HINTS: Record<TextAnimation, string> = {
  normal: 'Sahne ile birlikte temiz ve dengeli giriş',
  wordBounce: 'Kelimeler sırayla hafifçe zıplayarak gelir',
  typewriter: 'Harfler sırayla ekrana yazılır',
  maskSlide: 'Maske altından pürüzsüz yükselme',
  expandFade: 'Hafif büyüme ve saydamlıkla açılır',
};

export function buildTextAnimationOptions(): StudioSelectOption[] {
  return (Object.keys(TEXT_ANIMATION_LABELS) as TextAnimation[]).map((ta) => ({
    value: ta,
    label: TEXT_ANIMATION_LABELS[ta],
    description: TEXT_ANIMATION_HINTS[ta],
    icon:
      ta === 'typewriter' ? (
        <Keyboard className="w-4 h-4" />
      ) : ta === 'normal' ? (
        <Type className="w-4 h-4" />
      ) : (
        <Sparkles className="w-4 h-4" />
      ),
  }));
}

const BG_MOTION_HINTS: Record<BackgroundMotion, string> = {
  none: 'Hareketli arka plan dokusu kapalı',
  floatingShapes: 'Yumuşak süzülen geometrik halkalar',
  movingDotGrid: 'Akan minimal nokta ızgarası',
  lightRings: 'Derinlik veren nabız halkaları',
  risingParticles: 'Yukarı doğru süzülen hafif zerrecikler',
  diagonalLines: 'Yavaş kayan paralel çizgiler',
};

export function buildBackgroundMotionOptions(): StudioSelectOption[] {
  return (Object.keys(BACKGROUND_MOTION_LABELS) as BackgroundMotion[]).map((bm) => ({
    value: bm,
    label: BACKGROUND_MOTION_LABELS[bm],
    description: BG_MOTION_HINTS[bm],
    icon:
      bm === 'none' ? (
        <Ban className="w-4 h-4" />
      ) : bm === 'movingDotGrid' ? (
        <Grid3x3 className="w-4 h-4" />
      ) : bm === 'lightRings' ? (
        <CircleDot className="w-4 h-4" />
      ) : (
        <Sparkles className="w-4 h-4" />
      ),
  }));
}

export function buildVisualMediaOptions(items: MediaItem[]): StudioSelectOption[] {
  return [
    {
      value: '',
      label: 'Medya seçilmedi',
      description: 'Sahne için görsel veya video atayın',
      icon: <Ban className="w-4 h-4" />,
    },
    ...items
      .filter((m) => m.kind === 'image' || m.kind === 'video')
      .map((m) => ({
        value: m.id,
        label: m.name,
        description: m.kind === 'video' ? 'Video klip (orijinal)' : 'Görsel (orijinal)',
        badge: m.duration ? formatTime(m.duration) : m.kind === 'video' ? 'Video' : 'Görsel',
        icon: m.kind === 'video' ? <Film className="w-4 h-4" /> : <ImageIcon className="w-4 h-4" />,
      })),
  ];
}

export function buildAudioOptions(
  items: MediaItem[],
  includeNoneOption = true
): StudioSelectOption[] {
  const opts: StudioSelectOption[] = [];
  if (includeNoneOption) {
    opts.push({
      value: '',
      label: 'Ana ses kullanma',
      description: 'Arka plan veya seslendirme kapalı',
      icon: <VolumeX className="w-4 h-4" />,
    });
  }
  items.forEach((m) => {
    opts.push({
      value: m.id,
      label: m.name,
      description: m.kind === 'video' ? 'Video klibin sesi' : 'Ses dosyası',
      badge: m.duration ? formatTime(m.duration) : m.kind === 'video' ? 'Video' : 'Ses',
      icon: m.kind === 'video' ? <Film className="w-4 h-4" /> : <Music className="w-4 h-4" />,
    });
  });
  return opts;
}
