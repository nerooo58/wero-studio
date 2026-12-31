import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MID_ROLL_FIRST_MIN_SEC,
  MID_ROLL_MIN_GAP_SEC,
  applyHorizontalYouTubeProfile,
  computeMidRollMarkers,
  formatMidRollMarkersCopyText,
} from '../src/engine/horizontalYouTubeProfile';
import { buildSceneTimings } from '../src/engine/timeline';
import { Scene } from '../src/types';
import { SpeechClip, SubtitleSegment } from '../src/subtitles/types';

function makeMediaScene(id: string, duration: number, title: string): Scene {
  return {
    id,
    type: 'media',
    templateId: 10,
    title,
    subtitle: '',
    duration,
    transition: 'fade',
    transitionDuration: 0.4,
    motionStyle: 'smooth',
    textAnimation: 'normal',
    layout: 'fullscreen',
    fit: 'cover',
    showCaption: false,
    muteVideo: true,
    mediaStartOffset: 0,
    mediaId: 'm1',
    kenBurns: false,
  };
}

function makeTitleScene(id: string, duration: number, title: string, subtitle = ''): Scene {
  return {
    id,
    type: 'title',
    templateId: 1,
    kicker: 'GİRİŞ',
    title,
    subtitle,
    duration,
    transition: 'none',
    transitionDuration: 0.4,
    motionStyle: 'smooth',
    textAnimation: 'normal',
  };
}

function makeCardScene(id: string, duration: number, title: string, subtitle = ''): Scene {
  return {
    id,
    type: 'cards',
    templateId: 2,
    title,
    subtitle,
    duration,
    transition: 'slideLeft',
    transitionDuration: 0.4,
    motionStyle: 'smooth',
    textAnimation: 'normal',
    cards: [{ id: `${id}_c1`, label: '1', title, description: subtitle }],
  };
}

