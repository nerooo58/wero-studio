import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLocalYouTubePackageDraft,
  extractTranscriptSummaryForYouTube,
  runApprovedYouTubeFlow,
} from '../src/youtube/packager';
import type { Scene } from '../src/types';
import type { SubtitleSegment } from '../src/subtitles/types';

function makeTitleScene(id: string, title: string, duration: number): Scene {
  return {
    id,
    type: 'title',
    templateId: 1,
    title,
    subtitle: '',
    kicker: '',
    duration,
    transition: 'fade',
    transitionDuration: 0.4,
    motionStyle: 'smooth',
    textAnimation: 'normal',
  };
}

function makeSubtitle(id: string, startSec: number, endSec: number, text: string): SubtitleSegment {
  const words = text.split(/\s+/).filter(Boolean);
  const step = Math.max(0.1, (endSec - startSec) / Math.max(1, words.length));
  return {
    id,
    startSec,
    endSec,
    words: words.map((w, i) => ({
      text: w,
      startSec: startSec + i * step,
      endSec: startSec + (i + 1) * step,
    })),
  };
}

describe('YouTube onay öncesi metadata ve akış sırası (v1.0.52)', () => {
  it('metadata üretimi video/export olmadan yalnızca sahne planı ve transkriptten çalışır', () => {
    const scenes: Scene[] = [
      makeTitleScene('s1', 'Giriş ve Kurulum', 8),
      makeTitleScene('s2', 'Hız Testi Sonuçları', 12),
      makeTitleScene('s3', 'Değerlendirme', 9),
    ];
    const subtitles: SubtitleSegment[] = [
      makeSubtitle('sub1', 0, 6, 'Yeni nesil mikrofon kurulumunu adım adım inceliyoruz.'),
      makeSubtitle('sub2', 6, 14, 'Gürültü engelleme dış ortam testinde oldukça temiz çalıştı.'),
    ];

    const transcript = extractTranscriptSummaryForYouTube(subtitles);
    assert.ok(transcript.includes('mikrofon kurulumunu'));

    const pkg = buildLocalYouTubePackageDraft({
      scenes,
      subtitles,
      projectName: 'Mikrofon İnceleme',
      format: '16:9',
      visibility: 'private',
    });

    assert.ok(pkg.title.length >= 2);
    assert.ok(pkg.titleSuggestions.length >= 2);
    assert.ok(pkg.description.includes('mikrofon kurulumunu'));
    assert.ok(pkg.description.includes('0:00'));
    assert.ok(pkg.tags.length > 0);
    assert.ok(pkg.chapters.length >= 2);
    assert.equal(pkg.chapters[0].timestamp, '0:00');
  });

  it('onay verilmezse export, bütünlük kontrolü ve yükleme fonksiyonlarını çağırmaz', async () => {
    const calls: string[] = [];

    const result = await runApprovedYouTubeFlow({
      approved: false,
      onExport: async () => {
        calls.push('export');
        return { nativeUri: 'content://video.mp4' };
      },
      onVerify: async () => {
        calls.push('verify');
        return { valid: true, message: 'OK' };
      },
      onUpload: async () => {
        calls.push('upload');
        return { videoId: 'abc123' };
      },
    });

    assert.equal(result.status, 'cancelled');
    assert.deepEqual(calls, []);
  });

  it('onay sonrası export -> bütünlük kontrolü -> yükleme sırasını uygular', async () => {
    const calls: string[] = [];

    const result = await runApprovedYouTubeFlow({
      approved: true,
      onExport: async () => {
        calls.push('export');
        return { nativeUri: 'content://video.mp4' };
      },
      onVerify: async () => {
        calls.push('verify');
        return { valid: true, message: 'Doğrulandı' };
      },
      onUpload: async () => {
        calls.push('upload');
        return { videoId: 'yt_999' };
      },
    });

    assert.equal(result.status, 'uploaded');
    assert.deepEqual(calls, ['export', 'verify', 'upload']);
  });

  it('bütünlük kontrolü başarısız olursa yükleme başlatılmaz', async () => {
    const calls: string[] = [];

    const result = await runApprovedYouTubeFlow({
      approved: true,
      onExport: async () => {
        calls.push('export');
        return { nativeUri: 'content://broken.mp4' };
      },
      onVerify: async () => {
        calls.push('verify');
        return { valid: false, message: 'Süre uyuşmazlığı' };
      },
      onUpload: async () => {
        calls.push('upload');
        return { videoId: 'never' };
      },
    });

    assert.equal(result.status, 'integrity_failed');
    assert.deepEqual(calls, ['export', 'verify']);
  });

  it('export hata fırlatırsa bütünlük kontrolü ve yükleme çalışmadan hata yayılır', async () => {
    const calls: string[] = [];

    await assert.rejects(
      () =>
        runApprovedYouTubeFlow({
          approved: true,
          onExport: async () => {
            calls.push('export');
            throw new Error('Medya kaynağı bulunamadı.');
          },
          onVerify: async () => {
            calls.push('verify');
            return { valid: true, message: 'OK' };
          },
          onUpload: async () => {
            calls.push('upload');
            return { videoId: 'never' };
          },
        }),
      /Medya kaynağı bulunamadı/
    );

    assert.deepEqual(calls, ['export']);
  });

  it('on-export tamamlanmış (preExported) akışta onay yoksa uploadVideoToYouTubeResumable ve bütünlük çağrılmaz', async () => {
    const calls: string[] = [];

    const result = await runApprovedYouTubeFlow({
      approved: false,
      preExported: { nativeUri: 'content://pre-exported.mp4' },
      onVerify: async () => {
        calls.push('verify');
        return { valid: true, message: 'OK' };
      },
      onUpload: async () => {
        calls.push('uploadVideoToYouTubeResumable');
        return { videoId: 'never' };
      },
    });

    assert.equal(result.status, 'cancelled');
    assert.deepEqual(calls, []);
  });

  it('preExported akışta yükleme öncesi bütünlük yeniden kontrol edilir ve başarısızsa yükleme başlamaz', async () => {
    const calls: string[] = [];

    const failedResult = await runApprovedYouTubeFlow({
      approved: true,
      preExported: { nativeUri: 'content://tampered.mp4' },
      onVerify: async () => {
        calls.push('verify');
        return { valid: false, message: 'Dosya boyutu veya süresi değişmiş' };
      },
      onUpload: async () => {
        calls.push('uploadVideoToYouTubeResumable');
        return { videoId: 'never' };
      },
    });

    assert.equal(failedResult.status, 'integrity_failed');
    assert.deepEqual(calls, ['verify']);

    const callsOk: string[] = [];
    const okResult = await runApprovedYouTubeFlow({
      approved: true,
      preExported: { nativeUri: 'content://valid.mp4' },
      onVerify: async () => {
        callsOk.push('verify');
        return { valid: true, message: 'Doğrulandı' };
      },
      onUpload: async () => {
        callsOk.push('uploadVideoToYouTubeResumable');
        return { videoId: 'yt_ok' };
      },
    });

    assert.equal(okResult.status, 'uploaded');
    assert.deepEqual(callsOk, ['verify', 'uploadVideoToYouTubeResumable']);
  });
});
