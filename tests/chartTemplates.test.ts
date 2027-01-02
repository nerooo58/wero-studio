import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyExternalPlanJson,
  exportCurrentProjectPlanJson,
  parseExternalTemplateId,
  validateExternalPlanJson,
} from '../src/aiDirector/externalPlanJson';
import { THEME_PALETTES } from '../src/presets';
import { getScenePhase } from '../src/engine/animations';
import { renderChartScene } from '../src/scenes/chartScene';
import {
  chartTypeFromTemplateId,
  createDefaultChartData,
  formatChartValue,
  normalizeChartData,
  templateIdFromChartType,
} from '../src/scenes/chartUtils';
import { DEFAULT_SUBTITLE_STYLE } from '../src/subtitles/types';
import { ChartScene, ProjectSettings } from '../src/types';

const BASE_SETTINGS: ProjectSettings = {
  format: '16:9',
  outputLanguage: 'tr',
  palette: THEME_PALETTES[0],
  showWaveform: false,
  backgroundMotion: 'none',
  masterAudioVolume: 1,
  masterAudioMuted: false,
  bgMusicVolume: 0.1,
  bgMusicMuted: true,
  bgMusicLoop: true,
  bgMusicAutoDuck: false,
  bgMusicFadeInOut: false,
  sfxEnabled: false,
  sfxEvents: [],
  musicDrops: [],
  exportResolution: '1080p',
  exportFps: 30,
};

interface MockCanvasDrawCapture {
  texts: string[];
  lineToCount: number;
  arcSweeps: number[];
  fillRectHeights: number[];
}

function createMockCanvasContext(capture: MockCanvasDrawCapture): CanvasRenderingContext2D {
  const noopGradient = () => ({
    addColorStop: () => {},
  });
  const ctx = {
    save: () => {},
    restore: () => {},
    beginPath: () => {},
    closePath: () => {},
    moveTo: () => {},
    lineTo: () => {
      capture.lineToCount += 1;
    },
    arc: (_x: number, _y: number, _r: number, startAngle: number, endAngle: number) => {
      capture.arcSweeps.push(Math.abs(endAngle - startAngle));
    },
    arcTo: () => {},
    rect: () => {},
    roundRect: () => {},
    ellipse: () => {},
    quadraticCurveTo: () => {},
    fill: () => {},
    stroke: () => {},
    clip: () => {},
    fillRect: (_x: number, _y: number, _w: number, h: number) => {
      capture.fillRectHeights.push(h);
    },
    strokeRect: () => {},
    clearRect: () => {},
    translate: () => {},
    scale: () => {},
    rotate: () => {},
    setLineDash: () => {},
    createLinearGradient: noopGradient,
    createRadialGradient: noopGradient,
    measureText: (text: string) => ({ width: String(text).length * 14 }),
    fillText: (text: string) => {
      capture.texts.push(String(text));
    },
    strokeText: () => {},
    globalAlpha: 1,
    fillStyle: '#FFFFFF',
    strokeStyle: '#FFFFFF',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '24px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetY: 0,
  };
  return ctx as unknown as CanvasRenderingContext2D;
}

test('chart utils map templateId <-> chartType and format values cleanly', () => {
  assert.equal(templateIdFromChartType('line'), 1);
  assert.equal(templateIdFromChartType('bar'), 2);
  assert.equal(templateIdFromChartType('pie'), 3);
  assert.equal(templateIdFromChartType('table'), 4);

  assert.equal(chartTypeFromTemplateId(1), 'line');
  assert.equal(chartTypeFromTemplateId(2), 'bar');
  assert.equal(chartTypeFromTemplateId(3), 'pie');
  assert.equal(chartTypeFromTemplateId(4), 'table');

  assert.equal(formatChartValue(0.1, 'M'), '0.1M');
  assert.equal(formatChartValue(50, 'M'), '50M');
  assert.equal(formatChartValue(12.5, '$'), '$12.5');
  assert.equal(formatChartValue(58, '%'), '58%');

  const partial = normalizeChartData({ type: 'line', labels: ['A', 'B'], values: [1, 2] }, 1);
  assert.equal(partial.unit, '');
  assert.equal(partial.source, '');
});

