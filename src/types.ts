export type VideoFormat = '16:9' | '9:16';

export type TransitionType =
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
  motionStyle: MotionStyle;
  textAnimation: TextAnimation;
  mediaId?: string;
}

export interface TitleScene extends SceneBase {
  type: 'title';
  kicker: string;
}

export interface MediaScene extends SceneBase {
  type: 'media';
  layout: MediaLayout;
  fit: MediaFit;
  showCaption: boolean;
  muteVideo: boolean;
  mediaStartOffset: number;
}

export interface CardsScene extends SceneBase {
  type: 'cards';
  cards: CardItem[];
}

export interface ListScene extends SceneBase {
  type: 'list';
  style: ListStyle;
  items: ListItem[];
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
}

export interface CtaScene extends SceneBase {
  type: 'cta';
  channelName: string;
  handle: string;
  buttonText: string;
}

export type Scene =
  | TitleScene
  | MediaScene
  | CardsScene
  | ListScene
  | StatScene
  | CtaScene;

export interface ProjectSettings {
  format: VideoFormat;
  palette: ThemePalette;
  showWaveform: boolean;
  backgroundMotion: BackgroundMotion;
  masterAudioId?: string;
  masterAudioVolume: number;
  masterAudioMuted: boolean;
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

export function getResolution(format: VideoFormat): { width: number; height: number } {
  return format === '16:9'
    ? { width: 1920, height: 1080 }
    : { width: 1080, height: 1920 };
}
