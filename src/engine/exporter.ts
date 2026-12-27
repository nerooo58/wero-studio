import { ProjectSettings, SceneTiming, getResolution } from '../types';
import { MediaAssetEntry } from '../scenes/common';
import { audioEngine } from './audioEngine';
import { renderFrame } from './renderer';
import { resolveSceneAtTime } from './timeline';
import { SubtitleSegment, SubtitleStyle } from '../subtitles/types';

export interface SupportedMimeInfo {
  mimeType: string;
  extension: string;
}

export function pickSupportedMimeType(): SupportedMimeInfo | null {
  if (typeof MediaRecorder === 'undefined') return null;
  const candidates: SupportedMimeInfo[] = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', extension: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1', extension: 'mp4' },
    { mimeType: 'video/mp4', extension: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9,opus', extension: 'webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', extension: 'webm' },
    { mimeType: 'video/webm', extension: 'webm' },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return { mimeType: '', extension: 'webm' };
}

export interface ExportJobOptions {
  timings: SceneTiming[];
  settings: ProjectSettings;
  totalDuration: number;
  mediaMap: Map<string, MediaAssetEntry>;
  masterAudioEl: HTMLAudioElement | null;
  hasAnyAudio: boolean;
  onProgress: (info: { progress: number; currentTime: number; mimeType: string; extension: string }) => void;
  signal: AbortSignal;
  subtitles?: SubtitleSegment[];
  subtitleStyle?: SubtitleStyle;
}

export interface ExportJobResult {
  blob: Blob;
  url: string;
  mimeType: string;
  extension: string;
  fileName: string;
}

