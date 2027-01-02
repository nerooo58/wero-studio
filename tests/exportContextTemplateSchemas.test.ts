import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyExternalPlanJson,
  exportCurrentProjectPlanJson,
  validateExternalPlanJson,
} from '../src/aiDirector/externalPlanJson';
import { getTemplateMultiFieldSchema } from '../src/aiDirector/catalogSummary';
import { THEME_PALETTES } from '../src/presets';
import { DEFAULT_SUBTITLE_STYLE } from '../src/subtitles/types';
import {
  CtaScene,
  MediaItem,
  ProjectSettings,
  Scene,
  SceneType,
  StatScene,
  TitleScene,
} from '../src/types';

const BASE_SETTINGS: ProjectSettings = {
  format: '16:9',
  outputLanguage: 'tr',
  palette: THEME_PALETTES[0],
  showWaveform: false,
  backgroundMotion: 'none',
  masterAudioVolume: 1,
  masterAudioMuted: false,
  voiceoverSource: 'user',
};

const SAMPLE_MEDIA: MediaItem = {
  id: 'm-1',
  name: 'ornek_klip.mp4',
  kind: 'video',
  mimeType: 'video/mp4',
  url: 'blob:test/m-1',
  size: 1024,
  duration: 12,
  width: 1920,
  height: 1080,
};

const SAMPLE_SCENES: Scene[] = [
  {
    id: 'sc-1',
    type: 'title',
    templateId: 27,
    kicker: '',
    title: 'Büyük Test',
    subtitle: 'Alt bilgi',
    duration: 4,
    transition: 'fade',
    transitionDuration: 0.3,
    motionStyle: 'smooth',
    textAnimation: 'normal',
  },
];

test('_weroExportContext includes templateSchemas covering all 240 templates accurately', () => {
  const exported = exportCurrentProjectPlanJson({
    projectTitle: 'Şema Test Projesi',
    settings: BASE_SETTINGS,
    scenes: SAMPLE_SCENES,
    subtitles: [],
    subtitleStyle: DEFAULT_SUBTITLE_STYLE,
    mediaItems: [SAMPLE_MEDIA],
  });

  const parsedPayload = JSON.parse(exported.formattedJson) as {
    _weroExportContext?: {
      availableTemplateCount?: number;
      availableTemplates?: Record<SceneType, string[]>;
      templateSchemas?: Record<string, string[]>;
    };
  };

  assert.ok(parsedPayload._weroExportContext, '_weroExportContext must exist');
  const schemas = parsedPayload._weroExportContext.templateSchemas;
  assert.ok(schemas, '_weroExportContext.templateSchemas must exist');
  assert.deepEqual(schemas, exported.templateSchemas);

  const schemaKeys = Object.keys(schemas);
  assert.equal(schemaKeys.length, 244);

  // Every availableTemplate entry must exist in templateSchemas with unique non-empty field keys
  const families: SceneType[] = ['title', 'media', 'cards', 'list', 'stat', 'cta'];
  for (const family of families) {
    const ids = exported.availableTemplates[family];
    assert.equal(ids.length, 40, `${family} should list 40 templates`);
    for (let id = 1; id <= 40; id++) {
      const fullId = `${family}:${id}`;
      assert.ok(ids.includes(fullId), `${fullId} must be in availableTemplates`);
      const fields = schemas[fullId];
      assert.ok(Array.isArray(fields) && fields.length > 0, `${fullId} schema must be non-empty array`);
      assert.equal(new Set(fields).size, fields.length, `${fullId} schema keys must be unique`);

      // Verify 21..40 match getTemplateMultiFieldSchema exactly (+ 'media' for media family)
      const multi = getTemplateMultiFieldSchema(family, id);
      if (multi) {
        const expected = multi.map((f) => f.key);
        if (family === 'media' && !expected.includes('media')) {
          expected.push('media');
        }
        assert.deepEqual(fields, expected, `${fullId} must match multi-field registry schema`);
      }
    }
  }

  // Spot-check real field names called out in issue & across families
  assert.deepEqual(schemas['title:1'], ['title', 'subtitle', 'kicker']);
  assert.deepEqual(schemas['title:27'], [
    'title',
    'chalLeftLabel',
    'chalLeftValue',
    'chalRightLabel',
    'chalRightValue',
    'chalSlogan',
    'subtitle',
  ]);
  assert.deepEqual(schemas['title:28'], ['title', 'quizOptA', 'quizOptB', 'subtitle']);
  assert.deepEqual(schemas['title:31'], [
    'kicker',
    'title',
    'statLabel1',
    'statValue1',
    'statLabel2',
    'statValue2',
  ]);

  assert.deepEqual(schemas['media:1'], ['title', 'subtitle', 'media']);
  assert.deepEqual(schemas['media:19'], ['title', 'media']);
  assert.deepEqual(schemas['media:21'], [
    'docTag',
    'leftTitle',
    'rightTitle',
    'leftNote',
    'rightNote',
    'subtitle',
    'media',
  ]);

  assert.deepEqual(schemas['cards:1'], ['title', 'subtitle', 'cards']);
  assert.deepEqual(schemas['cards:8'], ['title', 'cards']);
  assert.deepEqual(schemas['list:1'], ['title', 'subtitle', 'items']);
  assert.deepEqual(schemas['stat:1'], [
    'title',
    'subtitle',
    'value',
    'prefix',
    'suffix',
    'decimals',
    'unitLabel',
    'barProgress',
    'showBar',
  ]);
  assert.deepEqual(schemas['stat:19'], ['title', 'subtitle', 'barProgress', 'unitLabel']);
  assert.deepEqual(schemas['cta:1'], ['title', 'channelName', 'handle', 'buttonText']);
  assert.deepEqual(schemas['cta:8'], ['channelName', 'handle', 'buttonText']);
  assert.deepEqual(schemas['cta:11'], ['title', 'buttonText']);

  // Exported JSON remains 100% valid for re-import
  const revalidation = validateExternalPlanJson(exported.formattedJson);
  assert.equal(revalidation.valid, true);
});

