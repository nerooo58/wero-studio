import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  clearDiagnosticBufferForTest,
  createExportStageTracker,
  getDiagnosticBufferLines,
  getDiagnosticLastStep,
  pushDiagnosticLog,
  redactSensitiveText,
  updateDiagnosticStep,
} from '../src/diagnostics/crashLogger.ts';

describe('Yerel Çökme/Hata Logu ve Gizlilik Koruması (v1.0.59)', () => {
  it('API anahtarı, OAuth token, Client ID, JWT ve şifreleri tamamen maskeler', () => {
    const sample = [
      'key=AIzaSyDummySecretValue1234567890abcd',
      'Authorization: Bearer ya29.a0AfH6SMBxDummyAccessTokenValue9999',
      'refresh_token="1//0gDummyRefreshTokenValue123456"',
      'client_id=123456789012-abc123def456.apps.googleusercontent.com',
      'client_secret=superSecretClientPass123',
      'jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturePart123',
      'password=myTopSecretPassword',
      'https://generativelanguage.googleapis.com/v1beta/models?key=AIzaSyAnotherKey987654321&alt=json',
    ].join('\n');

    const redacted = redactSensitiveText(sample);

    assert.equal(redacted.includes('AIzaSy'), false);
    assert.equal(redacted.includes('ya29.'), false);
    assert.equal(redacted.includes('1//0gDummy'), false);
    assert.equal(redacted.includes('apps.googleusercontent.com'), false);
    assert.equal(redacted.includes('superSecretClientPass123'), false);
    assert.equal(redacted.includes('eyJhbGciOi'), false);
    assert.equal(redacted.includes('myTopSecretPassword'), false);
    assert.match(redacted, /\[MASKED/);
  });

  it('200 satırlık halka tampon sınırını korur ve alt aşama sürelerini ms olarak loglar', () => {
    clearDiagnosticBufferForTest();

    for (let i = 1; i <= 245; i++) {
      pushDiagnosticLog('INFO', 'TEST', `Satir ${i}`, {
        api_key: 'AIzaSyShouldNeverAppearInBuffer12345',
      });
    }

    let lines = getDiagnosticBufferLines();
    assert.equal(lines.length, 200);
    assert.match(lines[0], /Satir 46/);
    assert.match(lines[199], /Satir 245/);
    assert.equal(lines.some((l) => l.includes('AIzaSy')), false);

    const tracker = createExportStageTracker('TEST_STAGE');
    tracker.enterStage('prep', 'Sahne kareleri ve ses hazırlanıyor');
    tracker.enterStage('encode', 'Donanım ile kodlanıyor (Media3 1080p60)');
    tracker.finishCurrent();

    const durations = tracker.getDurationsMs();
    assert.equal(typeof durations.prep, 'number');
    assert.equal(typeof durations.encode, 'number');
    lines = getDiagnosticBufferLines();
    assert.ok(lines.some((l) => l.includes('Aşama bitti: encode') && l.includes('ms)')));

    updateDiagnosticStep(
      'export',
      'Sahne kareleri ve ses hazırlanıyor (kare 2/10)',
      'Authorization: Bearer ya29.shouldNeverLeakToken'
    );
    const stepSummary = getDiagnosticLastStep();
    assert.match(stepSummary, /Sahne kareleri ve ses hazırlanıyor/);
    assert.equal(stepSummary.includes('ya29.'), false);
  });

  it('Android CrashLogManager/Plugin her tür sırrı maskeler ve 10 sn bütünlük zaman aşımı zorunlu kılınır', () => {
    const kotlinPath = path.resolve(
      process.cwd(),
      'android/app/src/main/java/com/nerooo58/werostudio/CrashLogManager.kt'
    );
    const crashPluginPath = path.resolve(
      process.cwd(),
      'android/app/src/main/java/com/nerooo58/werostudio/CrashLogPlugin.kt'
    );
    const nativeExportKtPath = path.resolve(
      process.cwd(),
      'android/app/src/main/java/com/nerooo58/werostudio/NativeExportPlugin.kt'
    );
    const ytAuthKtPath = path.resolve(
      process.cwd(),
      'android/app/src/main/java/com/nerooo58/werostudio/YouTubeAuthPlugin.kt'
    );
    const mainActivityPath = path.resolve(
      process.cwd(),
      'android/app/src/main/java/com/nerooo58/werostudio/MainActivity.java'
    );
    const kt = fs.readFileSync(kotlinPath, 'utf-8');
    const pluginKt = fs.readFileSync(crashPluginPath, 'utf-8');
    const exportKt = fs.readFileSync(nativeExportKtPath, 'utf-8');
    const ytKt = fs.readFileSync(ytAuthKtPath, 'utf-8');
    const java = fs.readFileSync(mainActivityPath, 'utf-8');

    assert.match(kt, /Thread\.setDefaultUncaughtExceptionHandler/);
    assert.match(kt, /MediaStore\.Downloads\.EXTERNAL_CONTENT_URI/);
    assert.match(kt, /WeroStudio-Logs/);
    assert.match(kt, /sanitizeSensitiveText/);
    assert.match(kt, /AIza\[0-9A-Za-z/);
    assert.match(kt, /ya29\\\\\./);
    assert.match(pluginKt, /fun saveDiagnosticLog/);
    assert.match(java, /CrashLogManager\.installUncaughtHandler/);
    assert.match(java, /registerPlugin\(CrashLogPlugin\.class\)/);

    // Single companion object & hard 5s integrity timeout without full-sample scan
    assert.equal((exportKt.match(/companion object/g) || []).length, 1);
    assert.match(exportKt, /TimeUnit\.SECONDS/);
    assert.match(exportKt, /INTEGRITY_TIMEOUT_SECONDS\s*=\s*5L/);
    const verifyFnStart = exportKt.indexOf('private fun verifyMp4Integrity(');
    assert.ok(verifyFnStart >= 0, 'verifyMp4Integrity fonksiyonu bulunmalı');
    const verifyFnSlice = exportKt.slice(verifyFnStart, verifyFnStart + 7000);
    assert.equal(verifyFnSlice.includes('while (true)'), false);
    assert.match(verifyFnSlice, /future\.get\(INTEGRITY_TIMEOUT_SECONDS,\s*TimeUnit\.SECONDS\)/);

    // YouTubeAuthPlugin: 5s integrity timeout on dedicated daemon executor (never uploadExecutor)
    assert.match(ytKt, /private val integrityExecutor = Executors\.newSingleThreadExecutor/);
    assert.match(ytKt, /INTEGRITY_TIMEOUT_SECONDS\s*=\s*5L/);
    assert.match(ytKt, /future\.get\(INTEGRITY_TIMEOUT_SECONDS,\s*TimeUnit\.SECONDS\)/);
    assert.match(ytKt, /SESSION_INIT_TIMEOUT_MS\s*=\s*15_000/);
    assert.match(ytKt, /TOKEN_TIMEOUT_MS\s*=\s*15_000/);
    assert.match(ytKt, /CrashLogManager\.addBreadcrumb\("YouTubeUpload"/);
    assert.match(ytKt, /Oturum ve kanal yetkisi kontrol ediliyor\.\.\./);
    assert.match(ytKt, /Kapak fotoğrafı yükleniyor\.\.\./);
    assert.equal(ytKt.includes('10_000L'), false);
  });

  it('export motorları ve ayar ekranı şeffaf %0-%100 alt aşama etiketleri ve Son Logu Kaydet butonunu içerir', () => {
    const nativeExportPath = path.resolve(
      process.cwd(),
      'src/engine/nativeProjectExport.ts'
    );
    const nativeExportKtPath = path.resolve(
      process.cwd(),
      'android/app/src/main/java/com/nerooo58/werostudio/NativeExportPlugin.kt'
    );
    const modalPath = path.resolve(process.cwd(), 'src/components/ExportModal.tsx');
    const settingsPath = path.resolve(
      process.cwd(),
      'src/components/YouTubeSettingsSection.tsx'
    );

    const nativeSrc = fs.readFileSync(nativeExportPath, 'utf-8');
    const nativeKtSrc = fs.readFileSync(nativeExportKtPath, 'utf-8');
    const modalSrc = fs.readFileSync(modalPath, 'utf-8');
    const settingsSrc = fs.readFileSync(settingsPath, 'utf-8');

    assert.match(nativeSrc, /Sahne kareleri ve ses hazırlanıyor/);
    assert.match(nativeSrc, /Donanım ile kodlanıyor \(Media3/);
    assert.match(nativeSrc, /MP4 kapatılıyor \(muxing \/ faststart\)/);
    assert.match(nativeSrc, /Movies\/Wero Studio klasörüne kaydediliyor/);
    assert.match(nativeSrc, /Hızlı bütünlük doğrulaması \(en fazla 5 sn\)/);
    assert.match(nativeSrc, /Tamamlandı/);

    assert.match(nativeKtSrc, /MP4 kapatılıyor \(muxing \/ faststart\)/);
    assert.match(nativeKtSrc, /Movies\/Wero Studio klasörüne kaydediliyor/);
    assert.match(nativeKtSrc, /Hızlı bütünlük doğrulaması \(en fazla 5 sn\)/);

    assert.match(modalSrc, /state\.stageLabel/);
    assert.match(modalSrc, /Son Logu Kaydet/);
    assert.match(settingsSrc, /Son Logu Kaydet/);
  });
});
