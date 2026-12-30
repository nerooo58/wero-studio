import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createSceneByType } from '../src/presets';
import { PromptRulebook } from '../src/aiDirector/types';
import { THUMBNAIL_TEMPLATES } from '../src/thumbnail/templates';
import { MediaItem, Scene } from '../src/types';
import {
  buildLocalYouTubePackageDraft,
  buildYouTubeVisibilityPayload,
  computeTimelineChapters,
  evaluateUltraAutomationGate,
  formatChapterTimestamp,
  formatFullPackageCopyText,
  formatYouTubeErrorMessage,
  parseAndValidateScheduleUtc,
  pickBestThumbnailTemplateForVideo,
  sanitizeYouTubePackage,
  sanitizeYouTubeTags,
} from '../src/youtube/packager';
import { YOUTUBE_MAX_TAGS_TOTAL_LENGTH, YOUTUBE_MAX_TITLE_LENGTH } from '../src/youtube/types';

function makeScenes(): Scene[] {
  const s1 = createSceneByType('title');
  s1.title = 'Harika Başlangıç';
  s1.duration = 8;
  const s2 = createSceneByType('media');
  s2.title = 'Oynanış Anları';
  s2.duration = 14;
  const s3 = createSceneByType('cta');
  s3.title = 'Abone Ol';
  s3.duration = 10;
  return [s1, s2, s3];
}

function makeRulebook(forbiddenWords: string[], replacements?: Record<string, string>): PromptRulebook {
  return {
    targetFormat: '16:9',
    targetDurationSec: null,
    tempo: 'medium',
    toneHints: [],
    forbiddenWords,
    forbiddenReplacements: replacements,
    requiredWords: [],
    sectionOrderHints: [],
    mediaRules: [],
    skipAllVisuals: false,
    preferOriginalVideoAudio: true,
    domainTerms: ['oyun', 'türkçe'],
  };
}

