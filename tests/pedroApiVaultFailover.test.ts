import assert from 'node:assert/strict';
import test from 'node:test';
import {
  QUOTA_COOLDOWN_MS,
  addApiVaultEntry,
  advanceActiveKeyAfterFailure,
  classifyHttpApiError,
  getActiveKey,
  getPrimaryGeminiEntryFromVault,
  getVaultPoolStatus,
  loadApiVault,
  recordVaultKeyError,
  resetAllVaultErrors,
  resetApiVaultRotationForTests,
  testApiVaultEntry,
  clearVaultKeyCooldown,
} from '../src/pedro/apiVault.ts';
import {
  classifyWsCloseError,
  probeGeminiKeyAndLiveModels,
  rankDiscoveredLiveModels,
  resetGeminiLiveDiscoveryCacheForTests,
} from '../src/pedro/geminiLive.ts';

function setupMockWindow(): () => void {
  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem(key: string): string | null {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      store.set(key, String(value));
    },
    removeItem(key: string): void {
      store.delete(key);
    },
    clear(): void {
      store.clear();
    },
  };

  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window: unknown }).window = {
    localStorage: mockLocalStorage,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    dispatchEvent: () => true,
  };

  return () => {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  };
}

test('Only 429 / RESOURCE_EXHAUSTED counts as quota; 400/401/403/404 and WS 1007/1008 never do', () => {
  assert.equal(classifyHttpApiError(429, 'Quota exceeded'), 'quota');
  assert.equal(classifyHttpApiError(503, 'RESOURCE_EXHAUSTED'), 'quota');

  assert.equal(classifyHttpApiError(400, 'API key not valid'), 'auth');
  assert.equal(classifyHttpApiError(400, 'Invalid argument setup'), 'bad_request');
  assert.equal(classifyHttpApiError(401, 'Unauthorized'), 'auth');
  assert.equal(classifyHttpApiError(403, 'Permission denied for project'), 'auth');
  assert.equal(classifyHttpApiError(404, 'Model not found'), 'model');

  assert.equal(classifyWsCloseError(1008, 'models/gemini-4-live is not found for API version v1beta'), 'model');
  assert.equal(classifyWsCloseError(1007, 'Invalid JSON payload received'), 'bad_request');
  assert.equal(classifyWsCloseError(1008, 'API key expired'), 'auth');
  assert.equal(classifyWsCloseError(1006, ''), 'network');
  assert.equal(classifyWsCloseError(1008, 'RESOURCE_EXHAUSTED: quota limit reached'), 'quota');
});

test('Quota cooldown is 30-60s and non-quota errors never fake quota cooldown or Kota Doldu status', () => {
  const restore = setupMockWindow();
  try {
    resetApiVaultRotationForTests();
    assert.ok(QUOTA_COOLDOWN_MS >= 30_000 && QUOTA_COOLDOWN_MS <= 60_000);

    const k1 = addApiVaultEntry({ key: 'AIzaTestKeyNumberOne0001', type: 'gemini', label: 'Key 1' });
    const k2 = addApiVaultEntry({ key: 'AIzaTestKeyNumberTwo0002', type: 'gemini', label: 'Key 2' });
    assert.ok(k1 && k2);

    recordVaultKeyError(k1.id, 'HTTP 403 (PERMISSION_DENIED): API key invalid', 'auth', 403);
    const afterAuthErr = loadApiVault();
    const updatedK1 = afterAuthErr.find((e) => e.id === k1.id)!;
    assert.equal(updatedK1.cooldownUntil, undefined);
    assert.equal(updatedK1.lastErrorKind, 'auth');
    assert.equal(getVaultPoolStatus(updatedK1, afterAuthErr), 'error');

    recordVaultKeyError(k2.id, 'HTTP 429 (RESOURCE_EXHAUSTED): Quota exceeded', 'quota', 429);
    const afterQuota = loadApiVault();
    const updatedK2 = afterQuota.find((e) => e.id === k2.id)!;
    assert.ok(typeof updatedK2.cooldownUntil === 'number');
    assert.equal(updatedK2.lastErrorKind, 'quota');
    assert.equal(getVaultPoolStatus(updatedK2, afterQuota), 'cooldown');

    clearVaultKeyCooldown(k1.id);
    const afterManualReset = loadApiVault();
    assert.equal(getVaultPoolStatus(afterManualReset.find((e) => e.id === k1.id)!, afterManualReset), 'active');

    resetAllVaultErrors('gemini');
    const allCleared = loadApiVault();
    assert.ok(allCleared.every((e) => !e.lastError && !e.cooldownUntil));
  } finally {
    restore();
  }
});

