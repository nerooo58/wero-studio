import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

test('WakeWordService stops completely in foreground, Live session, and Overlay mode', () => {
  const wakeService = readProjectFile(
    'android/app/src/main/java/com/nerooo58/werostudio/WakeWordService.kt'
  );
  const wakePlugin = readProjectFile(
    'android/app/src/main/java/com/nerooo58/werostudio/WakeWordPlugin.kt'
  );
  const mainActivity = readProjectFile(
    'android/app/src/main/java/com/nerooo58/werostudio/MainActivity.java'
  );
  const overlayService = readProjectFile(
    'android/app/src/main/java/com/nerooo58/werostudio/OverlayVisionService.kt'
  );
  const pedroSession = readProjectFile('src/pedro/pedroSession.ts');

  // WakeWordService shouldRun checks all blocking conditions
  assert.match(wakeService, /fun shouldRun\(context: Context\): Boolean/);
  assert.match(wakeService, /if \(isAppInForeground\) return false/);
  assert.match(wakeService, /if \(isPausedForLiveSession\) return false/);
  assert.match(wakeService, /if \(OverlayVisionService\.isRunning\) return false/);
  assert.match(wakeService, /fun syncLifecycle\(context: Context\)/);

  // MainActivity marks foreground on start/resume and background on stop/destroy, never auto-starts in onCreate
  assert.doesNotMatch(mainActivity, /WakeWordService\.start\(/);
  assert.match(mainActivity, /WakeWordService\.setAppInForeground\(this, true\)/);
  assert.match(mainActivity, /WakeWordService\.setAppInForeground\(this, false\)/);

  // OverlayVisionService syncs WakeWordService lifecycle on create and destroy
  assert.match(overlayService, /WakeWordService\.syncLifecycle\(this\)/);

  // WakeWordPlugin routes toggle and session state through syncLifecycle / setLiveOrOverlayActive
  assert.match(wakePlugin, /WakeWordService\.syncLifecycle\(context\)/);
  assert.match(wakePlugin, /WakeWordService\.setLiveOrOverlayActive\(context, active\)/);

  // pedroSession blocks wake word across all Live states and active Overlay
  assert.match(pedroSession, /isSessionBlockingWakeWord/);
  assert.match(pedroSession, /snap\.status === 'connecting'/);
  assert.match(pedroSession, /snap\.status === 'reconnecting'/);
  assert.match(pedroSession, /snap\.overlayState\.enabled \|\| snap\.overlayState\.running/);
});

test('WakeWordService silences Android beep streams temporarily and restores user volume safely with >=1.4s backoff', () => {
  const wakeService = readProjectFile(
    'android/app/src/main/java/com/nerooo58/werostudio/WakeWordService.kt'
  );

  assert.match(wakeService, /AudioManager\.STREAM_MUSIC/);
  assert.match(wakeService, /AudioManager\.STREAM_SYSTEM/);
  assert.match(wakeService, /AudioManager\.STREAM_NOTIFICATION/);
  assert.match(wakeService, /savedStreamVolumes/);
  assert.match(wakeService, /mutedStreamsByUs/);
  assert.match(wakeService, /AudioManager\.ADJUST_MUTE/);
  assert.match(wakeService, /AudioManager\.ADJUST_UNMUTE/);
  assert.match(wakeService, /muteBeepStreamsTemporarily/);
  assert.match(wakeService, /restoreBeepStreamsNow/);

  // Smooth backoff >= 1400ms (never 0ms restart)
  assert.match(wakeService, /MIN_RESTART_DELAY_MS\s*=\s*1400L/);
  assert.match(wakeService, /BASE_RESTART_DELAY_MS\s*=\s*1600L/);
  assert.match(wakeService, /max\(MIN_RESTART_DELAY_MS, delayMs\)/);
});

test('Gemini Live uses continuous WebAudio mic stream and never touches SpeechRecognizer', () => {
  const geminiLive = readProjectFile('src/pedro/geminiLive.ts');
  assert.doesNotMatch(geminiLive, /SpeechRecognizer|SpeechRecognition/);
  assert.match(geminiLive, /getUserMedia/);
  assert.match(geminiLive, /track\.readyState === 'live'/);
});
