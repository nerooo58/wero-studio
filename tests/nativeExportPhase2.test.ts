import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPhase2SampleTurkishOverlays,
  collectSimpleTimelineOverlays,
  computeOverlayDurationComparison,
  computeOverlaySafeLayout,
  normalizeTurkishDisplayText,
  wrapTextLinesForMeasure,
} from '../src/engine/nativeOverlayPrep';
import { runNativeOverlayExportTest } from '../src/engine/nativeExport';
import { DEFAULT_SUBTITLE_STYLE, SubtitleSegment } from '../src/subtitles/types';
import { Scene } from '../src/types';

describe('nativeOverlayPrep — Aşama 2 Türkçe Karakterler, Güvenli Alan & Karşılaştırma', () => {
  it('Türkçe karakterleri (ğ, ş, ı, İ, ö, ü, ç) büyük/küçük harf dönüşümünde korur', () => {
    const raw = 'ğ ş ı İ ö ü ç — İstanbul güneşli çiçek';
    assert.equal(normalizeTurkishDisplayText(raw, false), raw);
    const upper = normalizeTurkishDisplayText(raw, true);
    assert.ok(upper.includes('Ğ'));
    assert.ok(upper.includes('Ş'));
    assert.ok(upper.includes('Ö'));
    assert.ok(upper.includes('Ü'));
    assert.ok(upper.includes('Ç'));
    assert.ok(upper.includes('İSTANBUL'));
    assert.ok(upper.includes('I'), 'küçük ı Türkçe büyük I olmalı');
  });

  it('9:16 ve 16:9 için güvenli alan koordinatları ve dalga formu boşluğunu hesaplar', () => {
    const portraitNoWave = computeOverlaySafeLayout({
      outputWidth: 1080,
      outputHeight: 1920,
      positionPreset: 'bottom',
      hasBottomWaveform: false,
    });
    const portraitWithWave = computeOverlaySafeLayout({
      outputWidth: 1080,
      outputHeight: 1920,
      positionPreset: 'bottom',
      hasBottomWaveform: true,
    });
    const portraitTop = computeOverlaySafeLayout({
      outputWidth: 1080,
      outputHeight: 1920,
      positionPreset: 'top',
    });
    const landscape720 = computeOverlaySafeLayout({
      outputWidth: 1280,
      outputHeight: 720,
      fontSize: 48,
      positionPreset: 'center',
    });

    assert.ok(portraitTop.safeCenterY < 0.25);
    assert.ok(portraitWithWave.safeCenterY < portraitNoWave.safeCenterY);
    assert.ok(portraitNoWave.safeCenterY > 0.7 && portraitNoWave.safeCenterY < 0.92);
    assert.equal(landscape720.safeCenterY, 0.5);
    assert.ok(landscape720.fontSizePx < 48, '720p çıktıda yazı boyutu 1080p referansından oransal küçülmeli');
  });

  it('Örnek Türkçe set tüm karakterleri ve geçerli zaman aralıklarını üretir', () => {
    const samples = buildPhase2SampleTurkishOverlays(15000, '9:16');
    assert.equal(samples.length, 3);
    const combined = samples.map((s) => s.text).join(' ');
    for (const ch of ['ğ', 'ş', 'ı', 'İ', 'ö', 'ü', 'ç']) {
      assert.ok(combined.includes(ch), `Eksik Türkçe karakter: ${ch}`);
    }
    for (const item of samples) {
      assert.ok(item.startMs >= 0);
      assert.ok(item.endMs > item.startMs);
      assert.ok(item.endMs <= 15000);
      assert.ok(item.centerX > 0 && item.centerX < 1);
      assert.ok(item.centerY > 0 && item.centerY < 1);
    }
  });

  it('Zaman çizelgesi metin ve altyazılarını kesit aralığına kırpıp offset uygular', () => {
    const scenes: Scene[] = [
      {
        id: 'sc1',
        type: 'title',
        templateId: 1,
        title: 'Giriş Başlığı',
        subtitle: '',
        kicker: '',
        duration: 5,
        transition: 'fade',
        transitionDuration: 0.4,
        motionStyle: 'smooth',
        textAnimation: 'normal',
      },
      {
        id: 'sc2',
        type: 'title',
        templateId: 1,
        title: 'Kesit Dışı Sahne',
        subtitle: '',
        kicker: '',
        duration: 10,
        transition: 'fade',
        transitionDuration: 0.4,
        motionStyle: 'smooth',
        textAnimation: 'normal',
      },
    ];
    const subtitles: SubtitleSegment[] = [
      {
        id: 's1',
        startSec: 1.0,
        endSec: 3.5,
        words: [
          { text: 'Merhaba', startSec: 1.0, endSec: 2.0 },
          { text: 'dünya!', startSec: 2.0, endSec: 3.5 },
        ],
      },
      {
        id: 's2',
        startSec: 9.0,
        endSec: 11.0,
        words: [{ text: 'Dışarıda', startSec: 9.0, endSec: 11.0 }],
      },
    ];

    const collected = collectSimpleTimelineOverlays({
      scenes,
      subtitles,
      subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE, enabled: true, offsetSec: 0.5 },
      clipStartMs: 0,
      clipEndMs: 5000,
    });

    // Varsayılan shorts_bold stili v1.0.61 itibarıyla aktif kelime vurgusu için 2 hafif dilim + 1 başlık üretir
    assert.equal(collected.length, 3);
    const subSlices = collected.filter((o) => o.kind === 'subtitle');
    const txt = collected.find((o) => o.kind === 'text');
    assert.equal(subSlices.length, 2);
    assert.equal(subSlices[0].startMs, 1500);
    assert.equal(subSlices[0].endMs, 2500);
    assert.equal(subSlices[0].highlightWordIndex, 0);
    assert.equal(subSlices[1].startMs, 2500);
    assert.equal(subSlices[1].endMs, 4000);
    assert.equal(subSlices[1].highlightWordIndex, 1);
    assert.ok(txt);
    assert.equal(txt.text, 'Giriş Başlığı');
    assert.equal(txt.startMs, 0);
    assert.equal(txt.endMs, 5000);

    // Temiz Şerit (clean_bar) stilinde tek sabit altyazı katmanı + 1 başlık üretilir
    const cleanCollected = collectSimpleTimelineOverlays({
      scenes,
      subtitles,
      subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE, preset: 'clean_bar', enabled: true, offsetSec: 0.5 },
      clipStartMs: 0,
      clipEndMs: 5000,
    });
    assert.equal(cleanCollected.length, 2);
    const cleanSub = cleanCollected.find((o) => o.kind === 'subtitle');
    assert.ok(cleanSub);
    assert.equal(cleanSub.startMs, 1500);
    assert.equal(cleanSub.endMs, 4000);
  });

  it('Uzun satırları güvenli genişliğe göre en fazla 3 satıra sarar', () => {
    const lines = wrapTextLinesForMeasure(
      'Bu çok uzun bir Türkçe altyazı satırıdır ve güvenli alana sığmalıdır',
      220,
      (s) => s.length * 10,
      3
    );
    assert.ok(lines.length >= 2 && lines.length <= 3);
  });

  it('Aşama 1 ile Aşama 2 süre farkını doğru hesaplar', () => {
    const cmp = computeOverlayDurationComparison(5500, 5000);
    assert.ok(cmp);
    assert.equal(cmp.deltaMs, 500);
    assert.equal(cmp.deltaPercent, 10);
    assert.equal(computeOverlayDurationComparison(5500, null), null);
  });

  it('Web ortamında runNativeOverlayExportTest çökmeden Türkçe uyarı fırlatır', async () => {
    await assert.rejects(
      () =>
        runNativeOverlayExportTest({
          mediaUrl: 'blob:https://example.com/fake',
          fileName: 'sample.mp4',
          startMs: 0,
          endMs: 5000,
          overlays: buildPhase2SampleTurkishOverlays(5000, '9:16'),
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /Yalnızca Android cihazda kullanılabilir/);
        return true;
      }
    );
  });
});
