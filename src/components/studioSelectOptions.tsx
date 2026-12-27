import {
  ArrowLeft,
  ArrowRight,
  Ban,
  CircleDot,
  Columns2,
  Film,
  FlipVertical2,
  Grid3x3,
  Image as ImageIcon,
  Keyboard,
  Layers,
  Maximize2,
  Minimize2,
  Music,
  Rows3,
  Slash,
  Sparkles,
  Type,
  VolumeX,
  Wind,
  Zap,
} from 'lucide-react';
import {
  ALL_TRANSITIONS,
  BACKGROUND_MOTION_LABELS,
  TEXT_ANIMATION_LABELS,
} from '../engine/animations';
import { formatTime } from '../engine/easing';
import { TRANSITION_LABELS } from '../presets';
import { BackgroundMotion, MediaItem, TextAnimation, TransitionType } from '../types';
import { StudioSelectOption } from './StudioSelect';

const TRANSITION_HINTS: Record<TransitionType, string> = {
  fade: 'Ekranlar arası akıcı saydamlık',
  slideLeft: 'Yeni sahne sağdan kayarak gelir',
  slideRight: 'Yeni sahne soldan kayarak gelir',
  zoomIn: 'Merkezden büyüyerek açılır',
  zoomOut: 'Geri çekilerek sahneyi açar',
  whipPan: 'Hızlı sinematik yan geçiş',
  irisCircle: 'Ortadan dairesel genişleyen perde',
  diagonalWipe: 'Köşeden diyagonal süpürme',
  splitCurtain: 'Ortadan iki yana açılarak geçer',
  verticalFlip: 'Yukarıdan aşağı dikey geçiş',
  blinds: 'Paralel şeritlerle açılır',
  flash: 'Kısa beyaz ışık parlaması',
  none: 'Efektsiz doğrudan kesme',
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
      return <Slash className="w-4 h-4" />;
    case 'splitCurtain':
      return <Columns2 className="w-4 h-4" />;
    case 'verticalFlip':
      return <FlipVertical2 className="w-4 h-4" />;
    case 'blinds':
      return <Rows3 className="w-4 h-4" />;
    case 'flash':
      return <Zap className="w-4 h-4" />;
    case 'none':
      return <Ban className="w-4 h-4" />;
  }
}

export function buildTransitionOptions(): StudioSelectOption[] {
  return ALL_TRANSITIONS.map((tr) => ({
    value: tr,
    label: TRANSITION_LABELS[tr],
    description: TRANSITION_HINTS[tr],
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
