import {
  MediaItem,
  ProjectSettings,
  Scene,
} from '../types';
import { SubtitleSegment, SubtitleStyle } from '../subtitles/types';
import { buildSceneTimings } from './timeline';

export type SmartRenderSegmentMode = 'transmux_copy' | 'reencode';

export type SmartRenderSegmentReason =
  | 'clean_passthrough'
  | 'non_media_scene'
  | 'missing_media_or_not_video'
  | 'unsupported_container_or_mime'
  | 'resolution_mismatch'
  | 'framed_or_caption_overlay'
  | 'multi_slot_media'
  | 'has_transition'
  | 'has_subtitle_overlay'
  | 'has_waveform_or_bg_motion'
  | 'audio_modified';

export interface SmartRenderSegmentPlan {
  sceneId: string;
  sceneIndex: number;
  mediaId?: string;
  mode: SmartRenderSegmentMode;
  reason: SmartRenderSegmentReason;
  reasonText: string;
  timelineStartMs: number;
  timelineEndMs: number;
  sourceStartMs: number;
  sourceEndMs: number;
  durationMs: number;
}

export interface SmartRenderPlanSummary {
  segments: SmartRenderSegmentPlan[];
  transmuxCount: number;
  reencodeCount: number;
  transmuxDurationMs: number;
  reencodeDurationMs: number;
  totalDurationMs: number;
  /** Conservative estimated speed gain % (0..85) accounting for mux + keyframe scan overhead */
  estimatedSavingsPercent: number;
  allTransmuxCompatible: boolean;
  timelineContiguous: boolean;
}

export interface PlanSmartRenderParams {
  scenes: Scene[];
  settings: Pick<
    ProjectSettings,
    | 'showWaveform'
    | 'backgroundMotion'
    | 'masterAudioId'
    | 'masterAudioMuted'
    | 'bgMusicMediaId'
    | 'bgMusicMuted'
  >;
  mediaItems: MediaItem[];
  outputWidth: number;
  outputHeight: number;
  subtitles?: SubtitleSegment[];
  subtitleStyle?: SubtitleStyle;
}

function isMp4Media(item: MediaItem): boolean {
  const mime = (item.mimeType || '').toLowerCase();
  const name = (item.name || '').toLowerCase();
  return mime.includes('mp4') || name.endsWith('.mp4') || name.endsWith('.m4v');
}

function hasOverlappingSubtitle(
  timelineStartMs: number,
  timelineEndMs: number,
  subtitles?: SubtitleSegment[],
  subtitleStyle?: SubtitleStyle
): boolean {
  if (!subtitleStyle?.enabled || !subtitles || subtitles.length === 0) {
    return false;
  }
  const offsetMs = Math.round((subtitleStyle.offsetSec || 0) * 1000);
  for (const seg of subtitles) {
    const segStartMs = Math.round(seg.startSec * 1000) + offsetMs;
    const segEndMs = Math.round(seg.endSec * 1000) + offsetMs;
    if (segEndMs > timelineStartMs + 10 && segStartMs < timelineEndMs - 10) {
      return true;
    }
  }
  return false;
}

function reasonToTurkish(reason: SmartRenderSegmentReason): string {
  switch (reason) {
    case 'clean_passthrough':
      return 'Efektsiz uyumlu MP4 kesiti — kayıpsız transmux kopya';
    case 'non_media_scene':
      return 'Grafik/şablon sahnesi — yeniden kodlama gerekli';
    case 'missing_media_or_not_video':
      return 'Video kaynağı eksik veya görsel — yeniden kodlama gerekli';
    case 'unsupported_container_or_mime':
      return 'MP4 dışı kapsayıcı — güvenli yeniden kodlama gerekli';
    case 'resolution_mismatch':
      return 'Kaynak ve çıktı çözünürlüğü farklı — yeniden kodlama gerekli';
    case 'framed_or_caption_overlay':
      return 'Çerçeve veya yazı katmanı var — yeniden kodlama gerekli';
    case 'multi_slot_media':
      return 'Çok yuvalı medya kolajı — yeniden kodlama gerekli';
    case 'has_transition':
      return 'Geçiş efekti etkin — yeniden kodlama gerekli';
    case 'has_subtitle_overlay':
      return 'Altyazı bindirmesi var — yeniden kodlama gerekli';
    case 'has_waveform_or_bg_motion':
      return 'Dalga formu veya arka plan hareketi etkin — yeniden kodlama gerekli';
    case 'audio_modified':
      return 'Ses karışımı/kapatma değişikliği var — yeniden kodlama gerekli';
  }
}

/**
 * Classifies every timeline segment into either lossless 'transmux_copy'
 * or safe 'reencode'. Always errs on the side of 'reencode' when any
 * visual, audio, container, resolution, or overlay difference exists.
 */
