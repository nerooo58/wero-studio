import assert from 'node:assert/strict';
import test from 'node:test';
import { applyExternalPlanJson } from '../src/aiDirector/externalPlanJson';
import {
  buildSavedProjectRecordFromExternalPlan,
  loadAllProjects,
  saveProjectRecord,
  deleteProjectRecord,
} from '../src/storage/studioStorage';
import { ProjectSettings } from '../src/types';
import { DEFAULT_SUBTITLE_STYLE } from '../src/subtitles/types';

function makeSettings(): ProjectSettings {
  return {
    format: '16:9',
    palette: {
      id: 'koyu-pro',
      name: 'Koyu Pro',
      background: '#08090B',
      card: '#11141A',
      text: '#F2F4F7',
      muted: '#8A92A2',
      accent: '#06B6D4',
    },
    outputLanguage: 'tr',
    backgroundMotion: 'none',
    showWaveform: false,
    masterAudioVolume: 1,
    masterAudioMuted: false,
  };
}

function installMockLocalStorage() {
  const store = new Map<string, string>();
  const mockLs = {
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, val: string) {
      store.set(key, String(val));
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    get length() {
      return store.size;
    },
  };
  (globalThis as Record<string, unknown>).window = {
    localStorage: mockLs,
  };
  return store;
}

test('Plan JSON -> buildSavedProjectRecordFromExternalPlan produces standard schema & persists via fallback when returning home', async () => {
  const store = installMockLocalStorage();
  try {
    const planObj = {
      schemaVersion: '1.0',
      meta: {
        title: 'Uzay Çağı Belgeseli',
        aspectRatio: '16:9',
        language: 'tr',
        totalDurationSec: 4,
        bgMusicDb: -22,
        strictTiming: true,
        audioSource: 'none',
      },
      scenes: [
        {
          id: 'sc_1',
          start: 0,
          end: 4,
          templateId: 'title:1',
          transition: 'fade',
          text: { title: 'Bölüm 1', subtitle: 'Başlangıç' },
        },
      ],
      subtitles: [
        { start: 0, end: 3.5, text: 'Evrenin derinliklerine yolculuk başlıyor.' },
      ],
    };

    const applied = applyExternalPlanJson(JSON.stringify(planObj), {
      mediaItems: [],
      currentSettings: makeSettings(),
      currentSubtitleStyle: DEFAULT_SUBTITLE_STYLE,
    });

    assert.equal(
      applied.ok,
      true,
      `applyExternalPlanJson failed: ${JSON.stringify(applied.errors)}`
    );
    assert.equal(applied.projectTitle, 'Uzay Çağı Belgeseli');
    assert.equal(applied.scenes.length, 1);

    const record = buildSavedProjectRecordFromExternalPlan({
      id: 'proj_plan_test_1',
      planTitle: applied.projectTitle || applied.plan?.meta?.title,
      scenes: applied.scenes,
      settings: applied.settings,
      subtitles: applied.subtitles,
      subtitleStyle: DEFAULT_SUBTITLE_STYLE,
      createdAt: 1700000000000,
      updatedAt: 1700000005000,
    });

    assert.equal(record.id, 'proj_plan_test_1');
    assert.equal(record.name, 'Uzay Çağı Belgeseli');
    assert.equal(record.selectedSceneId, applied.scenes[0].id);
    assert.ok(Array.isArray(record.scenes) && record.scenes.length === 1);
    assert.ok(Array.isArray(record.subtitles) && record.subtitles.length === 1);
    assert.ok(Array.isArray(record.speechClips));
    assert.equal(record.createdAt, 1700000000000);
    assert.equal(record.updatedAt, 1700000005000);

    // IndexedDB isn't available in Node test env -> saveProjectRecord falls back to localStorage
    await saveProjectRecord(record);
    const loaded = await loadAllProjects();
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].id, 'proj_plan_test_1');
    assert.equal(loaded[0].name, 'Uzay Çağı Belgeseli');
    assert.equal(loaded[0].scenes.length, 1);

    // Clean up
    await deleteProjectRecord('proj_plan_test_1');
    const afterDelete = await loadAllProjects();
    assert.equal(afterDelete.length, 0);
  } finally {
    store.clear();
    delete (globalThis as Record<string, unknown>).window;
  }
});