export async function exportVideoRealTime(options: ExportJobOptions): Promise<ExportJobResult> {
  const {
    timings,
    settings,
    totalDuration,
    mediaMap,
    masterAudioEl,
    hasAnyAudio,
    onProgress,
    signal,
    subtitles,
    subtitleStyle,
  } = options;

  const mimeInfo = pickSupportedMimeType();
  if (!mimeInfo) {
    throw new Error('Bu tarayıcı video kaydı (MediaRecorder) özelliğini desteklemiyor.');
  }

  const { width, height } = getResolution(settings.format);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('Canvas 2D bağlamı oluşturulamadı.');
  }

  await audioEngine.resume();

  // Connect master audio and video elements for export audio mixing
  if (masterAudioEl) {
    audioEngine.attachMasterAudio(masterAudioEl);
    audioEngine.setMasterVolume(settings.masterAudioVolume, settings.masterAudioMuted);
    masterAudioEl.currentTime = 0;
  }

  const videoElements = new Map<string, HTMLVideoElement>();
  mediaMap.forEach((entry, id) => {
    if (entry.kind === 'video' && entry.element instanceof HTMLVideoElement) {
      audioEngine.attachVideoElement(entry.element);
      audioEngine.setVideoAudioGain(entry.element, 0);
      entry.element.pause();
      videoElements.set(id, entry.element);
    }
  });

  // Ensure fonts are loaded before recording starts
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Proceed cleanly
    }
  }

  // Paint initial frame
  renderFrame({
    ctx,
    timings,
    settings,
    time: 0,
    mediaMap,
    frequencyData: audioEngine.getFrequencyData(),
    hasAudioSource: hasAnyAudio,
    isPlaying: true,
    subtitles,
    subtitleStyle,
  });

  const videoStream = canvas.captureStream(30);
  const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];

  if (hasAnyAudio) {
    const audioTracks = audioEngine.getExportAudioTracks();
    audioTracks.forEach((t) => tracks.push(t));
  }

  const combinedStream = new MediaStream(tracks);

  const recorderOpts: MediaRecorderOptions = {
    videoBitsPerSecond: settings.format === '16:9' ? 8_000_000 : 6_500_000,
    audioBitsPerSecond: 128_000,
  };
  if (mimeInfo.mimeType) {
    recorderOpts.mimeType = mimeInfo.mimeType;
  }

  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(combinedStream, recorderOpts);
  } catch {
    // Fallback without explicit codec string if browser rejects bitrate/codec combo
    recorder = new MediaRecorder(combinedStream);
  }

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev: BlobEvent) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  return new Promise<ExportJobResult>((resolve, reject) => {
    let rafId = 0;
    let finished = false;

    const cleanup = () => {
      cancelAnimationFrame(rafId);
      if (masterAudioEl) {
        masterAudioEl.pause();
      }
      videoElements.forEach((v) => {
        v.pause();
        audioEngine.setVideoAudioGain(v, 0);
      });
      videoStream.getTracks().forEach((t) => t.stop());
    };

    const handleAbort = () => {
      if (finished) return;
      finished = true;
      cleanup();
      try {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      } catch {
        // ignore
      }
      reject(new Error('Dışa aktarma iptal edildi.'));
    };

    signal.addEventListener('abort', handleAbort, { once: true });

    recorder.onerror = () => {
      if (finished) return;
      finished = true;
      signal.removeEventListener('abort', handleAbort);
      cleanup();
      reject(new Error('Video kaydı sırasında bir hata oluştu.'));
    };

    recorder.onstop = () => {
      if (finished) return;
      finished = true;
      signal.removeEventListener('abort', handleAbort);
      cleanup();

      const actualMime = recorder.mimeType || mimeInfo.mimeType || 'video/webm';
      const ext = actualMime.includes('mp4') ? 'mp4' : 'webm';
      const blob = new Blob(chunks, { type: actualMime });
      if (blob.size === 0) {
        reject(new Error('Kayıt boş çıktı verdi. Lütfen tekrar deneyin.'));
        return;
      }
      const url = URL.createObjectURL(blob);
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const formatSlug = settings.format === '16:9' ? '16x9' : '9x16';
      resolve({
        blob,
        url,
        mimeType: actualMime,
        extension: ext,
        fileName: `kodla-video-${formatSlug}-${stamp}.${ext}`,
      });
    };

    recorder.start(250);
    const startPerf = performance.now();

    if (masterAudioEl && !settings.masterAudioMuted && settings.masterAudioVolume > 0) {
      masterAudioEl.play().catch(() => {});
    } else if (masterAudioEl) {
      masterAudioEl.play().catch(() => {});
    }

    const activeVideoIds = new Set<string>();

    const tick = () => {
      if (finished) return;
      const elapsed = (performance.now() - startPerf) / 1000;
      const clampedTime = Math.min(totalDuration, elapsed);

      // Sync active video clip playback and unmuted audio
      const active = resolveSceneAtTime(timings, clampedTime);
      activeVideoIds.clear();
      if (active && active.current.scene.type === 'media' && active.current.scene.mediaId) {
        const mediaId = active.current.scene.mediaId;
        const v = videoElements.get(mediaId);
        if (v) {
          activeVideoIds.add(mediaId);
          const targetTime = Math.max(
            0,
            (active.current.scene.mediaStartOffset || 0) + active.localTime
          );
          const maxDur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : null;
          const wrappedTarget = maxDur ? Math.min(maxDur - 0.05, targetTime) : targetTime;
          if (Math.abs(v.currentTime - wrappedTarget) > 0.25 && (!maxDur || targetTime < maxDur)) {
            try {
              v.currentTime = wrappedTarget;
            } catch {
              // ignore seek race
            }
          }
          if (v.paused && (!maxDur || targetTime < maxDur)) {
            v.play().catch(() => {});
          }
          audioEngine.setVideoAudioGain(v, active.current.scene.muteVideo ? 0 : 1);
        }
      }

      videoElements.forEach((v, id) => {
        if (!activeVideoIds.has(id)) {
          if (!v.paused) v.pause();
          audioEngine.setVideoAudioGain(v, 0);
        }
      });

      renderFrame({
        ctx,
        timings,
        settings,
        time: clampedTime,
        mediaMap,
        frequencyData: audioEngine.getFrequencyData(),
        hasAudioSource: hasAnyAudio,
        isPlaying: true,
        subtitles,
        subtitleStyle,
      });

      const pct = totalDuration > 0 ? Math.min(100, (clampedTime / totalDuration) * 100) : 100;
      onProgress({
        progress: pct,
        currentTime: clampedTime,
        mimeType: recorder.mimeType || mimeInfo.mimeType || 'video/webm',
        extension: (recorder.mimeType || mimeInfo.mimeType).includes('mp4') ? 'mp4' : 'webm',
      });

      if (elapsed >= totalDuration) {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
        return;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
  });
}