test('10-key Gemini failover advances deterministically index + 1 without repeating failed keys', () => {
  const restore = setupMockWindow();
  try {
    resetApiVaultRotationForTests();
    for (let i = 10; i >= 1; i -= 1) {
      addApiVaultEntry({
        key: `AIzaDeterministicKey_${String(i).padStart(2, '0')}_XXXXXX`,
        type: 'gemini',
        label: `Gemini #${i}`,
      });
    }

    const triedIds = new Set<string>();
    const visitedLabels: string[] = [];

    const first = getPrimaryGeminiEntryFromVault();
    assert.ok(first);
    assert.equal(first.label, 'Gemini #1');
    assert.equal(getActiveKey('gemini'), first.key);

    triedIds.add(first.id);
    visitedLabels.push(first.label);

    let prevId = first.id;
    for (let step = 2; step <= 10; step += 1) {
      recordVaultKeyError(prevId, 'HTTP 429: Quota exceeded', 'quota', 429);
      const next = advanceActiveKeyAfterFailure('gemini', prevId, triedIds);
      assert.ok(next, `Expected next key at step ${step}`);
      assert.equal(next.label, `Gemini #${step}`);
      assert.equal(getActiveKey('gemini'), next.key);
      assert.ok(!triedIds.has(next.id));
      triedIds.add(next.id);
      visitedLabels.push(next.label);
      prevId = next.id;
    }

    assert.equal(visitedLabels.length, 10);
    assert.deepEqual(
      visitedLabels,
      Array.from({ length: 10 }, (_, idx) => `Gemini #${idx + 1}`)
    );
  } finally {
    restore();
  }
});

test('testApiVaultEntry surfaces real HTTP 200, 403, and 429 statuses and Live model discovery works', async () => {
  const restore = setupMockWindow();
  const prevFetch = globalThis.fetch;
  try {
    resetGeminiLiveDiscoveryCacheForTests();

    const ranked = rankDiscoveredLiveModels([
      { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
      {
        name: 'models/gemini-2.5-flash-native-audio-preview-12-2025',
        supportedGenerationMethods: ['bidiGenerateContent'],
      },
      { name: 'models/gemini-4-live', supportedGenerationMethods: ['bidiGenerateContent'] },
    ]);
    assert.deepEqual(ranked, [
      'models/gemini-4-live',
      'models/gemini-2.5-flash-native-audio-preview-12-2025',
    ]);

    // 1) Mock 200 OK with Live models
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          models: [
            {
              name: 'models/gemini-2.5-flash-native-audio-preview-12-2025',
              supportedGenerationMethods: ['bidiGenerateContent'],
            },
            {
              name: 'models/gemini-3.5-flash-lite',
              supportedGenerationMethods: ['generateContent'],
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as typeof fetch;

    const okRes = await testApiVaultEntry({ id: '1', type: 'gemini', key: 'AIzaValidTestKey' });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.status, 200);
    assert.match(okRes.message, /HTTP 200 OK/);
    assert.match(okRes.message, /1 Live/);

    const probeOk = await probeGeminiKeyAndLiveModels('AIzaValidTestKey');
    assert.equal(probeOk.ok, true);
    assert.equal(probeOk.models[0], 'models/gemini-2.5-flash-native-audio-preview-12-2025');

    // 2) Mock 403 Forbidden (must NOT say quota exceeded)
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 403,
            status: 'PERMISSION_DENIED',
            message: 'Generative Language API has not been used in project before.',
          },
        }),
        { status: 403, headers: { 'content-type': 'application/json' } }
      )) as typeof fetch;

    const err403 = await testApiVaultEntry({ id: '2', type: 'gemini', key: 'AIzaRestrictedKey' });
    assert.equal(err403.ok, false);
    assert.equal(err403.status, 403);
    assert.equal(err403.errorKind, 'auth');
    assert.match(err403.message, /HTTP 403 \(PERMISSION_DENIED\)/);
    assert.doesNotMatch(err403.message, /kota/i);

    const probe403 = await probeGeminiKeyAndLiveModels('AIzaRestrictedKey');
    assert.equal(probe403.ok, false);
    assert.equal(probe403.kind, 'auth');
    assert.match(probe403.message || '', /HTTP 403/);

    // 3) Mock 429 Quota exceeded
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 429,
            status: 'RESOURCE_EXHAUSTED',
            message: 'You exceeded your current quota.',
          },
        }),
        { status: 429, headers: { 'content-type': 'application/json' } }
      )) as typeof fetch;

    const err429 = await testApiVaultEntry({ id: '3', type: 'gemini', key: 'AIzaQuotaKey' });
    assert.equal(err429.ok, false);
    assert.equal(err429.status, 429);
    assert.equal(err429.errorKind, 'quota');
    assert.match(err429.message, /HTTP 429 \(RESOURCE_EXHAUSTED\)/);
  } finally {
    globalThis.fetch = prevFetch;
    resetGeminiLiveDiscoveryCacheForTests();
    restore();
  }
});
