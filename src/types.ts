export type VideoFormat = '16:9' | '9:16';

export type TransitionDirection = 'left' | 'right' | 'up' | 'down';

export type TransitionType =
  // Klasik (Yükseltilmiş)
  | 'fade'
  | 'slideLeft'
  | 'slideRight'
  | 'zoomIn'
  | 'zoomOut'
  | 'whipPan'
  | 'irisCircle'
  | 'diagonalWipe'
  | 'splitCurtain'
  | 'verticalFlip'
  | 'blinds'
  | 'flash'
  // Sinematik
  | 'lightLeak'
  | 'dipToBlack'
  | 'dipToWhite'
  | 'letterboxShutter'
  | 'focusShift'
  // Dinamik / YouTube & Shorts
  | 'zoomPunch'
  | 'spinWhip'
  | 'wedgeWipe'
  | 'staggeredStrips'
  | 'clockSweep'
  | 'dualCrossSlide'
  // Modern Geometrik & Maske
  | 'diamondReveal'
  | 'hexMosaic'
  | 'lineCurtain'
  | 'mosaicGrid'
  | 'pageFlip'
  | 'waveWipe'
  // Vurgu & Flaş
  | 'shutterFlash'
  | 'colorScanline'
  | 'neonSweep'
  | 'none';

export type MotionStyle = 'smooth' | 'bouncy' | 'elastic' | 'sharp';

export type TextAnimation =
  | 'normal'
  | 'wordBounce'
  | 'typewriter'
  | 'maskSlide'
  | 'expandFade';

export type BackgroundMotion =
  | 'none'
  | 'floatingShapes'
  | 'movingDotGrid'
  | 'lightRings'
  | 'risingParticles'
  | 'diagonalLines';

export type SceneType = 'title' | 'media' | 'cards' | 'list' | 'stat' | 'cta';

export type MediaKind = 'audio' | 'image' | 'video';

export type MediaLayout = 'framed' | 'fullscreen';

export type MediaFit = 'contain' | 'cover';

export type ListStyle = 'numbered' | 'check' | 'comparison';

export interface ThemePalette {
  id: string;
  name: string;
  background: string;
  accent: string;
  card: string;
  text: string;
  muted: string;
  secondaryAccent?: string;
  border?: string;
  subtitleHighlight?: string;
  isLight?: boolean;
}

export interface MediaItem {
  id: string;
  name: string;
  kind: MediaKind;
  mimeType: string;
  url: string;
  size: number;
  duration?: number;
  width?: number;
  height?: number;
}

export interface CardItem {
  id: string;
  label: string;
  title: string;
  description: string;
}

export interface ListItem {
  id: string;
  title: string;
  value: string;
}

export interface SceneBase {
  id: string;
  type: SceneType;
  templateId: number;
  title: string;
  subtitle: string;
  duration: number;
  transition: TransitionType;
  transitionDuration: number;
  transitionDirection?: TransitionDirection;
  motionStyle: MotionStyle;
  textAnimation: TextAnimation;
  mediaId?: string;
}

export interface TitleScene extends SceneBase {
  type: 'title';
  kicker: string;
  extraFields?: Record<string, string>;
}

export interface MediaSlot {
  mediaId?: string;
  muteVideo: boolean;
  startOffset: number;
}

export interface MediaScene extends SceneBase {
  type: 'media';
  layout: MediaLayout;
  fit: MediaFit;
  showCaption: boolean;
  muteVideo: boolean;
  mediaStartOffset: number;
  mediaSlots?: MediaSlot[];
  extraFields?: Record<string, string>;
}

export interface CardsScene extends SceneBase {
  type: 'cards';
  cards: CardItem[];
  extraFields?: Record<string, string>;
}

export interface ListScene extends SceneBase {
  type: 'list';
  style: ListStyle;
  items: ListItem[];
  extraFields?: Record<string, string>;
}

