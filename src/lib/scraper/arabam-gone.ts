import type { VerifyListingResult } from "@/lib/scraper/verify-listing";

/**
 * Arabam tek tek ilan doğrulamasında "kaldırılmış" kanıtının gücü (bkz. VerifyListingResult.strong).
 *
 * Güçlü kanıt: HTTP 404/410, kategori sayfasına yönlendirme, platform dışı ilan. Bunlar sitenin kendi "ilan yok" cevabıdır;
 * engel ya da bot sayfası değildir, bu yüzden devre kesiciye takılmadan arşivlenir.
 *
 * Zayıf kanıt: sayfanın sonsuz yönlendirme döngüsüne girmesi (net::ERR_TOO_MANY_REDIRECTS). Kaldırılmış ilanların bir kısmında
 * Arabam böyle davranıyor (13 Ekim 2026'da doğrulanmamış 583 ilanın örneğinin üçte biri); ama aynı hata geçici bir engelde de
 * çıkabilir. Bu yüzden tek seferde arşivlenmez, bir sonraki kontrolde de aynıysa güçlü sayılır (bkz. promoteRepeatedGone).
 *
 * Eskiden bu hata "engel" sayılıyordu: art arda engel molası 15 → 120 dk'ya çıkıp bekçiyi saatlerce durduruyordu.
 */
/**
 * Arabam kaldırılan ilanı model sayfasına `?redirectAdvertId=<ilan no>` ile yönlendirir (301). Bu, döngünün ilk adımında
 * görülür ve sitenin kendi "ilan yok" cevabıdır. 5 Ara 2026: bazı modellerde (ör. Hyundai Ioniq 6 Advance) Arabam'ın
 * model sayfası kendi içinde döngüye giriyor (`hyundai-ioniq6-advance` ↔ `hyundai-ioniq6-advan_ce`); döngü hatası bu
 * kanıtı gizlediği için 41 kaldırılmış ilan Ekim'den beri sıranın başında takılı kalıp bekçiye her açılışta "engel" molası
 * verdiriyordu.
 */
export function removedByArabamRedirect(navigationUrls: readonly string[] | undefined): boolean {
  return (navigationUrls || []).some((url) => {
    try {
      const parsed = new URL(url);
      return /(^|\.)arabam\.com$/.test(parsed.hostname) && parsed.pathname.startsWith("/ikinci-el/") && /^\d+$/.test(parsed.searchParams.get("redirectAdvertId") || "");
    } catch {
      return false;
    }
  });
}

export const REMOVED_REDIRECT_REASON = "İlan kaldırılmış: Arabam ilanı model sayfasına yönlendiriyor (redirectAdvertId).";

export function arabamNavigationVerdict(message: string, navigationUrls?: readonly string[]): VerifyListingResult {
  if (removedByArabamRedirect(navigationUrls)) {
    return { status: "gone", strong: true, reason: `${REMOVED_REDIRECT_REASON} Model sayfası Arabam'ın kendi tarafında döngüye giriyor.` };
  }
  if (/ERR_TOO_MANY_REDIRECTS/.test(message)) {
    return {
      status: "gone",
      strong: false,
      reason: "Sayfa sonsuz yönlendirme döngüsüne giriyor (ilan kaldırılmış olabilir); bir sonraki kontrolde de aynıysa arşivlenir.",
    };
  }
  return { status: "blocked", reason: `Tarayıcı doğrulaması başarısız (ilan korunur): ${message}` };
}

/**
 * Zayıf kanıtla "kaldırılmış" görünüp önceki kontrolde de "gone-held" olarak bekletilen ilan bu kez de aynı sonucu verirse,
 * iki bağımsız kontrol (en az bir doğrulama aralığı arayla) birbirini doğrulamış sayılır ve güçlü kanıta yükseltilir.
 */
export function promoteRepeatedGone(result: VerifyListingResult, previousStatus: string | null | undefined): VerifyListingResult {
  if (result.status === "gone" && result.strong === false && previousStatus === "gone-held") {
    return { ...result, strong: true, reason: `${result.reason} İkinci kontrolde de aynı.` };
  }
  return result;
}