export function planSmartRenderSegments(params: PlanSmartRenderParams): SmartRenderPlanSummary {
  const {
    scenes,
    settings,
    mediaItems,
    outputWidth,
    outputHeight,
    subtitles,
    subtitleStyle,
  } = params;

  const timings = buildSceneTimings(scenes);
  const mediaById = new Map<string, MediaItem>();
  for (const item of mediaItems) {
    mediaById.set(item.id, item);
  }

  const hasGlobalAudioMix =
    Boolean(settings.masterAudioId && !settings.masterAudioMuted) ||
    Boolean(settings.bgMusicMediaId && !settings.bgMusicMuted);
  const hasGlobalVisualEffect =
    Boolean(settings.showWaveform) ||
    Boolean(settings.backgroundMotion && settings.backgroundMotion !== 'none');

  const segments: SmartRenderSegmentPlan[] = [];
  let transmuxCount = 0;
  let reencodeCount = 0;
  let transmuxDurationMs = 0;
  let reencodeDurationMs = 0;

  for (let i = 0; i < timings.length; i++) {
    const timing = timings[i];
    const scene = timing.scene;
    const timelineStartMs = Math.round(timing.start * 1000);
    const timelineEndMs = Math.round(timing.end * 1000);
    const durationMs = Math.max(0, timelineEndMs - timelineStartMs);

    const sourceStartMs =
      scene.type === 'media'
        ? Math.max(0, Math.round((scene.mediaStartOffset || 0) * 1000))
        : 0;
    const sourceEndMs = sourceStartMs + durationMs;

    const push = (
      mode: SmartRenderSegmentMode,
      reason: SmartRenderSegmentReason,
      mediaId?: string
    ) => {
      if (mode === 'transmux_copy') {
        transmuxCount += 1;
        transmuxDurationMs += durationMs;
      } else {
        reencodeCount += 1;
        reencodeDurationMs += durationMs;
      }
      segments.push({
        sceneId: scene.id,
        sceneIndex: i,
        mediaId,
        mode,
        reason,
        reasonText: reasonToTurkish(reason),
        timelineStartMs,
        timelineEndMs,
        sourceStartMs,
        sourceEndMs,
        durationMs,
      });
    };

    if (scene.type !== 'media') {
      push('reencode', 'non_media_scene');
      continue;
    }

    const activeSlots = scene.mediaSlots?.filter((s) => Boolean(s.mediaId)) ?? [];
    if (activeSlots.length > 1) {
      push('reencode', 'multi_slot_media');
      continue;
    }

    const targetMediaId = scene.mediaId || activeSlots[0]?.mediaId;
    const media = targetMediaId ? mediaById.get(targetMediaId) : undefined;
    if (!media || media.kind !== 'video') {
      push('reencode', 'missing_media_or_not_video', targetMediaId);
      continue;
    }

    if (scene.templateId !== 1 || scene.layout !== 'fullscreen' || scene.showCaption) {
      push('reencode', 'framed_or_caption_overlay', media.id);
      continue;
    }

    if (i > 0 && scene.transition && scene.transition !== 'none') {
      push('reencode', 'has_transition', media.id);
      continue;
    }

    if (hasGlobalVisualEffect) {
      push('reencode', 'has_waveform_or_bg_motion', media.id);
      continue;
    }

    if (hasOverlappingSubtitle(timelineStartMs, timelineEndMs, subtitles, subtitleStyle)) {
      push('reencode', 'has_subtitle_overlay', media.id);
      continue;
    }

    if (hasGlobalAudioMix || scene.muteVideo) {
      push('reencode', 'audio_modified', media.id);
      continue;
    }

    if (!isMp4Media(media)) {
      push('reencode', 'unsupported_container_or_mime', media.id);
      continue;
    }

    // If source resolution metadata is known, require exact match (±2px for even codec alignment)
    if (
      typeof media.width === 'number' &&
      typeof media.height === 'number' &&
      media.width > 0 &&
      media.height > 0
    ) {
      const widthDiff = Math.abs(Math.round(media.width) - Math.round(outputWidth));
      const heightDiff = Math.abs(Math.round(media.height) - Math.round(outputHeight));
      if (widthDiff > 2 || heightDiff > 2) {
        push('reencode', 'resolution_mismatch', media.id);
        continue;
      }
    }

    // Check if source video is long enough to cover requested trim range
    if (typeof media.duration === 'number' && media.duration > 0) {
      const sourceDurMs = Math.round(media.duration * 1000);
      if (sourceEndMs > sourceDurMs + 100) {
        push('reencode', 'missing_media_or_not_video', media.id);
        continue;
      }
    }

    push('transmux_copy', 'clean_passthrough', media.id);
  }

  let timelineContiguous = true;
  for (let i = 1; i < segments.length; i++) {
    if (segments[i].timelineStartMs !== segments[i - 1].timelineEndMs) {
      timelineContiguous = false;
      break;
    }
  }

  const totalDurationMs = transmuxDurationMs + reencodeDurationMs;
  const estimatedSavingsPercent =
    totalDurationMs > 0
      ? Math.min(85, Math.round((transmuxDurationMs / totalDurationMs) * 85))
      : 0;

  return {
    segments,
    transmuxCount,
    reencodeCount,
    transmuxDurationMs,
    reencodeDurationMs,
    totalDurationMs,
    estimatedSavingsPercent,
    allTransmuxCompatible: segments.length > 0 && reencodeCount === 0,
    timelineContiguous,
  };
}
