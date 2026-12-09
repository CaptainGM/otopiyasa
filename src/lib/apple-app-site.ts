/**
 * iOS Universal Links dosyası (apple-app-site-association). Google ile girişin dönüşü (/mobil-giris) iOS'ta
 * uygulamayı bu dosya sayesinde açar; Android'deki App Link'in karşılığıdır (bkz. .well-known/assetlinks.json).
 *
 * Uygulama kimliği ("TAKIMKIMLIGI.com.otopiyasa.otopiyasa") Apple Developer hesabı açılınca belli olur; o zamana
 * kadar dosya yayınlanmaz (null). Kimlik yazılınca yalnızca APPLE_APP_ID ortam değişkeni eklenir.
 */
/**
 * Uygulamada açılan adresler; Android'deki App Link listesiyle aynı (mobile/android/app/src/main/AndroidManifest.xml):
 * Google girişi dönüşü, ilan, e-posta doğrulama, şifre sıfırlama, teklifler ve radar.
 */
export const APP_LINK_PATHS = ["/mobil-giris*", "/cars/*", "/verify-email", "/reset-password", "/offers", "/offers/*", "/radar"] as const;

export function appleAppSiteAssociation(appId: string | undefined) {
  const id = appId?.trim();
  if (!id) return null;
  return {
    applinks: {
      apps: [],
      details: [{ appID: id, paths: [...APP_LINK_PATHS] }],
    },
  };
}