test('parseExternalTemplateId recognizes chart:line, chart:bar, chart:pie, chart:table and chart:1..4', () => {
  assert.deepEqual(parseExternalTemplateId('chart:line'), {
    found: true,
    type: 'chart',
    numericId: 1,
    canonicalId: 'chart:line',
    usedFallback: false,
  });
  assert.deepEqual(parseExternalTemplateId('chart:bar'), {
    found: true,
    type: 'chart',
    numericId: 2,
    canonicalId: 'chart:bar',
    usedFallback: false,
  });
  assert.deepEqual(parseExternalTemplateId('chart:pie'), {
    found: true,
    type: 'chart',
    numericId: 3,
    canonicalId: 'chart:pie',
    usedFallback: false,
  });
  assert.deepEqual(parseExternalTemplateId('chart:table'), {
    found: true,
    type: 'chart',
    numericId: 4,
    canonicalId: 'chart:table',
    usedFallback: false,
  });
  assert.equal(parseExternalTemplateId('chart:3').canonicalId, 'chart:pie');
});

test('Plan JSON validates, applies, and exports chart:line, chart:bar, chart:pie, chart:table while preserving legacy plans without chart', () => {
  const plan = {
    schemaVersion: '1.0',
    meta: {
      title: 'Flappy Bird Yükselişi',
      aspectRatio: '16:9',
      language: 'tr',
      totalDurationSec: 22,
      bgMusicDb: -22,
      strictTiming: true,
      audioSource: 'none',
    },
    scenes: [
      {
        id: 'scene-legacy-title',
        start: 0,
        end: 3,
        templateId: 'title:1',
        transition: 'fade',
        text: {
          title: 'Bir Gecede Fenomen',
          subtitle: 'Geriye uyumlu açılış sahnesi',
        },
      },
      {
        id: 'scene-line',
        start: 3,
        end: 8,
        templateId: 'chart:line',
        transition: 'fade',
        text: {
          title: 'İndirme Patlaması',
          subtitle: 'Aylık toplam indirme büyümesi',
        },
        chart: {
          type: 'line',
          unit: 'M',
          accentColor: '#22D3EE',
          source: 'Kaynak: Appfigures / Wikipedia',
          labels: ['May 2013', 'Oca 2014', 'Şub 2014'],
          values: [0.1, 1.5, 50],
        },
      },
      {
        id: 'scene-bar',
        start: 8,
        end: 13,
        templateId: 'chart:bar',
        transition: 'slideLeft',
        text: {
          title: 'Yıllık Gelir',
          subtitle: 'Milyon dolar bazında kıyaslama',
        },
        chart: {
          type: 'bar',
          unit: '$',
          accentColor: '#38BDF8',
          labels: ['2022', '2023', '2024'],
          values: [4.2, 11.8, 29.5],
        },
      },
      {
        id: 'scene-pie',
        start: 13,
        end: 17,
        templateId: 'chart:pie',
        transition: 'fade',
        text: {
          title: 'Platform Dağılımı',
          subtitle: 'Kullanıcı payları',
        },
        chart: {
          type: 'pie',
          unit: '%',
          labels: ['iOS', 'Android', 'Diğer'],
          values: [54, 38, 8],
        },
      },
      {
        id: 'scene-table',
        start: 17,
        end: 22,
        templateId: 'chart:table',
        transition: 'fade',
        text: {
          title: 'Dönüm Noktaları',
          subtitle: 'Zaman çizelgesi özeti',
        },
        chart: {
          type: 'table',
          source: 'Kaynak: Geliştirici Arşivi',
          columns: ['Yıl', 'İndirme', 'Durum'],
          rows: [
            ['2013', '100 Bin', 'Yükseliş'],
            ['2014', '50 Milyon', 'Zirve'],
          ],
        },
      },
    ],
  };

  const validation = validateExternalPlanJson(plan);
  assert.equal(validation.valid, true, JSON.stringify(validation.errors));

  const applied = applyExternalPlanJson(plan, {
    mediaItems: [],
    currentSettings: BASE_SETTINGS,
    currentSubtitleStyle: DEFAULT_SUBTITLE_STYLE,
  });

  assert.equal(applied.ok, true, JSON.stringify(applied.errors));
  assert.equal(applied.scenes.length, 5);
  assert.equal(applied.scenes[0].type, 'title');

  const lineScene = applied.scenes[1] as ChartScene;
  assert.equal(lineScene.type, 'chart');
  assert.equal(lineScene.templateId, 1);
  assert.equal(lineScene.chart.type, 'line');
  assert.equal(lineScene.chart.unit, 'M');
  assert.deepEqual(lineScene.chart.labels, ['May 2013', 'Oca 2014', 'Şub 2014']);
  assert.deepEqual(lineScene.chart.values, [0.1, 1.5, 50]);

  const tableScene = applied.scenes[4] as ChartScene;
  assert.equal(tableScene.type, 'chart');
  assert.equal(tableScene.templateId, 4);
  assert.equal(tableScene.chart.type, 'table');
  assert.deepEqual(tableScene.chart.columns, ['Yıl', 'İndirme', 'Durum']);
  assert.deepEqual(tableScene.chart.rows, [
    ['2013', '100 Bin', 'Yükseliş'],
    ['2014', '50 Milyon', 'Zirve'],
  ]);

  const exported = exportCurrentProjectPlanJson({
    projectTitle: 'Grafik Testi',
    settings: BASE_SETTINGS,
    scenes: applied.scenes,
    subtitles: [],
    subtitleStyle: DEFAULT_SUBTITLE_STYLE,
    mediaItems: [],
  });
  assert.equal(exported.plan.scenes[1].templateId, 'chart:line');
  assert.equal(exported.plan.scenes[2].templateId, 'chart:bar');
  assert.equal(exported.plan.scenes[3].templateId, 'chart:pie');
  assert.equal(exported.plan.scenes[4].templateId, 'chart:table');

  const reApplied = applyExternalPlanJson(exported.formattedJson, {
    mediaItems: [],
    currentSettings: BASE_SETTINGS,
    currentSubtitleStyle: DEFAULT_SUBTITLE_STYLE,
  });
  assert.equal(reApplied.ok, true);
  assert.deepEqual(reApplied.scenes, applied.scenes);
});

