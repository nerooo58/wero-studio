import {
  MediaItem,
  ProjectSettings,
  Scene,
  SceneType,
  VideoFormat,
  getResolution,
} from '../types';
import { renderCardsScene } from '../scenes/cardsScene';
import { MediaAssetEntry, SceneRenderContext } from '../scenes/common';
import { renderCtaScene } from '../scenes/ctaScene';
import { renderListScene } from '../scenes/listScene';
import { renderMediaScene } from '../scenes/mediaScene';
import { renderTitleScene } from '../scenes/titleScene';
import { TEMPLATE_CATALOG, getTemplateMeta } from '../scenes/templates/catalog';
import { buildSceneTimings } from './timeline';
import { getScenePhase } from './animations';
import {
  NativeOverlayItemSpec,
  PreparedOverlayMeta,
} from './nativeOverlayPrep';

/**
 * Single central allowlist of Phase 3 migrated templates verified to render cleanly
 * via high-contrast, low-RAM Media3 OverlayEffect PNG layers without altering user media.
 *
 * Categories included in Phase 3:
 * - title: clean typography / headline layouts
 * - media: simple showcase frames (single-slot, filter-free)
 * - cards: clean card / comparison / summary grids
 * - list: simple structured lists
 * - cta: clean outro / subscribe / closing cards
 * - stat: kept on JS fallback (exporter.ts) until animated counters/gauges are migrated
 */
export const PHASE3_NATIVE_TEMPLATE_ALLOWLIST: Record<SceneType, readonly number[]> = {
  title: [1, 3, 6, 7, 9, 10, 12, 15, 16, 18],
  media: [1, 2, 4, 8, 10, 12],
  cards: [4, 7, 11, 12, 16, 17, 18, 20],
  list: [1, 2, 7, 9, 10, 16, 17, 18],
  stat: [],
  cta: [1, 3, 5, 6, 8, 10, 13, 14, 40],
};

export const PHASE3_CATEGORY_LABELS: Record<SceneType, string> = {
  title: 'Başlık',
  media: 'Medya',
  cards: 'Kart',
  list: 'Liste',
  stat: 'İstatistik',
  cta: 'Kapanış',
};

export type SceneIncompatibilityReason =
  | 'template_not_migrated'
  | 'category_not_migrated'
  | 'text_animation_not_migrated'
  | 'transition_not_migrated'
  | 'multi_slot_media'
  | 'live_video_in_framed_media';

export type ProjectFallbackReason =
  | 'web_platform'
  | 'no_scenes'
  | 'unsupported_scene'
  | 'live_waveform'
  | 'background_motion';

export interface SceneCompatibilityReport {
  sceneId: string;
  sceneIndex: number;
  type: SceneType;
  templateId: number;
  templateName: string;
  supported: boolean;
  reason?: SceneIncompatibilityReason;
  reasonText?: string;
}

export interface ProjectNativeRouteReport {
  route: 'native_media3' | 'js_fallback';
  supportedScenes: number;
  totalScenes: number;
  compatibilityRatio: number;
  supportedCatalogCount: number;
  totalCatalogCount: number;
  primaryReasonCode?: ProjectFallbackReason;
  reasonSummary: string;
  unsupportedScenes: SceneCompatibilityReport[];
  perScene: SceneCompatibilityReport[];
}

export function getNativeSupportedTemplatesByCategory(): Record<SceneType, number> {
  return {
    title: PHASE3_NATIVE_TEMPLATE_ALLOWLIST.title.length,
    media: PHASE3_NATIVE_TEMPLATE_ALLOWLIST.media.length,
    cards: PHASE3_NATIVE_TEMPLATE_ALLOWLIST.cards.length,
    list: PHASE3_NATIVE_TEMPLATE_ALLOWLIST.list.length,
    stat: PHASE3_NATIVE_TEMPLATE_ALLOWLIST.stat.length,
    cta: PHASE3_NATIVE_TEMPLATE_ALLOWLIST.cta.length,
  };
}

export function getNativeSupportedTemplateCount(): number {
  return Object.values(PHASE3_NATIVE_TEMPLATE_ALLOWLIST).reduce(
    (sum, ids) => sum + ids.length,
    0
  );
}

export function getTotalTemplateCount(): number {
  return Object.values(TEMPLATE_CATALOG).reduce((sum, list) => sum + list.length, 0);
}

