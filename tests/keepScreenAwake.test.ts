import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createKeepScreenAwakeController } from '../src/engine/keepScreenAwake.ts';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function makeFakeSentinel() {
  let released = false;
  const listeners = new Set<() => void>();
  const sentinel = {
    released: false,
    type: 'screen' as const,
    onrelease: null,
    addEventListener(type: string, cb: EventListenerOrEventListenerObject) {
      if (type === 'release' && typeof cb === 'function') {
        listeners.add(() => cb(new Event('release')));
      }
    },
    removeEventListener() {},
    dispatchEvent: () => true,
    async release() {
      if (released) return;
      released = true;
      sentinel.released = true;
      for (const l of listeners) l();
    },
    simulateOsRelease() {
      released = true;
      sentinel.released = true;
      for (const l of listeners) l();
    },
  };
  return sentinel;
}

test('keepScreenAwake controller ref-counts overlapping exports and releases only when all complete', async () => {
  const nativeCalls: boolean[] = [];
  const webRequests: ReturnType<typeof makeFakeSentinel>[] = [];
  const activeHistory: boolean[] = [];
  let visible = true;
  let visListener: (() => void) | null = null;

  const controller = createKeepScreenAwakeController({
    async setNativeKeepScreenOn(enabled) {
      nativeCalls.push(enabled);
      return enabled;
    },
    async requestWebWakeLock() {
      const s = makeFakeSentinel();
      webRequests.push(s);
      return s as unknown as WakeLockSentinel;
    },
    isVisible: () => visible,
    onVisibilityChange(cb) {
      visListener = cb;
      return () => {
        visListener = null;
      };
    },
  });

  const unsub = controller.subscribe((active) => activeHistory.push(active));

  const h1 = await controller.acquire('classic-export');
  assert.equal(h1.active, true);
  assert.equal(controller.getHolderCount(), 1);
  assert.deepEqual(nativeCalls, [true]);
  assert.equal(webRequests.length, 1);

  const h2 = await controller.acquire('beta-export');
  assert.equal(h2.active, true);
  assert.equal(controller.getHolderCount(), 2);

  // Releasing one export MUST NOT turn off keep-screen-on while the other is still running
  await h1.release();
  assert.equal(controller.getHolderCount(), 1);
  assert.equal(controller.isActive(), true);
  assert.equal(nativeCalls.includes(false), false);
  assert.equal(webRequests[0].released, false);

  // Simulate background -> OS revokes WakeLock -> return to foreground -> must re-acquire!
  visible = false;
  webRequests[0].simulateOsRelease();
  visible = true;
  visListener?.();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(webRequests.length, 2);
  assert.equal(controller.isActive(), true);

  // Releasing final export disables both native flag and web WakeLock cleanly
  await h2.release();
  assert.equal(controller.getHolderCount(), 0);
  assert.equal(controller.isActive(), false);
  assert.equal(nativeCalls[nativeCalls.length - 1], false);
  assert.equal(webRequests[1].released, true);
  assert.equal(visListener, null);

  unsub();
  assert.equal(activeHistory[0], false);
  assert.equal(activeHistory[activeHistory.length - 1], false);
});

test('All export modes, ExportModal, and Android lifecycle keep the screen awake until export finishes', () => {
  const appSrc = readProjectFile('src/App.tsx');
  const exportModalSrc = readProjectFile('src/components/ExportModal.tsx');
  const galleryPluginSrc = readProjectFile(
    'android/app/src/main/java/com/nerooo58/werostudio/MediaGalleryPlugin.kt'
  );
  const mainActivitySrc = readProjectFile(
    'android/app/src/main/java/com/nerooo58/werostudio/MainActivity.java'
  );

  assert.match(appSrc, /exportState\.status === 'recording'/);
  assert.match(appSrc, /newExportState\.status === 'recording'/);
  assert.match(appSrc, /youtubeSession\.status === 'exporting'/);
  assert.match(appSrc, /keepScreenAwake\.acquire\(/);
  assert.match(appSrc, /keepScreenAwakeActive=\{keepScreenAwakeActive\}/);

  assert.match(exportModalSrc, /Ekran export bitene kadar sürekli açık tutuluyor\./);

  assert.match(galleryPluginSrc, /decorView\.keepScreenOn = true/);
  assert.match(galleryPluginSrc, /FLAG_KEEP_SCREEN_ON/);
  assert.match(galleryPluginSrc, /override fun handleOnResume\(\)/);
  assert.match(mainActivitySrc, /MediaGalleryPlugin\.isKeepScreenOnRequested\(\)/);
  assert.match(mainActivitySrc, /MediaGalleryPlugin\.applyKeepScreenOn\(this, true\)/);
});

test('Version 1.1.0 (101) is consistent across package.json, build.gradle, latest.json, and studioStorage', () => {
  const pkg = JSON.parse(readProjectFile('package.json'));
  const latest = JSON.parse(readProjectFile('latest.json'));
  const gradle = readProjectFile('android/app/build.gradle');
  const storage = readProjectFile('src/storage/studioStorage.ts');

  assert.equal(pkg.version, '1.1.0');
  assert.equal(pkg.versionCode, 101);
  assert.equal(latest.version, '1.1.0');
  assert.equal(latest.versionCode, 101);
  assert.equal(
    latest.apkUrl,
    'https://github.com/nerooo58/wero-studio/releases/download/v1.1.0+101/wero-studio-1.1.0-101.apk'
  );
  assert.match(gradle, /version:\s*'1\.1\.0',\s*versionCode:\s*101/);
  assert.match(storage, /:\s*'1\.1\.0';/);
});
