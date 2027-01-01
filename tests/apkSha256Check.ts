import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import type { TestContext } from 'node:test';

export interface LatestJsonLike {
  version?: string;
  versionCode?: number;
  apkUrl?: string;
  sha256?: string;
}

/**
 * Verifies latest.json's sha256 against a matching local APK in `releases/`
 * (or Gradle release output). Marks the test as skipped when no local APK exists.
 */
export function verifyLatestApkSha256(t: TestContext, latest?: LatestJsonLike): void {
  const data: LatestJsonLike =
    latest ?? JSON.parse(readFileSync(resolve('latest.json'), 'utf8'));

  const expectedHash = (data.sha256 || '').trim().toLowerCase();
  const candidates: string[] = [];

  if (data.apkUrl) {
    try {
      const urlFile = basename(new URL(data.apkUrl).pathname);
      if (urlFile) {
        candidates.push(resolve('releases', urlFile));
      }
    } catch {
      const rawFile = basename(data.apkUrl);
      if (rawFile) {
        candidates.push(resolve('releases', rawFile));
      }
    }
  }
  if (data.version && data.versionCode !== undefined) {
    candidates.push(
      resolve('releases', `wero-studio-${data.version}-${data.versionCode}.apk`)
    );
  }
  candidates.push(resolve('android/app/build/outputs/apk/release/app-release.apk'));

  const existingApkPath = candidates.find((p) => existsSync(p));
  if (!existingApkPath) {
    t.skip('Yerel APK dosyası releases/ altında bulunamadı; sha256 doğrulaması atlandı.');
    return;
  }

  assert.match(
    expectedHash,
    /^[a-f0-9]{64}$/,
    'latest.json sha256 alanı geçerli bir 64 karakter hex özet olmalı'
  );
  const actualHash = createHash('sha256')
    .update(readFileSync(existingApkPath))
    .digest('hex')
    .toLowerCase();
  assert.equal(actualHash, expectedHash);
}