export function isTemplateNativeSupported(type: SceneType, templateId: number): boolean {
  const allowlist = PHASE3_NATIVE_TEMPLATE_ALLOWLIST[type];
  if (!allowlist || allowlist.length === 0) return false;
  return allowlist.includes(templateId);
}

function getReasonLabel(
  reason: SceneIncompatibilityReason,
  scene: Scene,
  templateName: string
): string {
  switch (reason) {
    case 'category_not_migrated':
      return `${PHASE3_CATEGORY_LABELS[scene.type]} kategorisi henüz native hatta taşınmadı`;
    case 'template_not_migrated':
      return `"${templateName}" şablonu (#${scene.templateId}) henüz native destekli değil`;
    case 'text_animation_not_migrated':
      return `"${scene.textAnimation}" metin animasyonu JS motoru gerektiriyor`;
    case 'transition_not_migrated':
      return `"${scene.transition}" geçiş efekti JS motoru gerektiriyor`;
    case 'multi_slot_media':
      return 'Çok yuvalı medya kolajı JS motoru gerektiriyor';
    case 'live_video_in_framed_media':
      return 'Çerçeveli canlı video klibi JS motorunda işleniyor';
  }
}

/**
 * Evaluates whether a single scene matches the Phase 3 Media3 native overlay pipeline
 * with identical visual output. Always fails safe to false for anything uncertain.
 */
export function checkSceneNativeCompatibility(
  scene: Scene,
  sceneIndex = 0,
  mediaItems: MediaItem[] = []
): SceneCompatibilityReport {
  const meta = getTemplateMeta(scene.type, scene.templateId);
  const templateName = meta?.name || `Şablon #${scene.templateId}`;

  const fail = (reason: SceneIncompatibilityReason): SceneCompatibilityReport => ({
    sceneId: scene.id,
    sceneIndex,
    type: scene.type,
    templateId: scene.templateId,
    templateName,
    supported: false,
    reason,
    reasonText: getReasonLabel(reason, scene, templateName),
  });

  if (PHASE3_NATIVE_TEMPLATE_ALLOWLIST[scene.type].length === 0) {
    return fail('category_not_migrated');
  }

  if (!isTemplateNativeSupported(scene.type, scene.templateId)) {
    return fail('template_not_migrated');
  }

  if (scene.textAnimation && scene.textAnimation !== 'normal') {
    return fail('text_animation_not_migrated');
  }

  if (scene.transition && scene.transition !== 'none' && scene.transition !== 'fade') {
    return fail('transition_not_migrated');
  }

  if (scene.type === 'media') {
    const slots = scene.mediaSlots?.filter((slot) => Boolean(slot.mediaId)) ?? [];
    if (slots.length > 1) {
      return fail('multi_slot_media');
    }

    // Framed media templates (#2, #4, #8, #10, #12) with an active video clip are kept on
    // JS fallback so the live video underneath is never frozen or obscured by a static frame PNG.
    // Template #1 (Tam Ekran) stays native-safe even with video because only an optional
    // transparent caption strip is overlaid.
    if (scene.templateId !== 1) {
      const targetMediaId = scene.mediaId || slots[0]?.mediaId;
      const linkedMedia = targetMediaId
        ? mediaItems.find((item) => item.id === targetMediaId)
        : undefined;
      if (linkedMedia?.kind === 'video') {
        return fail('live_video_in_framed_media');
      }
    }
  }

  return {
    sceneId: scene.id,
    sceneIndex,
    type: scene.type,
    templateId: scene.templateId,
    templateName,
    supported: true,
  };
}

/**
 * Safe router decision: uses 'native_media3' ONLY when every scene and global project
 * layer is fully compatible AND running on native Android. Otherwise routes cleanly
 * to the existing JS fallback motor (exporter.ts) with an explicit Turkish reason.
 */