test('importing plans populated via templateSchemas applies classic & multi-field keys without warnings', () => {
  const plan = {
    schemaVersion: '1.0',
    meta: {
      title: 'Schema Roundtrip',
      aspectRatio: '16:9',
      language: 'tr',
      totalDurationSec: 16,
      bgMusicDb: -22,
      strictTiming: true,
      audioSource: 'none',
    },
    scenes: [
      {
        id: 't1',
        start: 0,
        end: 4,
        templateId: 'title:1',
        transition: 'fade',
        text: {
          title: 'Ana Başlık',
          subtitle: 'Alt Başlık',
          extraFields: { kicker: 'BÖLÜM 1' },
        },
      },
      {
        id: 't27',
        start: 4,
        end: 8,
        templateId: 'title:27',
        transition: 'fade',
        text: {
          title: 'Meydan Okuma',
          subtitle: 'Kural yok',
          extraFields: {
            chalLeftLabel: 'HEDEF',
            chalLeftValue: '100',
            chalRightLabel: 'SÜRE',
            chalRightValue: '10 DK',
            chalSlogan: 'Tek hak!',
          },
        },
      },
      {
        id: 's1',
        start: 8,
        end: 12,
        templateId: 'stat:1',
        transition: 'fade',
        text: {
          title: 'Başarı Oranı',
          subtitle: 'Son test',
          extraFields: {
            value: 92.5,
            prefix: '+',
            suffix: '%',
            decimals: 1,
            unitLabel: 'VERİMLİLİK',
            barProgress: 92,
            showBar: true,
          },
        },
      },
      {
        id: 'c21',
        start: 12,
        end: 16,
        templateId: 'cta:21',
        transition: 'fade',
        text: {
          title: 'Abone Ol',
          extraFields: {
            badge: 'YENİ BÖLÜM',
            notifyNote: 'Zili aç',
            channelName: 'Wero Kanal',
            handle: '@wero',
            buttonText: 'ABONE OL',
            activeState: '1',
          },
        },
      },
    ],
  };

  const validation = validateExternalPlanJson(plan);
  assert.equal(validation.valid, true);
  assert.equal(
    validation.warnings.some((w) => w.code === 'UNKNOWN_EXTRA_FIELD'),
    false
  );

  const applied = applyExternalPlanJson(plan, {
    mediaItems: [],
    currentSettings: BASE_SETTINGS,
  });
  assert.equal(applied.ok, true);

  const title1 = applied.scenes[0] as TitleScene;
  assert.equal(title1.kicker, 'BÖLÜM 1');

  const title27 = applied.scenes[1] as TitleScene;
  assert.equal(title27.extraFields?.chalLeftLabel, 'HEDEF');
  assert.equal(title27.extraFields?.chalSlogan, 'Tek hak!');

  const stat1 = applied.scenes[2] as StatScene;
  assert.equal(stat1.value, 92.5);
  assert.equal(stat1.prefix, '+');
  assert.equal(stat1.suffix, '%');
  assert.equal(stat1.decimals, 1);
  assert.equal(stat1.unitLabel, 'VERİMLİLİK');
  assert.equal(stat1.barProgress, 92);
  assert.equal(stat1.showBar, true);

  const cta21 = applied.scenes[3] as CtaScene;
  assert.equal(cta21.channelName, 'Wero Kanal');
  assert.equal(cta21.handle, '@wero');
  assert.equal(cta21.buttonText, 'ABONE OL');
  assert.equal(cta21.extraFields?.badge, 'YENİ BÖLÜM');
});
