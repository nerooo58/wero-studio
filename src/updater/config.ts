export const APP_PACKAGE_NAME = 'com.nerooo58.werostudio';

export const GITHUB_RELEASES_URL = 'https://github.com/nerooo58/wero-studio/releases';

// Çoklu güncelleme manifest adresleri (ilk başarılı olan kullanılır)
export const MANIFEST_CANDIDATE_URLS: readonly string[] = [
  'https://raw.githubusercontent.com/nerooo58/wero-studio/main/latest.json',
  'https://cdn.jsdelivr.net/gh/nerooo58/wero-studio@main/latest.json',
  'https://github.com/nerooo58/wero-studio/releases/latest/download/latest.json',
  'https://nerooo58.github.io/wero-studio/latest.json',
];