export function evaluateProjectNativeExportRoute(params: {
  scenes: Scene[];
  settings?: Pick<ProjectSettings, 'showWaveform' | 'backgroundMotion'>;
  mediaItems?: MediaItem[];
  isNativeAndroid: boolean;
}): ProjectNativeRouteReport {
  const { scenes, settings, mediaItems = [], isNativeAndroid } = params;
  const supportedCatalogCount = getNativeSupportedTemplateCount();
  const totalCatalogCount = getTotalTemplateCount();

  const perScene = scenes.map((scene, idx) =>
    checkSceneNativeCompatibility(scene, idx, mediaItems)
  );
  const supportedScenes = perScene.filter((r) => r.supported).length;
  const totalScenes = perScene.length;
  const unsupportedScenes = perScene.filter((r) => !r.supported);
  const compatibilityRatio =
    totalScenes > 0 ? Math.round((supportedScenes / totalScenes) * 1000) / 1000 : 0;

  const fallback = (
    primaryReasonCode: ProjectFallbackReason,
    reasonSummary: string
  ): ProjectNativeRouteReport => ({
    route: 'js_fallback',
    supportedScenes,
    totalScenes,
    compatibilityRatio,
    supportedCatalogCount,
    totalCatalogCount,
    primaryReasonCode,
    reasonSummary,
    unsupportedScenes,
    perScene,
  });

  if (totalScenes === 0) {
    return fallback('no_scenes', 'Projede henüz sahne yok → JS yedek motoru (exporter.ts) kullanılacak.');
  }

  if (unsupportedScenes.length > 0) {
    const first = unsupportedScenes[0];
    return fallback(
      'unsupported_scene',
      `Sahne ${first.sceneIndex + 1} (${first.reasonText}) → JS yedek motoru (exporter.ts) kullanılacak.`
    );
  }

  if (settings?.showWaveform) {
    return fallback(
      'live_waveform',
      'Canlı ses dalga formu açık → tam görsel eşleşme için JS yedek motoru (exporter.ts) kullanılacak.'
    );
  }

  if (settings?.backgroundMotion && settings.backgroundMotion !== 'none') {
    return fallback(
      'background_motion',
      'Hareketli arka plan efekti açık → tam görsel eşleşme için JS yedek motoru (exporter.ts) kullanılacak.'
    );
  }

  if (!isNativeAndroid) {
    return fallback(
      'web_platform',
      `Tüm sahneler native uyumlu (${supportedScenes}/${totalScenes}); web ortamında JS motoru (exporter.ts) kullanılır.`
    );
  }

  return {
    route: 'native_media3',
    supportedScenes,
    totalScenes,
    compatibilityRatio,
    supportedCatalogCount,
    totalCatalogCount,
    reasonSummary: `Tüm sahneler native Media3 uyumlu (${supportedScenes}/${totalScenes} sahne).`,
    unsupportedScenes: [],
    perScene,
  };
}

/**
 * Generates a small set of representative Phase 3 migrated scenes for quick visual
 * parity testing in the Native Export Test Panel even on an empty timeline.
 */
export function buildPhase3SampleMigratedScenes(
  format: VideoFormat,
  clipDurationMs: number
): Scene[] {
  const totalSec = Math.max(4, Math.min(30, clipDurationMs / 1000));
  const segSec = Math.max(2, Math.round((totalSec / 3) * 10) / 10);

  return [
    {
      id: 'p3_sample_title',
      type: 'title',
      templateId: 6,
      kicker: 'WERO STUDIO · AŞAMA 3',
      title: 'Türkçe Tipografi: ğ ş ı İ ö ü ç',
      subtitle: format === '9:16' ? 'Dikey 9:16 · Media3 Native Şablon Testi' : 'Yatay 16:9 · Media3 Native Şablon Testi',
      duration: segSec,
      transition: 'none',
      transitionDuration: 0.4,
      motionStyle: 'smooth',
      textAnimation: 'normal',
    },
    {
      id: 'p3_sample_cards',
      type: 'cards',
      templateId: 12,
      title: 'Artılar & Eksiler',
      subtitle: 'Sade kart şablonu görsel eşleşme kontrolü',
      duration: segSec,
      transition: 'none',
      transitionDuration: 0.4,
      motionStyle: 'smooth',
      textAnimation: 'normal',
      cards: [
        { id: 'c1', label: 'ARTI', title: 'Donanım Hızlı', description: 'Media3 H.264/MP4 kodlama' },
        { id: 'c2', label: 'ARTI', title: 'Düşük Bellek', description: 'Tek canvas, anında 0x0 sıfırlama' },
        { id: 'c3', label: 'EKSİ', title: 'Aşamalı Geçiş', description: 'Taşınmayan şablon JS yedekte' },
        { id: 'c4', label: 'NOT', title: 'Orijinal Medya', description: 'Hiçbir filtre uygulanmaz' },
      ],
    },
    {
      id: 'p3_sample_cta',
      type: 'cta',
      templateId: 1,
      title: 'İzlediğiniz için teşekkürler!',
      subtitle: 'Wero Studio ile hızlı, net ve Türkçe videolar',
      channelName: 'Wero Studio',
      handle: '@werostudio',
      buttonText: 'Abone Ol',
      duration: Math.max(2, totalSec - segSec * 2),
      transition: 'none',
      transitionDuration: 0.4,
      motionStyle: 'smooth',
      textAnimation: 'normal',
    },
  ];
}

