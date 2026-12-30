import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  loadYouTubeUltraAutomation,
  saveYouTubeUltraAutomation,
} from '../src/youtube/youtubeSettingsStorage.ts';
import {
  buildLocalYouTubePackageDraft,
  evaluateUltraAutomationGate,
  pickBestThumbnailTemplateForVideo,
  sanitizeYouTubePackage,
} from '../src/youtube/packager.ts';
import { sanitizePromptLeak } from '../src/aiDirector/promptLeakSanitizer.ts';
import { runAIDirectorPipeline } from '../src/aiDirector/directorEngine.ts';
import { buildPromptRulebook } from '../src/aiDirector/promptRulebook.ts';
import { AIWizardConfig } from '../src/aiDirector/types.ts';
import { MediaItem, getExportOutputResolution } from '../src/types.ts';

function withMockLocalStorage(fn: (store: Map<string, string>) => void) {
  const store = new Map<string, string>();
  const orig = (globalThis as { localStorage?: unknown }).localStorage;
  (globalThis as { localStorage: Storage }).localStorage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
  try {
    fn(store);
  } finally {
    if (orig === undefined) {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    } else {
      (globalThis as { localStorage: unknown }).localStorage = orig;
    }
  }
}

describe('Wero Studio v1.0.65 (versionCode 66) Düzeltmeleri', () => {
  it('Hata 1: Ultra Otomasyon varsayılan KAPALI, kalıcı depolanır, onay modalını atlar ve güvenlik freni yalnızca gerçek engelde devreye girer', () => {
    withMockLocalStorage(() => {
      assert.equal(loadYouTubeUltraAutomation(), false);
      saveYouTubeUltraAutomation(true);
      assert.equal(loadYouTubeUltraAutomation(), true);
      saveYouTubeUltraAutomation(false);
      assert.equal(loadYouTubeUltraAutomation(), false);
    });

    const allowed = evaluateUltraAutomationGate({
      ultraEnabled: true,
      exportSucceeded: true,
      integrityValid: true,
      isNativeAndroid: true,
      isAuthenticated: true,
      tokenExpired: false,
      reauthRequired: false,
      visibility: 'unlisted',
      scheduledLocalIso: '',
    });
    assert.equal(allowed.allowUpload, true);

    const blockedExpired = evaluateUltraAutomationGate({
      ultraEnabled: true,
      exportSucceeded: true,
      integrityValid: true,
      isNativeAndroid: true,
      isAuthenticated: true,
      tokenExpired: true,
      reauthRequired: false,
      visibility: 'private',
      scheduledLocalIso: '',
    });
    assert.equal(blockedExpired.allowUpload, false);
    assert.equal(blockedExpired.blockCode, 'auth_expired');

    const blockedPastSchedule = evaluateUltraAutomationGate({
      ultraEnabled: true,
      exportSucceeded: true,
      integrityValid: true,
      isNativeAndroid: true,
      isAuthenticated: true,
      tokenExpired: false,
      reauthRequired: false,
      visibility: 'scheduled',
      scheduledLocalIso: '2020-01-01T10:00',
      nowMs: Date.now(),
    });
    assert.equal(blockedPastSchedule.allowUpload, false);
    assert.equal(blockedPastSchedule.blockCode, 'invalid_schedule');

    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf-8');
    assert.match(appSrc, /setYoutubeReviewOpen\(!isUltra\)/);
    assert.match(appSrc, /evaluateUltraAutomationGate\(/);
    assert.match(appSrc, /executeYouTubeUpload\(/);
    assert.match(appSrc, /type:\s*'SAFETY_BRAKE'/);
  });

  it('Hata 2: 4 adımlı AIWizardConfig 9:16 Dikey (1080x1920) seçimini başından exportuna kadar korur', async () => {
    const out1080Vertical = getExportOutputResolution('9:16', '1080p');
    assert.deepEqual(out1080Vertical, { width: 1080, height: 1920 });

    const rulebook = buildPromptRulebook({
      prompt: 'Yatay YouTube anlatımı gibi ama görselleri göster',
      format: '9:16',
      videoStyle: 'energetic_youtube',
      mediaDisplayNames: ['Oynanış Klibi'],
    });
    assert.equal(rulebook.targetFormat, '9:16');

    const fakeVisual: MediaItem = {
      id: 'vis_1',
      name: 'Oynanış Klibi.jpg',
      kind: 'image',
      mimeType: 'image/jpeg',
      url: 'data:image/jpeg;base64,',
      size: 2048,
      width: 1080,
      height: 1920,
    };

    const wizardConfig: AIWizardConfig = {
      format: '9:16',
      targetDurationSec: 30,
      videoStyle: 'energetic_youtube',
      runMode: 'local_only',
      prompt: 'Akıcı kurgu yap, görselleri net göster.',
      bgMusicAutoDuck: false,
      subtitlesEnabled: false,
      keepCurrentTheme: true,
      activeAgents: {
        transcriber: true,
        clipExtractor: true,
        designer: true,
        qaInspector: true,
        copywriter: true,
        director: true,
      },
    };

    const plan = await runAIDirectorPipeline([fakeVisual], {
      prompt: wizardConfig.prompt,
      videoStyle: wizardConfig.videoStyle,
      runMode: wizardConfig.runMode,
      format: wizardConfig.format,
      targetDurationSec: wizardConfig.targetDurationSec,
      bgMusicAutoDuck: wizardConfig.bgMusicAutoDuck,
      subtitlesEnabled: wizardConfig.subtitlesEnabled,
      wizardConfig,
      primaryProvider: 'gemini',
      allowFallback: true,
      groqApiKey: '',
      geminiApiKey: '',
      selectedAudioIds: [],
      selectedVisualIds: [fakeVisual.id],
      mediaNotes: {
        [fakeVisual.id]: {
          mediaId: fakeVisual.id,
          displayName: 'Yeni Sezon Harita İncelemesi',
          note: 'Gece modunda merkez kule ve ışıklı sokaklar görünüyor',
        },
      },
    });

    assert.equal(plan.format, '9:16');
    assert.equal(plan.recommendedSubtitlesEnabled, false);
    assert.equal(plan.recommendedBgMusicAutoDuck, false);
    assert.equal(plan.wizardConfig?.format, '9:16');
    assert.equal(plan.wizardConfig?.targetDurationSec, 30);
    assert.equal(plan.promptRulebook?.targetFormat, '9:16');
  });

  it('Hata 3: SIFIR Prompt Sızıntısı — kullanıcı yönergeleri sahne, kapak, başlık, açıklama ve etiketlere ASLA sızmaz', async () => {
    const dirtyPrompt =
      'Bu bir denemedir. Arka plan kırmızı olsun, hızlı geçiş yap, Shorts videosu hazırla, deneme kelimesi geçmesin.';

    const sanitized = sanitizePromptLeak({
      candidate: 'Bu bir denemedir. Arka plan kırmızı olsun.',
      userPrompt: dirtyPrompt,
      fallbacks: ['Şehir Turu Başlıyor'],
      kind: 'scene_title',
    });
    assert.equal(sanitized, 'Şehir Turu Başlıyor');

    const imgItem: MediaItem = {
      id: 'm_1',
      name: 'Bosphorus Sunset.jpg',
      kind: 'image',
      mimeType: 'image/jpeg',
      url: 'data:image/jpeg;base64,',
      size: 4096,
      width: 1080,
      height: 1920,
    };

    const plan = await runAIDirectorPipeline([imgItem], {
      prompt: dirtyPrompt,
      videoStyle: 'shorts_fast',
      runMode: 'local_only',
      format: '9:16',
      primaryProvider: 'gemini',
      allowFallback: false,
      groqApiKey: '',
      geminiApiKey: '',
      selectedAudioIds: [],
      selectedVisualIds: [imgItem.id],
      mediaNotes: {
        [imgItem.id]: {
          mediaId: imgItem.id,
          displayName: 'Boğaz Gün Batımı',
          note: 'Sahil boyunca yürüyüş ve gün batımı manzarası',
        },
      },
      existingSubtitles: [
        {
          id: 'sub_1',
          startSec: 0,
          endSec: 4,
          words: [
            { text: 'İstanbul', startSec: 0, endSec: 0.7 },
            { text: 'sahilinde', startSec: 0.7, endSec: 1.5 },
            { text: 'harika', startSec: 1.5, endSec: 2.3 },
            { text: 'bir', startSec: 2.3, endSec: 2.7 },
            { text: 'gün', startSec: 2.7, endSec: 3.3 },
            { text: 'batımı.', startSec: 3.3, endSec: 4 },
          ],
        },
      ],
    });

    const leakForbiddenRe = /bu bir denemedir|arka plan kırmızı|kırmızı olsun|hızlı geçiş yap|shorts videosu hazırla|kelimesi geçmesin/i;

    for (const scene of plan.scenes) {
      assert.doesNotMatch(scene.title || '', leakForbiddenRe, `Sahne başlığı sızdı: ${scene.title}`);
      assert.doesNotMatch(scene.subtitle || '', leakForbiddenRe, `Sahne alt başlığı sızdı: ${scene.subtitle}`);
      if (scene.type === 'title') {
        assert.doesNotMatch(scene.kicker || '', leakForbiddenRe, `Sahne rozeti sızdı: ${scene.kicker}`);
      }
      if (scene.type === 'cards') {
        for (const c of scene.cards) {
          assert.doesNotMatch(c.title || '', leakForbiddenRe);
          assert.doesNotMatch(c.description || '', leakForbiddenRe);
        }
      }
      if (scene.type === 'list') {
        for (const it of scene.items) {
          assert.doesNotMatch(it.title || '', leakForbiddenRe);
        }
      }
    }

    const ytDraft = buildLocalYouTubePackageDraft({
      scenes: plan.scenes,
      subtitles: plan.subtitles,
      prompt: dirtyPrompt,
      projectName: 'Boğaz Gün Batımı',
      format: '9:16',
      visibility: 'public',
      rulebook: plan.promptRulebook,
    });

    const ytSanitized = sanitizeYouTubePackage(
      {
        ...ytDraft,
        title: 'Bu bir denemedir arka plan kırmızı olsun',
        titleSuggestions: ['Bu bir denemedir', 'Boğaz Gün Batımı Turu', 'Hızlı geçiş yap'],
        description: `${dirtyPrompt}\nİstanbul sahilinde harika bir gün batımı manzarası.`,
        tags: ['deneme', 'arka plan kırmızı', 'istanbul', 'gün batımı'],
      },
      plan.promptRulebook,
      dirtyPrompt,
      'İstanbul sahilinde harika bir gün batımı.'
    );

    assert.doesNotMatch(ytSanitized.title, leakForbiddenRe);
    for (const sug of ytSanitized.titleSuggestions) {
      assert.doesNotMatch(sug, leakForbiddenRe);
    }
    assert.doesNotMatch(ytSanitized.description, leakForbiddenRe);
    for (const tag of ytSanitized.tags) {
      assert.doesNotMatch(tag, leakForbiddenRe);
    }

    const thumbPick = pickBestThumbnailTemplateForVideo({
      scenes: plan.scenes,
      mediaItems: [imgItem],
      prompt: dirtyPrompt,
      projectName: 'Boğaz Gün Batımı',
      titleHint: 'Bu bir denemedir arka plan kırmızı olsun',
      rulebook: plan.promptRulebook,
    });
    assert.doesNotMatch(thumbPick.draft.title, leakForbiddenRe);
    assert.doesNotMatch(thumbPick.draft.accentText, leakForbiddenRe);
  });
});
