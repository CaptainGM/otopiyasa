import { checkAverageAlerts, runRadarSweep } from "@/lib/radar";

/**
 * Tarama turu yeni ilan yazdığında çağrılır: radarı hemen bir kez çalıştırır (dakikalık turu beklemeden) ve piyasa
 * ortalaması alarmlarına bakar. Eskiden burada yalnızca e-posta giden ayrı bir eşleştirme vardı; radar taraması
 * (src/lib/radar.ts) onun yerini aldı. Aynı ilan RadarHit tekil indeksi sayesinde iki kez bildirilmez.
 */
export async function checkSubscriptions(): Promise<void> {
  try {
    const res = await runRadarSweep();
    if (res.notified > 0) console.log(`[RADAR] ${res.notified} radar bildirdi (${res.matched} eşleşme, ${res.candidates} aday).`);
  } catch (error) {
    console.error("[RADAR] tarama başarısız:", error);
  }
  try {
    await checkAverageAlerts();
  } catch (error) {
    console.error("[RADAR] ortalama alarmları başarısız:", error);
  }
}
