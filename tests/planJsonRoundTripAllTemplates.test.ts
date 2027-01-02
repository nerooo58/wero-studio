import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyExternalPlanJson,
  exportCurrentProjectPlanJson,
  generateExternalPlanPromptForAI,
} from '../src/aiDirector/externalPlanJson.ts';
import {
  getTemplateFieldDefs,
  getTemplateMultiFieldSchema,
} from '../src/aiDirector/catalogSummary.ts';
import { TEMPLATE_CATALOG } from '../src/scenes/templates/catalog.ts';
import { THEME_PALETTES } from '../src/presets.ts';
import {
  MediaItem,
  ProjectSettings,
  Scene,
  SceneType,
} from '../src/types.ts';
import { SubtitleSegment, SubtitleStyle } from '../src/subtitles/types.ts';

const SAMPLE_MEDIA: MediaItem[] = [
  {
    id: 'm-vid-1',
    name: 'clip-one.mp4',
    kind: 'video',
    mimeType: 'video/mp4',
    url: 'blob:clip-one',
    size: 4096,
    duration: 24,
    width: 1920,
    height: 1080,
  },
  {
    id: 'm-img-1',
    name: 'photo-two.jpg',
    kind: 'image',
    mimeType: 'image/jpeg',
    url: 'blob:photo-two',
    size: 2048,
    width: 1920,
    height: 1080,
  },
  {
    id: 'm-aud-speech',
    name: 'voice.wav',
    kind: 'audio',
    mimeType: 'audio/wav',
    url: 'blob:voice',
    size: 1024,
    duration: 30,
  },
  {
    id: 'm-aud-bgm',
    name: 'music.mp3',
    kind: 'audio',
    mimeType: 'audio/mpeg',
    url: 'blob:music',
    size: 1024,
    duration: 60,
  },
];

function buildRichSettings(): ProjectSettings {
  return {
    format: '16:9',
    outputLanguage: 'tr',
    palette: { ...THEME_PALETTES[0] },
    showWaveform: true,
    backgroundMotion: 'movingDotGrid',
    masterAudioId: 'm-aud-speech',
    masterAudioVolume: 0.92,
    masterAudioMuted: false,
    bgMusicMediaId: 'm-aud-bgm',
    bgMusicVolume: 0.145,
    bgMusicManualVolume: true,
    bgMusicMuted: false,
    bgMusicLoop: true,
    bgMusicAutoDuck: true,
    bgMusicFadeInOut: true,
    bgMusicBeatSnap: true,
    bgMusicBpm: 124,
    sfxEnabled: true,
    sfxEvents: [
      { id: 'sfx-a', type: 'whoosh', startSec: 0, gainDb: -12 },
      { id: 'sfx-b', type: 'impact', startSec: 4, gainDb: -6 },
    ],
    musicDrops: [{ startSec: 2, endSec: 5, reason: 'dramatic' }],
    midRollMarkers: [{ timeSec: 12, timestamp: '00:12', reason: 'break', sceneIndex: 2 }],
    endScreenSafeZoneEnabled: true,
    customEndScreenBridgeText: 'Bir sonraki rehbere hemen geç',
    voiceoverSource: 'user',
    exportResolution: '1080p',
    exportFps: 30,
  };
}

function buildRichSubtitleStyle(): SubtitleStyle {
  return {
    enabled: true,
    preset: 'box_highlight',
    textColor: '#F8FAFC',
    activeColor: '#22D3EE',
    boxColor: '#0B1120',
    fontSize: 52,
    positionY: 'top',
    wordsPerLine: 3,
    offsetSec: 0.15,
  };
}

function buildRichSubtitles(): SubtitleSegment[] {
  return [
    {
      id: 'seg-1',
      startSec: 0.2,
      endSec: 2.8,
      clipId: 'speech-clip-1',
      relStartSec: 0.1,
      relEndSec: 2.7,
      words: [
        { text: 'Merhaba', startSec: 0.2, endSec: 1.2, relStartSec: 0.1, relEndSec: 1.1 },
        { text: 'dünya', startSec: 1.2, endSec: 2.8, relStartSec: 1.1, relEndSec: 2.7 },
      ],
    },
  ];
}