describe('YouTube Data API v3 — Paketleyici, Zamanlama ve Güvenlik Freni', () => {
  it('zaman çizelgesinden 0:00 ile başlayan temiz bölüm saatleri üretir', () => {
    assert.equal(formatChapterTimestamp(0), '0:00');
    assert.equal(formatChapterTimestamp(65), '1:05');
    assert.equal(formatChapterTimestamp(3723), '1:02:03');

    const chapters = computeTimelineChapters(makeScenes());
    assert.equal(chapters[0].timestamp, '0:00');
    assert.equal(chapters[0].label, 'Harika Başlangıç');
    assert.ok(chapters.length >= 2);
    assert.equal(chapters[chapters.length - 1].label, 'Abone Ol');
  });

  it('4 görünürlük kuralını ve planlanmış UTC publishAt doğrulamasını uygular (geçmiş tarihi reddeder)', () => {
    const nowMs = Date.parse('2026-12-30T12:00:00.000Z');

    const priv = buildYouTubeVisibilityPayload('private', '', nowMs);
    assert.equal(priv.ok, true);
    if (priv.ok) assert.deepEqual(priv.payload, { privacyStatus: 'private' });

    const unlisted = buildYouTubeVisibilityPayload('unlisted', '', nowMs);
    assert.equal(unlisted.ok, true);
    if (unlisted.ok) assert.deepEqual(unlisted.payload, { privacyStatus: 'unlisted' });

    const pub = buildYouTubeVisibilityPayload('public', '', nowMs);
    assert.equal(pub.ok, true);
    if (pub.ok) assert.deepEqual(pub.payload, { privacyStatus: 'public' });

    // Past date MUST be rejected
    const past = buildYouTubeVisibilityPayload('scheduled', '2026-12-30T11:30:00.000Z', nowMs);
    assert.equal(past.ok, false);

    // Invalid string MUST be rejected
    const invalid = parseAndValidateScheduleUtc('gecersiz-tarih', nowMs);
    assert.equal(invalid.valid, false);

    // Valid future date MUST send privacyStatus: "private" + ISO 8601 UTC publishAt
    const future = buildYouTubeVisibilityPayload('scheduled', '2026-12-31T15:30:00.000Z', nowMs);
    assert.equal(future.ok, true);
    if (future.ok) {
      assert.equal(future.payload.privacyStatus, 'private');
      assert.equal(future.payload.publishAt, '2026-12-31T15:30:00.000Z');
    }
  });

  it('yasaklı kelimeleri özyinelemeli temizler ve YouTube karakter sınırlarına uyar', () => {
    const rulebook = makeRulebook(['kuzen'], { kuzen: 'arkadaşlar' });
    const draft = buildLocalYouTubePackageDraft({
      scenes: makeScenes(),
      prompt: 'Kuzenlerle yeni bölüm çektik ve kuzenlerin tepkisi çok iyiydi.',
      projectName: 'Kuzenler Özel',
      format: '16:9',
      visibility: 'private',
      rulebook,
    });

    assert.equal(/kuzen/i.test(draft.title), false);
    assert.equal(/kuzen/i.test(draft.description), false);
    assert.equal(draft.tags.some((t) => /kuzen/i.test(t)), false);
    assert.ok(draft.titleSuggestions.length === 3);
    assert.ok(draft.title.length <= YOUTUBE_MAX_TITLE_LENGTH);

    const longTags = Array.from({ length: 60 }, (_, i) => `etiket_${i}_uzun_kelime`);
    const cleanedTags = sanitizeYouTubeTags(['#Aynı', 'aynı', ...longTags]);
    assert.ok(cleanedTags.join(',').length <= YOUTUBE_MAX_TAGS_TOTAL_LENGTH);
    assert.equal(cleanedTags.filter((t) => t.toLocaleLowerCase('tr-TR') === 'aynı').length, 1);

    const sanitized = sanitizeYouTubePackage(draft, rulebook);
    const copied = formatFullPackageCopyText(sanitized);
    assert.ok(copied.includes('Başlık:'));
    assert.ok(copied.includes('Açıklama:'));
    assert.ok(copied.includes('0:00'));
  });

  it('20 viral kapak şablonundan en uygununu ve 2-3 kelimelik başlığı seçer', () => {
    const media: MediaItem[] = [
      { id: 'img1', name: 'kapak1.png', kind: 'image', url: 'blob:1', mimeType: 'image/png', size: 100 },
      { id: 'img2', name: 'kapak2.png', kind: 'image', url: 'blob:2', mimeType: 'image/png', size: 100 },
    ];
    const picked = pickBestThumbnailTemplateForVideo({
      scenes: makeScenes(),
      mediaItems: media,
      prompt: 'Eski mi yeni mi VS karşılaştırma',
      projectName: 'Büyük Kapışma',
    });

    assert.ok(THUMBNAIL_TEMPLATES.some((t) => t.id === picked.template.id));
    assert.equal(picked.template.id, 'top_yellow_banner_vs');
    assert.ok(picked.draft.title.trim().length > 0);
    assert.equal(picked.videoFramesNeeded.length, 0);
  });

  it('Ultra Otomasyon güvenlik freni tüm riskli durumlarda yüklemeyi durdurur', () => {
    const futureIso = '2027-01-10T18:00:00.000Z';
    const nowMs = Date.parse('2026-12-30T12:00:00.000Z');
    const baseOk = {
      ultraEnabled: true,
      exportSucceeded: true,
      integrityValid: true,
      isNativeAndroid: true,
      isAuthenticated: true,
      tokenExpired: false,
      reauthRequired: false,
      visibility: 'scheduled' as const,
      scheduledLocalIso: futureIso,
      nowMs,
    };

    assert.equal(evaluateUltraAutomationGate(baseOk).allowUpload, true);
    assert.equal(evaluateUltraAutomationGate({ ...baseOk, ultraEnabled: false }).blockCode, 'ultra_disabled');
    assert.equal(evaluateUltraAutomationGate({ ...baseOk, exportSucceeded: false }).blockCode, 'export_failed');
    assert.equal(evaluateUltraAutomationGate({ ...baseOk, integrityValid: false }).blockCode, 'integrity_failed');
    assert.equal(evaluateUltraAutomationGate({ ...baseOk, isNativeAndroid: false }).blockCode, 'web_not_supported');
    assert.equal(evaluateUltraAutomationGate({ ...baseOk, isAuthenticated: false }).blockCode, 'not_connected');
    assert.equal(evaluateUltraAutomationGate({ ...baseOk, tokenExpired: true }).blockCode, 'auth_expired');
    assert.equal(
      evaluateUltraAutomationGate({ ...baseOk, scheduledLocalIso: '2026-01-01T00:00:00.000Z' }).blockCode,
      'invalid_schedule'
    );
    assert.equal(
      evaluateUltraAutomationGate({ ...baseOk, criticalError: 'disk dolu' }).blockCode,
      'critical_error'
    );
  });

  it('API hatalarını anlaşılır Türkçe mesajlara çevirir', () => {
    assert.ok(formatYouTubeErrorMessage('quotaExceeded').includes('kota'));
    assert.ok(formatYouTubeErrorMessage('auth_expired').includes('oturum'));
    assert.ok(formatYouTubeErrorMessage('Failed to fetch').includes('Bağlantı'));
    assert.ok(formatYouTubeErrorMessage('cancelled').includes('iptal'));
    assert.ok(
      formatYouTubeErrorMessage('Custom URI scheme is not enabled for your Android client.').includes(
        'Android Native'
      )
    );
  });
});