export interface StatScene extends SceneBase {
  type: 'stat';
  value: number;
  prefix: string;
  suffix: string;
  decimals: number;
  barProgress: number;
  showBar: boolean;
  unitLabel: string;
  extraFields?: Record<string, string>;
}

export interface CtaScene extends SceneBase {
  type: 'cta';
  channelName: string;
  handle: string;
  buttonText: string;
  extraFields?: Record<string, string>;
}

export type Scene =
  | TitleScene
  | MediaScene
  | CardsScene
  | ListScene
  | StatScene
  | CtaScene;

export type ExportResolution = '720p' | '1080p' | '2k' | '4k';

export type ExportFps = 24 | 30 | 60;

export const EXPORT_RESOLUTION_OPTIONS: {
  id: ExportResolution;
  label: string;
  hint: string;
}[] = [
  { id: '720p', label: '720p HD', hint: 'Hızlı, küçük dosya' },
  { id: '1080p', label: '1080p Full HD', hint: 'Önerilen kalite' },
  { id: '2k', label: '2K (1440p)', hint: 'Yüksek netlik' },
  { id: '4k', label: '4K Ultra HD', hint: 'En yüksek kalite' },
];

export const EXPORT_FPS_OPTIONS: {
  value: ExportFps;
  label: string;
  hint: string;
}[] = [
  { value: 24, label: '24 FPS', hint: 'Sinematik' },
  { value: 30, label: '30 FPS', hint: 'Standart' },
  { value: 60, label: '60 FPS', hint: 'Çok akıcı' },
];

export interface ProjectSettings {
  format: VideoFormat;
  palette: ThemePalette;
  showWaveform: boolean;
  backgroundMotion: BackgroundMotion;
  masterAudioId?: string;
  masterAudioVolume: number;
  masterAudioMuted: boolean;
  bgMusicMediaId?: string;
  bgMusicVolume?: number;
  bgMusicMuted?: boolean;
  bgMusicLoop?: boolean;
  bgMusicAutoDuck?: boolean;
  bgMusicFadeInOut?: boolean;
  exportResolution?: ExportResolution;
  exportFps?: ExportFps;
}

export interface ExportState {
  status: 'idle' | 'recording' | 'done' | 'error';
  progress: number;
  currentTime: number;
  totalDuration: number;
  mimeType: string;
  fileExtension: string;
  downloadUrl: string | null;
  fileName: string;
  nativeUri?: string | null;
  savedLocation?: string | null;
  errorMessage: string | null;
}

export interface SceneTiming {
  scene: Scene;
  index: number;
  start: number;
  end: number;
}

/**
 * Logical canvas coordinate resolution used by all 120 scene templates.
 */
export function getResolution(format: VideoFormat): { width: number; height: number } {
  return format === '16:9'
    ? { width: 1920, height: 1080 }
    : { width: 1080, height: 1920 };
}

/**
 * Final encoded output pixel resolution for the selected ExportResolution preset.
 */
export function getExportOutputResolution(
  format: VideoFormat,
  resolution: ExportResolution = '1080p'
): { width: number; height: number } {
  const shortSide =
    resolution === '720p'
      ? 720
      : resolution === '2k'
        ? 1440
        : resolution === '4k'
          ? 2160
          : 1080;
  const longSide = Math.round((shortSide * 16) / 9);
  return format === '16:9'
    ? { width: longSide, height: shortSide }
    : { width: shortSide, height: longSide };
}

export function getExportVideoBitrate(
  resolution: ExportResolution = '1080p',
  fps: ExportFps = 30
): number {
  const baseByRes: Record<ExportResolution, number> = {
    '720p': 4_500_000,
    '1080p': 8_000_000,
    '2k': 14_000_000,
    '4k': 24_000_000,
  };
  const fpsFactor = fps === 60 ? 1.5 : fps === 24 ? 0.85 : 1;
  return Math.round(baseByRes[resolution] * fpsFactor);
}
