export const APP_PACKAGE_NAME = 'com.nerooo58.werostudio';

export const GITHUB_RELEASES_URL = 'https://github.com/nerooo58/wero-studio/releases';

// Çoklu güncelleme manifest adresleri (en yüksek versionCode seçilir)
// releases/latest/download/latest.json doğrudan son sürüme (no-cache) yönlenir.
export const MANIFEST_CANDIDATE_URLS: readonly string[] = [
  'https://github.com/nerooo58/wero-studio/releases/latest/download/latest.json',
  'https://raw.githubusercontent.com/nerooo58/wero-studio/main/latest.json',
  'https://cdn.jsdelivr.net/gh/nerooo58/wero-studio@main/latest.json',
];

// Tarayıcı / WebView CORS uyumlu manifest adresleri (302 CORS başlığı olmayan redirect hariç)
export const WEB_CORS_MANIFEST_URLS: readonly string[] = [
  'https://raw.githubusercontent.com/nerooo58/wero-studio/main/latest.json',
  'https://cdn.jsdelivr.net/gh/nerooo58/wero-studio@main/latest.json',
];

export const GITHUB_LATEST_RELEASE_API =
  'https://api.github.com/repos/nerooo58/wero-studio/releases/latest';
