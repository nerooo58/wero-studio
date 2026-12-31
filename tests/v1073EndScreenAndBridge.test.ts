import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  END_SCREEN_LAYOUT_16_9,
  END_SCREEN_MAX_DURATION_SEC,
  END_SCREEN_MIN_DURATION_SEC,
  END_SCREEN_SHORT_MAX_SEC,
  END_SCREEN_SHORT_MIN_SEC,
  computeRecommendedEndScreenDurationSec,
  generateNextVideoBridgeText,
  getCircleBoundingRect,
  hasBannedClosingPhrase,
  rectsOverlap,
  stripBannedClosingPhrases,
} from '../src/engine/endScreenSafeZone';
import { applyHorizontalYouTubeProfile } from '../src/engine/horizontalYouTubeProfile';
import { Scene } from '../src/types';

function makeTitleScene(id: string, duration: number, title: string): Scene {
  return {
    id,
    type: 'title',
    templateId: 1,
    kicker: 'GİRİŞ',
    title,
    subtitle: '',
    duration,
    transition: 'none',
    transitionDuration: 0.4,
    motionStyle: 'smooth',
    textAnimation: 'normal',
  };
}

function makeCardScene(id: string, duration: number, title: string): Scene {
  return {
    id,
    type: 'cards',
    templateId: 2,
    title,
    subtitle: '',
    duration,
    transition: 'fade',
    transitionDuration: 0.4,
    motionStyle: 'smooth',
    textAnimation: 'normal',
    cards: [{ id: `${id}_c1`, label: '01', title, description: '' }],
  };
}

function makeCtaScene(id: string, duration: number, title: string, subtitle = ''): Scene {
  return {
    id,
    type: 'cta',
    templateId: 6,
    title,
    subtitle,
    duration,
    transition: 'fade',
    transitionDuration: 0.4,
    motionStyle: 'smooth',
    textAnimation: 'normal',
    channelName: 'Wero Studio',
    handle: '@werostudio',
    buttonText: 'Abone Ol',
  };
}