function makeCtaScene(id: string, duration: number): Scene {
  return {
    id,
    type: 'cta',
    templateId: 6,
    title: 'Abone Ol',
    subtitle: 'Devamı için takip et',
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

describe('Wero Studio v1.0.72 — Ortak HorizontalYouTubeProfile, Retention & Manuel Mid-Roll', () => {
  it('directorEngine 4 modun tamamında tek ortak applyHorizontalYouTubeProfile katmanını çağırır', () => {
    const src = readFileSync('src/aiDirector/directorEngine.ts', 'utf-8');
    assert.match(src, /applyHorizontalYouTubeProfile\(/);
    assert.match(src, /format:\s*authoritativeFormat/);
    assert.match(src, /horizontalProfile/);
    assert.match(src, /midRollMarkers/);
  });

  it('9:16 dikey projelerde HorizontalYouTubeProfile devre dışı kalır', () => {
    const res = applyHorizontalYouTubeProfile({
      format: '9:16',
      scenes: [makeTitleScene('s1', 10, 'Selam arkadaşlar test')],
    });
    assert.equal(res.report.applied, false);
    assert.equal(res.scenes[0].duration, 10);
  });

  it('3–5 sn görsel değişim kuralı: 10–12 sn sabit kareyi böler ve Ken Burns açar (renk filtresi YOK)', () => {
    const scenes = [
      makeTitleScene('s1', 3.5, 'Oyun Motoru Performansı 2026'),
      makeMediaScene('s2', 12, 'Uzun sabit oynanış karesi'),
      makeCardScene('s3', 8.5, 'Orta uzunlukta bilgi kartı'),
      makeCtaScene('s4', 4),
    ];
    const res = applyHorizontalYouTubeProfile({
      format: '16:9',
      scenes,
      topicTitle: 'Oyun Motoru Performansı',
    });

    assert.equal(res.report.applied, true);
    assert.equal(res.report.staticSegmentsPatched, 2);
    // 12s media scene must be split into two <= 6s scenes with Ken Burns active
    assert.ok(res.scenes.length >= 5, '12 sn sabit sahne bölünmeli');
    for (const sc of res.scenes) {
      assert.ok(sc.duration < 9.5, `Hiçbir sahne 9.5 sn+ düz kalmamalı (got ${sc.duration})`);
      if (sc.type === 'media') {
        assert.equal(sc.kenBurns, true, 'Media sahnesinde geometri Ken Burns aktif olmalı');
      }
    }
  });

  it('İlk 5 sn kanca & "Selam arkadaşlar" yasağı yavaş girişleri temizler ve hookPromiseScore hesaplar', () => {
    const scenes = [
      makeTitleScene(
        's1',
        7.5,
        'Selam arkadaşlar, kanalıma hoş geldiniz! Android Export 3x Hızlandı?',
        'Merhaba ben Wero, abone olmayı unutmayın.'
      ),
      makeCardScene('s2', 4, 'Büyük Test Sonucu'),
      makeCtaScene('s3', 4),
    ];
    const subs: SubtitleSegment[] = [
      {
        id: 'sub1',
        startSec: 0,
        endSec: 2.2,
        words: [
          { text: 'Selam', startSec: 0, endSec: 0.4 },
          { text: 'arkadaşlar', startSec: 0.4, endSec: 1.0 },
          { text: 'kanalıma', startSec: 1.0, endSec: 1.5 },
          { text: 'hoş', startSec: 1.5, endSec: 1.8 },
          { text: 'geldiniz', startSec: 1.8, endSec: 2.2 },
        ],
      },
      {
        id: 'sub2',
        startSec: 2.3,
        endSec: 4.8,
        words: [
          { text: 'Android', startSec: 2.3, endSec: 2.8 },
          { text: 'export', startSec: 2.8, endSec: 3.3 },
          { text: 'süresini', startSec: 3.3, endSec: 3.8 },
          { text: '3x', startSec: 3.8, endSec: 4.2 },
          { text: 'hızlandırdık!', startSec: 4.2, endSec: 4.8 },
        ],
      },
    ];

    const res = applyHorizontalYouTubeProfile({
      format: '16:9',
      scenes,
      subtitles: subs,
      topicTitle: 'Android Export 3x Hızlandı',
    });

    assert.equal(res.report.slowIntroRemoved, true);
    assert.ok(res.report.removedIntroPhrases.includes('selam arkadaşlar'));
    assert.ok(!/selam arkadaşlar/i.test(res.scenes[0].title));
    assert.ok(!/kanalıma hoş geldiniz/i.test(res.scenes[0].title));
    assert.ok(res.scenes[0].duration <= 5.0, 'İlk kanca sahnesi <= 5 sn olmalı');
    assert.ok(
      res.subtitles.every((s) => !/selam arkadaşlar/i.test(s.words.map((w) => w.text).join(' ')))
    );
    assert.ok(
      res.report.hookPromiseScore >= 75,
      `Kanca vaadi uyumu yüksek olmalı (got ${res.report.hookPromiseScore})`
    );
  });

  it('Hedef -> Engel / Kriz -> Çözüm 3 perde ritmini gerçek içerikle sıraya koyar (kriz uydurmaz)', () => {
    const scenes = [
      makeTitleScene('hook', 4, '2 GB RAM ile Export Mümkün mü?'),
      makeCardScene('sol', 4, 'Çözüm: Native PCM Başardık'),
      makeCardScene('goal', 4, 'Hedef: Sıfır Çökme Planı'),
      makeCardScene('obs', 4, 'Engel: Bellek Krizi ve Büyük Hata'),
      makeCtaScene('cta', 4),
    ];
    const res = applyHorizontalYouTubeProfile({
      format: '16:9',
      scenes,
      topicTitle: '2 GB RAM Export',
    });

    assert.equal(res.report.storyArcDetected, true);
    const ids = res.scenes.map((s) => s.id);
    assert.ok(ids.indexOf('goal') < ids.indexOf('obs'), 'Hedef, Engelden önce gelmeli');
    assert.ok(ids.indexOf('obs') < ids.indexOf('sol'), 'Engel, Çözümden önce gelmeli');
    assert.equal(ids[ids.length - 1], 'cta');
  });

  it('8+ dk videoda konuşma/cümlenin ortasına düşmeyen manuel midRollMarkers[] üretir (8 dk altında boş)', () => {
    // < 8 min returns empty
    const shortTimings = buildSceneTimings([
      makeTitleScene('a1', 30, 'Giriş'),
      makeCardScene('a2', 30, 'Orta'),
      makeCtaScene('a3', 30),
    ]);
    assert.equal(
      computeMidRollMarkers({ timings: shortTimings, totalDurationSec: 90 }).length,
      0
    );

    // 10 min (600s) video: 30 scenes x 20s each
    const longScenes: Scene[] = [];
    for (let i = 0; i < 30; i++) {
      const title =
        i === 6
          ? 'Büyük Kriz ve Hata!'
          : i === 14
            ? 'Kritik Dönüm Noktası?'
            : i === 22
              ? 'Sonuç ve Büyük Sürpriz'
              : `Bölüm ${i + 1}`;
      longScenes.push(i === 0 ? makeTitleScene(`s${i}`, 20, title) : makeCardScene(`s${i}`, 20, title));
    }
    const longTimings = buildSceneTimings(longScenes);
    const total = longTimings[longTimings.length - 1].end;
    assert.equal(total, 600);

    // Place a speech clip strictly crossing boundary 120s (115s..125s) to prove mid-sentence protection!
    const speech: SpeechClip[] = [
      {
        id: 'sp_cross',
        mediaId: 'aud1',
        name: 'Konuşma',
        sourceStartSec: 0,
        sourceDurationSec: 10,
        timelineStartSec: 115,
        durationSec: 10,
        volume: 1,
        muted: false,
      },
    ];
    const markers = computeMidRollMarkers({
      timings: longTimings,
      totalDurationSec: total,
      speechClips: speech,
    });

    assert.ok(markers.length >= 2 && markers.length <= 4, `Beklenen 2-4 marker (got ${markers.length})`);
    assert.ok(markers[0].timeSec >= MID_ROLL_FIRST_MIN_SEC);
    for (const m of markers) {
      assert.ok(m.timeSec !== 120, 'Konuşma ortasına (120 sn) mid-roll düşmemeli!');
      assert.match(m.timestamp, /^\d{2}:\d{2}$/);
    }
    for (let i = 1; i < markers.length; i++) {
      assert.ok(
        markers[i].timeSec - markers[i - 1].timeSec >= MID_ROLL_MIN_GAP_SEC,
        'Mid-roll noktaları arası en az 2:00 olmalı'
      );
    }
    const copyText = formatMidRollMarkersCopyText(markers);
    assert.match(copyText, /^\d{2}:\d{2} — /m);
  });

  it('Sürüm dosyaları v1.0.75 / versionCode 76 ile tutarlıdır ve sha256 korunmuştur', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf-8'));
    const latest = JSON.parse(readFileSync('latest.json', 'utf-8'));
    const gradle = readFileSync('android/app/build.gradle', 'utf-8');
    const storage = readFileSync('src/storage/studioStorage.ts', 'utf-8');
    const logger = readFileSync('src/diagnostics/crashLogger.ts', 'utf-8');
    const wizard = readFileSync('src/aiDirector/AIDirectorModal.tsx', 'utf-8');

    assert.match(wizard, /8–12 dk \(Mid-Roll\)/);
    assert.equal(pkg.version, '1.0.78');
    assert.equal(pkg.versionCode, 79);
    assert.equal(latest.version, '1.0.78');
    assert.equal(latest.versionCode, 79);
    assert.equal(
      latest.apkUrl,
      'https://github.com/nerooo58/wero-studio/releases/download/v1.0.78+79/wero-studio-1.0.78-79.apk'
    );
    assert.equal(
      latest.sha256,
      '0a0936529e6ef23a3e1398facfc114dadb228e8d66abd54262bfccc8488272cf'
    );
    assert.match(gradle, /version:\s*'1\.0\.78',\s*versionCode:\s*79/);
    assert.match(storage, /'1\.0\.78'/);
    assert.match(logger, /'1\.0\.78'/);
    assert.match(logger, /:\s*79;/);
  });
});