test('Canvas 2D renderer draws animated chart:line, chart:bar, chart:pie, chart:table cleanly in 16:9 and 9:16', () => {
  const types = ['line', 'bar', 'pie', 'table'] as const;
  const formats = [
    { format: '16:9' as const, w: 1920, h: 1080 },
    { format: '9:16' as const, w: 1080, h: 1920 },
  ];

  for (const chartType of types) {
    const scene: ChartScene = {
      id: `chart-${chartType}`,
      type: 'chart',
      templateId: templateIdFromChartType(chartType),
      title: `${chartType.toUpperCase()} Grafik Başlığı`,
      subtitle: 'Gerçek veri destekli analiz sahnesi',
      duration: 5,
      transition: 'fade',
      transitionDuration: 0.4,
      motionStyle: 'smooth',
      textAnimation: 'normal',
      chart: createDefaultChartData(chartType),
    };

    for (const fmt of formats) {
      const settings: ProjectSettings = { ...BASE_SETTINGS, format: fmt.format };
      const earlyCapture: MockCanvasDrawCapture = {
        texts: [],
        lineToCount: 0,
        arcSweeps: [],
        fillRectHeights: [],
      };
      const lateCapture: MockCanvasDrawCapture = {
        texts: [],
        lineToCount: 0,
        arcSweeps: [],
        fillRectHeights: [],
      };

      renderChartScene(scene, {
        ctx: createMockCanvasContext(earlyCapture),
        width: fmt.w,
        height: fmt.h,
        format: fmt.format,
        outputLanguage: 'tr',
        isPortrait: fmt.format === '9:16',
        palette: settings.palette,
        localTime: 0.4,
        duration: scene.duration,
        globalTime: 0.4,
        showWaveform: false,
        mediaMap: new Map(),
        phase: getScenePhase(0.4, scene.duration, 'smooth'),
        motionStyle: 'smooth',
        textAnimation: 'normal',
        backgroundMotion: 'none',
      });

      renderChartScene(scene, {
        ctx: createMockCanvasContext(lateCapture),
        width: fmt.w,
        height: fmt.h,
        format: fmt.format,
        outputLanguage: 'tr',
        isPortrait: fmt.format === '9:16',
        palette: settings.palette,
        localTime: 3.5,
        duration: scene.duration,
        globalTime: 3.5,
        showWaveform: false,
        mediaMap: new Map(),
        phase: getScenePhase(3.5, scene.duration, 'smooth'),
        motionStyle: 'smooth',
        textAnimation: 'normal',
        backgroundMotion: 'none',
      });

      assert.ok(
        lateCapture.texts.some((t) => t.includes(scene.title.split(' ')[0])),
        `${chartType} ${fmt.format} should draw scene title`
      );
      if (scene.chart.source) {
        assert.ok(
          lateCapture.texts.some((t) => t.includes(scene.chart.source!)),
          `${chartType} ${fmt.format} should render source attribution`
        );
      }
      if (chartType === 'pie') {
        const earlySweep = earlyCapture.arcSweeps.reduce((a, b) => a + b, 0);
        const lateSweep = lateCapture.arcSweeps.reduce((a, b) => a + b, 0);
        assert.ok(lateSweep > earlySweep, 'pie donut sweep should increase over time');
      }
      if (chartType === 'table') {
        assert.ok(
          lateCapture.texts.some((t) => t.includes('50 Milyon')),
          `table ${fmt.format} should render row cell values`
        );
      }
    }
  }
});