describe('Wero Studio v1.0.73 — End Screen Safe-Zone, Görüşürüz Yasağı & Yönlendirme Köprüsü', () => {
  it('16:9 End Screen safe-zone alanları (sol/sağ kart, abone ol dairesi, başlık, alt bant) çakışmaz', () => {
    const { width, height, headerZone, leftVideoCard, subscribeCircle, rightVideoCard, footerZone } =
      END_SCREEN_LAYOUT_16_9;
    const subRect = getCircleBoundingRect(subscribeCircle);
    const allRects = [headerZone, leftVideoCard, subRect, rightVideoCard, footerZone];

    for (const r of allRects) {
      assert.ok(r.x >= 0 && r.y >= 0, 'Tüm safe-zone alanları tuval içinde başlamalı');
      assert.ok(r.x + r.width <= width && r.y + r.height <= height, 'Tüm safe-zone alanları tuval sınırını aşmamalı');
    }

    for (let i = 0; i < allRects.length; i++) {
      for (let j = i + 1; j < allRects.length; j++) {
        assert.equal(
          rectsOverlap(allRects[i], allRects[j]),
          false,
          `Safe-zone alanları #${i} ve #${j} birbiriyle çakışmamalı`
        );
      }
    }
  });

  it('Export hatları (exporter.ts, cleanExportEngine.ts, LyricsSubtitleEditorModal.tsx) kılavuz çizgisi çizmez', () => {
    const exporterSrc = readFileSync('src/engine/exporter.ts', 'utf-8');
    const cleanExportSrc = readFileSync('src/engine/cleanExportEngine.ts', 'utf-8');
    const lyricsModalSrc = readFileSync('src/subtitles/LyricsSubtitleEditorModal.tsx', 'utf-8');
    const ctaSceneSrc = readFileSync('src/scenes/ctaScene.ts', 'utf-8');
    const rendererSrc = readFileSync('src/engine/renderer.ts', 'utf-8');

    assert.ok(!/showEndScreenGuides\s*:\s*true/.test(exporterSrc), 'exporter.ts rehber çizmemeli');
    assert.ok(!/drawEndScreenPreviewGuides/.test(exporterSrc), 'exporter.ts rehber fonksiyonunu çağırmamalı');
    assert.ok(!/showEndScreenGuides\s*:\s*true/.test(cleanExportSrc), 'cleanExportEngine.ts rehber çizmemeli');
    assert.ok(!/drawEndScreenPreviewGuides/.test(cleanExportSrc), 'cleanExportEngine.ts rehber fonksiyonunu çağırmamalı');
    assert.ok(!/showEndScreenGuides\s*:\s*true/.test(lyricsModalSrc), 'LyricsSubtitleEditorModal.tsx rehber çizmemeli');
    assert.ok(!/drawEndScreenPreviewGuides/.test(ctaSceneSrc), 'ctaScene.ts rehber çizmemeli (export güvenli)');
    assert.match(rendererSrc, /opts\.showEndScreenGuides\s*===\s*true/);
  });

  it('"görüşürüz", "hoşça kalın", "kendinize iyi bakın", "bay bay", "izlediğiniz için teşekkürler", "video burada bitti" temizlenir', () => {
    const bannedSamples = [
      'Görüşürüz arkadaşlar!',
      'Hoşça kalın, kendinize iyi bakın.',
      'Bay bay!',
      'İzlediğiniz için teşekkürler',
      'Video burada bitti',
      'Bir sonraki videoda görüşürüz',
    ];

    for (const sample of bannedSamples) {
      assert.equal(hasBannedClosingPhrase(sample), true, `Yasaklı kalıp yakalanmalı: ${sample}`);
      const stripped = stripBannedClosingPhrases(sample);
      assert.ok(stripped.removed.length > 0, `En az 1 kalıp kaldırılmalı: ${sample}`);
      assert.equal(hasBannedClosingPhrase(stripped.text), false, `Temizlenmiş metinde yasaklı kalıp kalmamalı: ${stripped.text}`);
    }

    const bridge = generateNextVideoBridgeText({ topicTitle: 'Büyük deney karşılaştırması' });
    assert.equal(hasBannedClosingPhrase(bridge), false);
    assert.ok(bridge.length >= 16);

    const customCleaned = generateNextVideoBridgeText({
      customBridgeText: 'Görüşürüz, bu projenin gizli test sonuçları yandaki videoda',
    });
    assert.equal(hasBannedClosingPhrase(customCleaned), false);
    assert.match(customCleaned, /yandaki videoda/i);
  });

  it('Standart videoda 15–20 sn, kısa videoda (< 90 sn) orantılı 6–10 sn kapanış süresi üretir', () => {
    const short30 = computeRecommendedEndScreenDurationSec(30);
    const short70 = computeRecommendedEndScreenDurationSec(70);
    assert.ok(short30 >= END_SCREEN_SHORT_MIN_SEC && short30 <= END_SCREEN_SHORT_MAX_SEC, `got ${short30}`);
    assert.ok(short70 >= END_SCREEN_SHORT_MIN_SEC && short70 <= END_SCREEN_SHORT_MAX_SEC, `got ${short70}`);
    assert.ok(short70 > short30, 'Daha uzun kısa videoda orantılı kapanış daha uzun olmalı');

    const std120 = computeRecommendedEndScreenDurationSec(120);
    const std300 = computeRecommendedEndScreenDurationSec(300);
    const std600 = computeRecommendedEndScreenDurationSec(600);
    assert.ok(std120 >= END_SCREEN_MIN_DURATION_SEC && std120 <= END_SCREEN_MAX_DURATION_SEC);
    assert.ok(std300 >= END_SCREEN_MIN_DURATION_SEC && std300 <= END_SCREEN_MAX_DURATION_SEC);
    assert.ok(std600 >= END_SCREEN_MIN_DURATION_SEC && std600 <= END_SCREEN_MAX_DURATION_SEC);
  });

  it('Ortak HorizontalYouTubeProfile 4 modda 16:9 kapanışı End Screen Safe-Zone ile düzenler ve veda kalıbını değiştirir', () => {
    // 1) Short video (< 90s)
    const shortRes = applyHorizontalYouTubeProfile({
      format: '16:9',
      topicTitle: 'Android Export Deneyi',
      scenes: [
        makeTitleScene('s1', 4, 'Android Export Hız Testi'),
        makeCardScene('s2', 6, 'İlk Ölçüm'),
        makeCardScene('s3', 6, 'İkinci Ölçüm'),
        makeCtaScene('s4', 4, 'Görüşürüz arkadaşlar!', 'İzlediğiniz için teşekkürler, hoşça kalın'),
      ],
    });
    const shortCta = shortRes.scenes[shortRes.scenes.length - 1];
    assert.equal(shortCta.type, 'cta');
    if (shortCta.type === 'cta') {
      assert.equal(shortCta.endScreenSafeZone, true);
      assert.ok(shortCta.duration >= 6 && shortCta.duration <= 10, `Kısa video kapanış 6–10 sn olmalı (got ${shortCta.duration})`);
      assert.equal(hasBannedClosingPhrase(shortCta.title), false);
      assert.equal(hasBannedClosingPhrase(shortCta.subtitle), false);
      assert.equal(hasBannedClosingPhrase(shortCta.endScreenBridgeText ?? ''), false);
    }
    assert.ok((shortRes.report.removedClosingPhrases?.length ?? 0) >= 2);
    assert.ok(shortRes.report.rules.some((r) => r.id === 'end_screen'));

    // 2) Standard long video (>= 90s) without explicit CTA appends a clean End Screen CTA
    const bodyScenes: Scene[] = [makeTitleScene('l0', 4, 'Yeni Yazılım Projesi')];
    for (let i = 1; i <= 20; i++) bodyScenes.push(makeCardScene(`l${i}`, 6, `Adım ${i}`));
    const longRes = applyHorizontalYouTubeProfile({
      format: '16:9',
      topicTitle: 'Yeni Yazılım Projesi Devlog',
      scenes: bodyScenes,
    });
    const longCta = longRes.scenes[longRes.scenes.length - 1];
    assert.equal(longCta.type, 'cta');
    if (longCta.type === 'cta') {
      assert.equal(longCta.endScreenSafeZone, true);
      assert.ok(longCta.duration >= 15 && longCta.duration <= 20, `Standart video kapanış 15–20 sn olmalı (got ${longCta.duration})`);
    }

    // 3) 9:16 portrait remains untouched
    const portraitRes = applyHorizontalYouTubeProfile({
      format: '9:16',
      scenes: [makeCtaScene('p1', 4, 'Görüşürüz')],
    });
    assert.equal(portraitRes.report.applied, false);
    assert.equal(portraitRes.scenes[0].type === 'cta' ? portraitRes.scenes[0].endScreenSafeZone : undefined, undefined);

    // 4) directorEngine forwards End Screen options through shared HorizontalYouTubeProfile (all 4 modes)
    const directorSrc = readFileSync('src/aiDirector/directorEngine.ts', 'utf-8');
    assert.match(directorSrc, /endScreenSafeZoneEnabled:\s*finalEndScreenSafeZoneEnabled/);
    assert.match(directorSrc, /customEndScreenBridgeText:\s*finalCustomEndScreenBridge/);
  });

  it('Sürüm dosyaları v1.0.75 / versionCode 76 ile tutarlıdır ve sha256 korunmuştur', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf-8'));
    const latest = JSON.parse(readFileSync('latest.json', 'utf-8'));
    const gradle = readFileSync('android/app/build.gradle', 'utf-8');
    const storage = readFileSync('src/storage/studioStorage.ts', 'utf-8');
    const logger = readFileSync('src/diagnostics/crashLogger.ts', 'utf-8');

    assert.equal(pkg.version, '1.0.75');
    assert.equal(pkg.versionCode, 76);
    assert.equal(latest.version, '1.0.75');
    assert.equal(latest.versionCode, 76);
    assert.equal(
      latest.apkUrl,
      'https://github.com/nerooo58/wero-studio/releases/download/v1.0.75+76/wero-studio-1.0.75-76.apk'
    );
    assert.equal(
      latest.sha256,
      '2c170413a8126cb693e507c0261f6089e0bdcab16988f591ccd4f0b16b474690'
    );
    assert.match(gradle, /version:\s*'1\.0\.75',\s*versionCode:\s*76/);
    assert.match(storage, /'1\.0\.75'/);
    assert.match(logger, /'1\.0\.75'/);
    assert.match(logger, /:\s*76;/);
  });
});
