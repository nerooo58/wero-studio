import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  cancelNativeTrimmedClipTest,
  getNativeDeviceCapabilities,
  getPhase1EnvironmentNotice,
  isNativeExportSupported,
  runNativeTrimmedClipTest,
} from '../src/engine/nativeExport';

describe('nativeExport — Aşama 1 Web/Android Güvenli Davranış', () => {
  it('Android dışı web ortamında çökmeden net uyarı döndürür', async () => {
    assert.equal(isNativeExportSupported(), false);
    assert.equal(getPhase1EnvironmentNotice(), 'Yalnızca Android cihazda kullanılabilir');
    assert.equal(await getNativeDeviceCapabilities(), null);
    assert.equal(await cancelNativeTrimmedClipTest(), false);

    await assert.rejects(
      () =>
        runNativeTrimmedClipTest({
          mediaUrl: 'blob:https://example.com/fake',
          fileName: 'sample.mp4',
          startMs: 0,
          endMs: 5000,
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /Yalnızca Android cihazda kullanılabilir/);
        return true;
      }
    );
  });
});