function makeSceneForTemplate(type: SceneType, templateId: number): Scene {
  const schema = getTemplateMultiFieldSchema(type, templateId);
  const extraFields: Record<string, string> | undefined = schema
    ? Object.fromEntries(
        schema.map((entry, idx) => [
          entry.key,
          entry.key === 'title'
            ? `Başlık ${type} ${templateId}`
            : entry.key === 'subtitle'
              ? `Alt başlık ${type} ${templateId}`
              : idx % 3 === 0
                ? '' // intentionally test empty string "" round-trip preservation
                : `Değer ${entry.key} ${templateId}`,
        ])
      )
    : undefined;

  const base = {
    id: `${type}-${templateId}`,
    templateId,
    title: `Başlık ${type} ${templateId}`,
    subtitle: `Alt başlık ${type} ${templateId}`,
    duration: 4,
    transition: 'slideLeft' as const,
    transitionDuration: 0.55,
    transitionDirection: 'right' as const,
    motionStyle: 'elastic' as const,
    textAnimation: 'maskSlide' as const,
    speechClipId: `clip-${type}-${templateId}`,
    source: 'local' as const,
    warnings: ['örnek uyarı'],
  };

  switch (type) {
    case 'title':
      return {
        ...base,
        type: 'title',
        kicker: templateId % 2 === 0 ? '' : `ETİKET ${templateId}`,
        ...(extraFields ? { extraFields } : {}),
      };
    case 'media':
      return {
        ...base,
        type: 'media',
        mediaId: 'm-vid-1',
        layout: 'framed',
        fit: 'cover',
        showCaption: false,
        muteVideo: false,
        mediaStartOffset: 3.25,
        focusX: 0.42,
        focusY: 0.61,
        kenBurns: true,
        mediaSlots: [
          {
            mediaId: 'm-vid-1',
            muteVideo: false,
            startOffset: 3.25,
            focusX: 0.42,
            focusY: 0.61,
            kenBurns: true,
          },
          {
            mediaId: 'm-img-1',
            muteVideo: true,
            startOffset: 0,
            focusX: 0.5,
            focusY: 0.5,
            kenBurns: false,
          },
        ],
        ...(extraFields ? { extraFields } : {}),
      };
    case 'cards':
      return {
        ...base,
        type: 'cards',
        cards: [
          {
            id: `c1-${templateId}`,
            label: '01',
            title: 'Kart Bir',
            description: 'Açıklama bir',
          },
          {
            id: `c2-${templateId}`,
            label: '02',
            title: 'Kart İki',
            description: 'Açıklama iki',
          },
        ],
        ...(extraFields ? { extraFields } : {}),
      };
    case 'list':
      return {
        ...base,
        type: 'list',
        style: 'comparison',
        items: [
          { id: `i1-${templateId}`, title: 'Madde Bir', value: '+%42' },
          { id: `i2-${templateId}`, title: 'Madde İki', value: '+%18' },
        ],
        ...(extraFields ? { extraFields } : {}),
      };
    case 'stat':
      return {
        ...base,
        type: 'stat',
        value: 87.5,
        prefix: '+',
        suffix: '%',
        decimals: 1,
        barProgress: 87.5,
        showBar: true,
        unitLabel: 'PUAN',
        ...(extraFields ? { extraFields } : {}),
      };
    case 'cta':
      return {
        ...base,
        type: 'cta',
        channelName: 'Örnek Kanal',
        handle: '@ornekkanal',
        buttonText: 'Abone Ol',
        endScreenSafeZone: true,
        endScreenBridgeText: 'Sıradaki bölümü kaçırma',
        ...(extraFields ? { extraFields } : {}),
      };
  }
}