/**
 * Extracts optional transparent caption specs for Template #1 (Tam Ekran media)
 * so the user's live video underneath stays completely unobscured and filter-free.
 */
function buildFullscreenMediaCaptionSpec(
  scene: Scene,
  startMs: number,
  endMs: number,
  format: VideoFormat
): NativeOverlayItemSpec | null {
  if (scene.type !== 'media' || scene.templateId !== 1 || !scene.showCaption) {
    return null;
  }
  const text = (scene.title || scene.subtitle || '').trim();
  if (!text) return null;
  return {
    id: `mcap_${scene.id}`,
    text,
    startMs,
    endMs,
    centerX: 0.5,
    centerY: format === '9:16' ? 0.84 : 0.86,
    fontSize: format === '9:16' ? 46 : 40,
    textColor: '#FFFFFF',
    boxColor: '#0B0F17',
    boxOpacity: 0.78,
    strokeColor: '#05070A',
    positionPreset: 'bottom',
    kind: 'text',
  };
}

export interface PrepareMigratedTemplateOverlaysOptions {
  scenes: Scene[];
  settings: ProjectSettings;
  outputWidth: number;
  outputHeight: number;
  clipStartMs: number;
  clipEndMs: number;
  mediaMap?: Map<string, MediaAssetEntry>;
  /** Hard safety cap for 2 GB RAM tablets: 1 settled high-res snapshot per scene by default */
  maxTotalFrames?: number;
  signal?: AbortSignal;
  onOverlayEncoded: (meta: PreparedOverlayMeta, pngBase64: string) => Promise<void>;
  onProgress?: (done: number, total: number) => void;
}

export interface PrepareMigratedTemplateOverlaysResult {
  preparedCount: number;
  totalPngBytes: number;
  prepElapsedMs: number;
  items: PreparedOverlayMeta[];
  /** Transparent caption overlays for fullscreen media scenes (template #1) */
  captionSpecs: NativeOverlayItemSpec[];
}

function blobToBase64NoPrefix(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Şablon overlay PNG base64 kodlanamadı.'));
    reader.readAsDataURL(blob);
  });
}

function canvasToPngBase64(canvas: HTMLCanvasElement): Promise<{ base64: string; byteSize: number }> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Şablon overlay PNG oluşturulamadı.'));
          return;
        }
        blobToBase64NoPrefix(blob)
          .then((base64) => resolve({ base64, byteSize: blob.size }))
          .catch(reject);
      },
      'image/png'
    );
  });
}

function drawMigratedSceneSnapshot(scene: Scene, sctx: SceneRenderContext): void {
  switch (scene.type) {
    case 'title':
      renderTitleScene(scene, sctx);
      break;
    case 'media':
      renderMediaScene(scene, sctx);
      break;
    case 'cards':
      renderCardsScene(scene, sctx);
      break;
    case 'list':
      renderListScene(scene, sctx);
      break;
    case 'cta':
      renderCtaScene(scene, sctx);
      break;
    case 'stat':
      throw new Error('İstatistik şablonları Aşama 3 native hattında yer almıyor.');
  }
}

/**
 * Renders each compatible migrated scene using the EXACT existing canvas scene renderers
 * onto ONE recycled offscreen canvas (sequential, 1 snapshot per scene by default).
 * Immediately resets canvas.width = 0; canvas.height = 0 after every frame and in finally
 * so peak memory stays safe on 2 GB RAM tablets.
 */
