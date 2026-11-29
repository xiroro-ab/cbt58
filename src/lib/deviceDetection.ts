/**
 * Utilitas Deteksi Perangkat & Lingkungan Aplikasi CBT SMPN 58 Palembang
 */

/**
 * Mendeteksi apakah web sedang berjalan di dalam Aplikasi Android (Exambro / APK WebView)
 * atau lingkungan PWA/Standalone di mana layar penuh sudah dikelola di tingkat OS / native Android.
 */
export function isAndroidOrExambroApp(): boolean {
  if (typeof window === 'undefined') return false;

  // 1. Injeksi Javascript Interface resmi dari aplikasi Android Exambro
  if (
    Boolean((window as any).AndroidExambro) ||
    Boolean((window as any).Android) ||
    Boolean((window as any).Exambro) ||
    Boolean((window as any).CBTApp)
  ) {
    return true;
  }

  // 2. Deteksi Android WebView via User Agent
  const ua = navigator.userAgent || '';
  const isAndroid = /Android/i.test(ua);
  if (isAndroid) {
    // Indikator resmi WebView di Android:
    // - wv (identitas resmi Chrome WebView di Android Lollipop ke atas)
    // - Version/X.X (identitas bawaan Android WebView)
    // - Kata kunci Exambro, CBT, MobileApp, dll.
    // - Ketiadaan browser Chrome standar
    const isWebView =
      /wv/i.test(ua) ||
      /Version\/[0-9.]+/i.test(ua) ||
      /Exambro/i.test(ua) ||
      /CBT/i.test(ua) ||
      !/Chrome\/[0-9.]+\s+Mobile/i.test(ua);

    if (isWebView) return true;
  }

  // 3. Standalone Display Mode (PWA, TWA, atau Fullscreen APK wrapper)
  try {
    if (
      window.matchMedia?.('(display-mode: standalone)').matches ||
      window.matchMedia?.('(display-mode: fullscreen)').matches ||
      (navigator as any).standalone === true
    ) {
      return true;
    }
  } catch {}

  // 4. Deteksi apakah HTML5 Fullscreen API sama sekali tidak didukung oleh browser/container ini
  if (isAndroid && typeof document !== 'undefined') {
    const isFullscreenApiSupported = Boolean(
      document.fullscreenEnabled ||
      (document as any).webkitFullscreenEnabled ||
      (document as any).mozFullScreenEnabled ||
      (document as any).msFullscreenEnabled
    );
    if (!isFullscreenApiSupported) {
      return true;
    }
  }

  return false;
}

/**
 * Mendeteksi apakah perangkat saat ini berbasis Android atau perangkat sentuh mobile
 * (digunakan untuk membedakan perlakuan tekan lama/copy-paste senyap vs pelanggaran di web PC).
 */
export function isAndroidDevice(): boolean {
  if (typeof window === 'undefined') return false;
  if (isAndroidOrExambroApp()) return true;
  const ua = navigator.userAgent || '';
  return /Android/i.test(ua) || /Mobile|Tablet|iPad|iPhone/i.test(ua);
}