test('ALL 240 templates round-trip losslessly through exportCurrentProjectPlanJson -> applyExternalPlanJson', () => {
  const settings = buildRichSettings();
  const subtitleStyle = buildRichSubtitleStyle();
  const subtitles = buildRichSubtitles();
  const types: SceneType[] = ['title', 'media', 'cards', 'list', 'stat', 'cta'];

  let totalChecked = 0;

  for (const type of types) {
    for (const meta of TEMPLATE_CATALOG[type]) {
      const scene = makeSceneForTemplate(type, meta.id);
      const exported = exportCurrentProjectPlanJson({
        projectTitle: `Test ${type}:${meta.id}`,
        settings,
        scenes: [scene],
        subtitles,
        subtitleStyle,
        mediaItems: SAMPLE_MEDIA,
      });

      // Verify every template field is emitted with label, maxLength, and "" for empty fields
      const expectedDefs = getTemplateFieldDefs(type, meta.id);
      const exportedFields = exported.plan.scenes[0].text.fields || [];
      assert.equal(
        exportedFields.length,
        expectedDefs.length,
        `${type}:${meta.id} exported field count mismatch`
      );
      for (const f of exportedFields) {
        assert.equal(typeof f.key, 'string');
        assert.equal(typeof f.label, 'string');
        assert.ok(f.label.length > 0, `${type}:${meta.id} field ${f.key} missing label`);
        assert.ok(f.maxLength > 0, `${type}:${meta.id} field ${f.key} missing maxLength`);
        assert.equal(typeof f.value, 'string');
      }

      // Apply back onto a totally different blank baseline to verify nothing relies on baseSettings
      const blankSettings: ProjectSettings = {
        format: '9:16',
        outputLanguage: 'en',
        palette: { ...THEME_PALETTES[1] },
        showWaveform: false,
        backgroundMotion: 'none',
        masterAudioVolume: 0.1,
        masterAudioMuted: true,
        bgMusicVolume: 0.01,
        bgMusicMuted: true,
        bgMusicLoop: false,
        bgMusicAutoDuck: false,
        bgMusicFadeInOut: false,
        sfxEnabled: false,
        sfxEvents: [],
        musicDrops: [],
        exportResolution: '720p',
        exportFps: 24,
      };

      const applied = applyExternalPlanJson(exported.formattedJson, {
        mediaItems: SAMPLE_MEDIA,
        currentSettings: blankSettings,
        currentSubtitleStyle: {
          enabled: false,
          preset: 'clean_bar',
          textColor: '#000000',
          activeColor: '#000000',
          boxColor: '#000000',
          fontSize: 20,
          positionY: 'bottom',
          wordsPerLine: 6,
          offsetSec: 0,
        },
        includeSubtitles: true,
      });

      assert.equal(applied.ok, true, `${type}:${meta.id} apply failed: ${JSON.stringify(applied.errors)}`);
      assert.deepEqual(applied.settings, settings, `${type}:${meta.id} settings mismatch`);
      assert.deepEqual(applied.subtitleStyle, subtitleStyle, `${type}:${meta.id} subtitleStyle mismatch`);
      assert.deepEqual(applied.subtitles, subtitles, `${type}:${meta.id} subtitles mismatch`);
      assert.equal(applied.scenes.length, 1);

      const roundTripped = applied.scenes[0];
      assert.deepEqual(roundTripped, scene, `${type}:${meta.id} scene round-trip mismatch`);
      totalChecked += 1;
    }
  }

  assert.equal(totalChecked, 240);
});

test('AI schema prompt documents full fields and forbids leaving template text fields empty', () => {
  const prompt = generateExternalPlanPromptForAI({
    aspectRatio: '16:9',
    language: 'tr',
    projectTitle: 'Prompt Testi',
    mediaItems: SAMPLE_MEDIA,
  });

  assert.match(prompt, /projectSettings/);
  assert.match(prompt, /subtitleStyle/);
  assert.match(prompt, /motionStyle/);
  assert.match(prompt, /textAnimation/);
  assert.match(prompt, /transitionDuration/);
  assert.match(prompt, /mediaSlots/);
  assert.match(prompt, /maxLength/);
  assert.match(prompt, /BOŞ BIRAKMA/i);
  assert.match(prompt, /templateFieldDefs/);
});
