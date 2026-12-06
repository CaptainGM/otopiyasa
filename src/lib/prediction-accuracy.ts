/**
 * Fiyat tahmininin ÖLÇÜLMÜŞ isabeti, emsal sayısına göre.
 *
 * Kaynak: geriye dönük test (6 Ara 2026, scratch/backtest-g.ts, FORM modu). Rastgele seçilen 14.000 yayındaki ilan, ilanın kendisi
 * ve kopyası gizlenerek tahmin formunun girdileriyle (marka, model, yıl, km, durum; donanım yok) canlı tahmin koduyla fiyatlandı ve
 * ilan fiyatıyla karşılaştırıldı. Emsal = aynı model ailesinde ±3 model yılındaki yayındaki ilan sayısı; tahmin sonucundaki
 * `sampleSize` ile aynı kural. Son 14 günde eklenen ilanlarda (yalnız öncesindeki veriyle eğitilerek) sonuçlar biraz daha iyiydi;
 * ekranda daha temkinli olan rastgele test gösterilir.
 *
 * Ekranlardaki eski "güven skoru" (%55–98) ve "±%4 sapma" gibi metinler ölçüme dayanmıyordu. Model ya da test değişirse bu tabloyu
 * yeniden ölç ve güncelle.
 */
export type AccuracyLevel = "yuksek" | "orta" | "sinirli" | "dusuk";

export interface PredictionAccuracy {
  level: AccuracyLevel;
  /** Kullanıcıya gösterilen kısa ad, ör. "Yüksek isabet". */
  label: string;
  /** Bu kademedeki en az emsal sayısı. */
  minComparables: number;
  /** Testte ilan fiyatına ±%10 içinde kalan tahminlerin yüzdesi. */
  within10Pct: number;
  /** Testte ilan fiyatına ±%20 içinde kalan tahminlerin yüzdesi. */
  within20Pct: number;
  /** Testteki medyan mutlak hata (%). */
  medianErrorPct: number;
  /** Bu kademede test edilen ilan sayısı. */
  testedListings: number;
  /** Ölçüm tarihi (YYYY-AA-GG). */
  measuredAt: string;
}

export const PREDICTION_ACCURACY_MEASURED_AT = "2026-12-06";

const TIERS: readonly PredictionAccuracy[] = [
  { level: "yuksek", label: "Yüksek isabet", minComparables: 30, within10Pct: 61, within20Pct: 86, medianErrorPct: 7.6, testedListings: 10206, measuredAt: PREDICTION_ACCURACY_MEASURED_AT },
  { level: "orta", label: "Orta isabet", minComparables: 12, within10Pct: 49, within20Pct: 75, medianErrorPct: 10.4, testedListings: 2319, measuredAt: PREDICTION_ACCURACY_MEASURED_AT },
  { level: "sinirli", label: "Sınırlı isabet", minComparables: 3, within10Pct: 41, within20Pct: 66, medianErrorPct: 13, testedListings: 1058, measuredAt: PREDICTION_ACCURACY_MEASURED_AT },
  { level: "dusuk", label: "Düşük isabet", minComparables: 1, within10Pct: 36, within20Pct: 62, medianErrorPct: 14.5, testedListings: 276, measuredAt: PREDICTION_ACCURACY_MEASURED_AT },
];

/**
 * Emsal sayısına karşılık gelen ölçülmüş isabet. Yayında hiç emsal yoksa (tahmin marka ya da genel regresyondan gelir) ya da
 * regresyon hiç kurulamadıysa null: o durum test edilmedi, isabet uydurulmaz.
 */
export function predictionAccuracy(sampleSize: number, method?: string): PredictionAccuracy | null {
  if (method === "average" || !Number.isFinite(sampleSize) || sampleSize < 1) return null;
  return TIERS.find((t) => sampleSize >= t.minComparables) ?? null;
}