export async function prepareMigratedTemplateOverlaysSequential(
  options: PrepareMigratedTemplateOverlaysOptions
): Promise<PrepareMigratedTemplateOverlaysResult> {
  if (typeof document === 'undefined') {
    throw new Error('Şablon overlay hazırlığı yalnızca tarayıcı/WebView ortamında çalışır.');
  }

  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const {
    scenes,
    settings,
    outputWidth,
    outputHeight,
    clipStartMs,
    clipEndMs,
    mediaMap = new Map<string, MediaAssetEntry>(),
    maxTotalFrames = 12,
    signal,
    onOverlayEncoded,
    onProgress,
  } = options;

  if (document.fonts && typeof document.fonts.ready?.then === 'function') {
    await Promise.race([
      document.fonts.ready.catch(() => {}),
      new Promise<void>((resolve) => setTimeout(resolve, 250)),
    ]);
  }

  const clipDurationMs = Math.max(0, clipEndMs - clipStartMs);
  const timings = buildSceneTimings(scenes);
  const refRes = getResolution(settings.format);
  const isPortrait = settings.format === '9:16';

  const targetW = Math.max(320, Math.round(outputWidth) - (Math.round(outputWidth) % 2));
  const targetH = Math.max(320, Math.round(outputHeight) - (Math.round(outputHeight) % 2));

  const scaleX = targetW / refRes.width;
  const scaleY = targetH / refRes.height;

  const canvas = document.createElement('canvas');
  const items: PreparedOverlayMeta[] = [];
  const captionSpecs: NativeOverlayItemSpec[] = [];
  let totalPngBytes = 0;

  try {
    for (let i = 0; i < timings.length; i++) {
      if (signal?.aborted) {
        throw new Error('Şablon overlay hazırlığı iptal edildi.');
      }
      if (items.length >= maxTotalFrames) break;

      const timing = timings[i];
      const scene = timing.scene;
      const absStartMs = Math.round(timing.start * 1000);
      const absEndMs = Math.round(timing.end * 1000);
      if (absEndMs <= clipStartMs || absStartMs >= clipEndMs) {
        onProgress?.(i + 1, timings.length);
        continue;
      }

      const relStartMs = Math.max(0, absStartMs - clipStartMs);
      const relEndMs = Math.min(clipDurationMs, absEndMs - clipStartMs);
      if (relEndMs - relStartMs < 150) {
        onProgress?.(i + 1, timings.length);
        continue;
      }

      // Fullscreen media (#1) never draws an opaque full-frame PNG over the live video clip.
      if (scene.type === 'media' && scene.templateId === 1) {
        const cap = buildFullscreenMediaCaptionSpec(scene, relStartMs, relEndMs, settings.format);
        if (cap) captionSpecs.push(cap);
        onProgress?.(i + 1, timings.length);
        continue;
      }

      // Resize single canvas just for this frame, render exact preview template at settled hold moment (phase ~0.55)
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('2D Canvas bağlamı oluşturulamadı.');
      }

      ctx.save();
      ctx.filter = 'none';
      ctx.clearRect(0, 0, targetW, targetH);
      ctx.scale(scaleX, scaleY);

      const holdLocalTime = scene.duration * 0.55;
      const sctx: SceneRenderContext = {
        ctx,
        width: refRes.width,
        height: refRes.height,
        format: settings.format,
        isPortrait,
        palette: settings.palette,
        localTime: holdLocalTime,
        duration: scene.duration,
        globalTime: timing.start + holdLocalTime,
        showWaveform: false,
        mediaMap,
        phase: getScenePhase(holdLocalTime, scene.duration, scene.motionStyle || 'smooth'),
        motionStyle: scene.motionStyle || 'smooth',
        textAnimation: 'normal',
        backgroundMotion: 'none',
      };

      drawMigratedSceneSnapshot(scene, sctx);
      ctx.restore();

      const { base64, byteSize } = await canvasToPngBase64(canvas);

      // Immediately release backing store for 2 GB RAM tablet safety
      canvas.width = 0;
      canvas.height = 0;

      const meta: PreparedOverlayMeta = {
        id: `tpl_${i}_${scene.type}_${scene.templateId}`,
        text: scene.title || `${scene.type} #${scene.templateId}`,
        startMs: relStartMs,
        endMs: relEndMs,
        centerX: 0.5,
        centerY: 0.5,
        widthRatio: 1,
        heightRatio: 1,
        pixelWidth: targetW,
        pixelHeight: targetH,
        byteSize,
        kind: 'text',
      };

      await onOverlayEncoded(meta, base64);
      items.push(meta);
      totalPngBytes += byteSize;
      onProgress?.(i + 1, timings.length);
    }
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }

  const finishedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    preparedCount: items.length,
    totalPngBytes,
    prepElapsedMs: Math.max(1, Math.round(finishedAt - startedAt)),
    items,
    captionSpecs,
  };
}
