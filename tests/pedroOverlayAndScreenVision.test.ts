import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  PEDRO_PANEL_FUNCTION_DECLARATIONS,
  PEDRO_SYSTEM_INSTRUCTION,
  getSharedPedroLiveClient,
  resetSharedPedroLiveClientForTests,
} from '../src/pedro/geminiLive.ts';
import { resolveOverlayStatusBadge } from '../src/pedro/overlayBridge.ts';
import { pedroSession } from '../src/pedro/pedroSession.ts';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

test('PEDRO v2.1.1 version (111) is aligned across app config and Android build', () => {
  const pkg = JSON.parse(readProjectFile('package.json')) as {
    version: string;
    versionCode: number;
  };
  const gradle = readProjectFile('android/app/build.gradle');
  const settings = readProjectFile('src/pedro/PedroSettingsScreen.tsx');
  const crashLogger = readProjectFile('src/diagnostics/crashLogger.ts');
  const storage = readProjectFile('src/storage/studioStorage.ts');

  assert.equal(pkg.version, '2.1.1');
  assert.equal(pkg.versionCode, 111);
  assert.match(gradle, /version:\s*'2\.1\.1',\s*versionCode:\s*111/);
  assert.match(gradle, /pkg\.version\s*\?:\s*'2\.1\.1'/);
  assert.match(settings, /'2\.1\.1'/);
  assert.match(crashLogger, /'2\.1\.1'/);
  assert.match(crashLogger, /111/);
  assert.match(storage, /'2\.1\.1'/);
});

test('AndroidManifest and MainActivity wire overlay permissions, foreground service, and OverlayPlugin', () => {
  const manifest = readProjectFile('android/app/src/main/AndroidManifest.xml');
  const mainActivity = readProjectFile(
    'android/app/src/main/java/com/nerooo58/werostudio/MainActivity.java'
  );
  const serviceSrc = readProjectFile(
    'android/app/src/main/java/com/nerooo58/werostudio/OverlayVisionService.kt'
  );
  const pluginSrc = readProjectFile(
    'android/app/src/main/java/com/nerooo58/werostudio/OverlayPlugin.kt'
  );

  assert.match(manifest, /android\.permission\.SYSTEM_ALERT_WINDOW/);
  assert.match(manifest, /android\.permission\.FOREGROUND_SERVICE_MEDIA_PROJECTION/);
  assert.match(manifest, /android:name="\.OverlayVisionService"/);
  assert.match(manifest, /android:foregroundServiceType="[^"]*mediaProjection/);
  assert.match(manifest, /android:name="\.ScreenCaptureActivity"/);

  assert.match(mainActivity, /registerPlugin\(OverlayPlugin\.class\)/);
  assert.match(mainActivity, /OverlayVisionService\.isEnabledInPrefs\(this\)/);

  // Compact 56dp floating orb and single-frame 720p/55% JPEG constraints
  assert.match(serviceSrc, /dpToPx\(56\)/);
  assert.match(serviceSrc, /MAX_CAPTURE_DIMENSION\s*=\s*720/);
  assert.match(serviceSrc, /JPEG_QUALITY\s*=\s*55/);
  assert.match(serviceSrc, /projection\.stop\(\)/);
  assert.match(serviceSrc, /TYPE_APPLICATION_OVERLAY/);

  assert.match(pluginSrc, /@CapacitorPlugin\(name\s*=\s*"OverlayPlugin"\)/);
  assert.match(pluginSrc, /fun captureSingleScreenFrame\(/);
  assert.match(pluginSrc, /fun syncState\(/);
});

test('Single-source Pedro session uses one shared client instance and maps orb states', () => {
  resetSharedPedroLiveClientForTests();
  const c1 = getSharedPedroLiveClient();
  const c2 = getSharedPedroLiveClient();
  assert.equal(c1, c2);

  pedroSession.ensureInitialized();
  const orb = pedroSession.getOrbState();
  assert.ok(['idle', 'listening', 'speaking', 'thinking'].includes(orb));
  resetSharedPedroLiveClientForTests();
});

test('inspectScreen tool and system instruction enforce strictly on-demand single-frame guidance', () => {
  const decl = PEDRO_PANEL_FUNCTION_DECLARATIONS.find((d) => d.name === 'inspectScreen');
  assert.ok(decl, 'inspectScreen tool declaration must exist');
  assert.match(PEDRO_SYSTEM_INSTRUCTION, /Normal sohbette inspectScreen aracını ASLA çağırma/);
  assert.match(PEDRO_SYSTEM_INSTRUCTION, /tek bir kare al/);
  assert.match(PEDRO_SYSTEM_INSTRUCTION, /sağ alttaki artı/);
});

test('Overlay status badge resolves cleanly across closed, permission-needed, and active states', () => {
  assert.equal(
    resolveOverlayStatusBadge({
      enabled: false,
      running: false,
      hasPermission: true,
      nativeSupported: true,
    }),
    'Kapalı'
  );
  assert.equal(
    resolveOverlayStatusBadge({
      enabled: false,
      running: false,
      hasPermission: false,
      nativeSupported: true,
    }),
    'İzin Gerekli'
  );
  assert.equal(
    resolveOverlayStatusBadge({
      enabled: true,
      running: true,
      hasPermission: true,
      nativeSupported: true,
    }),
    'Aktif (Tek Oturum)'
  );
});
