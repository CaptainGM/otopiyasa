/**
 * Fiyat tahmininin ÖLÇÜLMÜŞ isabeti, emsal sayısına ve formda girilen bilgiye göre.
 *
 * Kaynak: geriye dönük test (6 Ara 2026, scratch/backtest-h.ts, FORM modu, canlı tahmin ayarı DEFAULT_TUNING). Rastgele seçilen
 * 14.000 yayındaki ilan, ilanın kendisi ve kopyası gizlenerek tahmin formunun girdileriyle canlı tahmin koduyla fiyatlandı ve ilan
 * fiyatıyla karşılaştırıldı. Üç girdi düzeyi ayrı ölçüldü:
 *  - "temel": marka, model, yıl, km, vites, yakıt ve durum seçimi (parça şeması boş, paket seçilmemiş),
 *  - "sema": + parça şemasında işaretlenen değişen/boyalı/lokal boyalı adetleri,
 *  - "paket": + şema + paket.
 * Emsal = aynı model ailesinde ±3 model yılındaki yayındaki ilan sayısı (tahmindeki `sampleSize` ile aynı kural). Son 14 günde
 * eklenen ilanlarda (yalnız öncesindeki veriyle eğitilerek) sonuçlar biraz daha iyiydi; ekranda daha temkinli olan rastgele test
 * gösterilir. Paket seçilip şema boş bırakılırsa bu durum ayrıca ölçülmediği için "temel" gösterilir.
 *
 * Model ya da test değişirse bu tabloyu yeniden ölç ve güncelle.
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
  /** Ölçümdeki form girdisi düzeyi (bkz. AccuracyInputLevel). */
  input?: AccuracyInputLevel;
}

export const PREDICTION_ACCURACY_MEASURED_AT = "2026-12-06";

/** Formda girilen bilgi düzeyi (bkz. dosya başı). */
export type AccuracyInputLevel = "temel" | "sema" | "paket";

type TierRow = [level: AccuracyLevel, label: string, minComparables: number, within10Pct: number, within20Pct: number, medianErrorPct: number, testedListings: number];

const TIER_ROWS: Record<AccuracyInputLevel, readonly TierRow[]> = {
  temel: [
    ["yuksek", "Yüksek isabet", 30, 64, 87, 7, 10539],
    ["orta", "Orta isabet", 12, 52, 78, 9.5, 2101],
    ["sinirli", "Sınırlı isabet", 3, 43, 69, 12.2, 959],
    ["dusuk", "Düşük isabet", 1, 33, 54, 16.8, 250],
  ],
  sema: [
    ["yuksek", "Yüksek isabet", 30, 65, 88, 6.8, 10539],
    ["orta", "Orta isabet", 12, 52, 79, 9.3, 2101],
    ["sinirli", "Sınırlı isabet", 3, 43, 69, 12.1, 959],
    ["dusuk", "Düşük isabet", 1, 33, 54, 16.6, 250],
  ],
  paket: [
    ["yuksek", "Yüksek isabet", 30, 69, 89, 6, 10539],
    ["orta", "Orta isabet", 12, 54, 79, 9, 2101],
    ["sinirli", "Sınırlı isabet", 3, 44, 70, 11.6, 959],
    ["dusuk", "Düşük isabet", 1, 36, 56, 15.5, 250],
  ],
};

function toTiers(input: AccuracyInputLevel): readonly PredictionAccuracy[] {
  return TIER_ROWS[input].map(([level, label, minComparables, within10Pct, within20Pct, medianErrorPct, testedListings]) => ({
    level,
    label,
    minComparables,
    within10Pct,
    within20Pct,
    medianErrorPct,
    testedListings,
    measuredAt: PREDICTION_ACCURACY_MEASURED_AT,
    input,
  }));
}

const TIERS: Record<AccuracyInputLevel, readonly PredictionAccuracy[]> = {
  temel: toTiers("temel"),
  sema: toTiers("sema"),
  paket: toTiers("paket"),
};

/** Formdaki girdilerden ölçüm düzeyi: şema doldurulduysa "sema", şema ve paket birlikteyse "paket". */
export function accuracyInputLevel(input: { partsMarked: boolean; variant: boolean }): AccuracyInputLevel {
  if (input.partsMarked && input.variant) return "paket";
  return input.partsMarked ? "sema" : "temel";
}

/**
 * Emsal sayısına karşılık gelen ölçülmüş isabet. Yayında hiç emsal yoksa (tahmin marka ya da genel regresyondan gelir) ya da
 * regresyon hiç kurulamadıysa null: o durum test edilmedi, isabet uydurulmaz.
 */
export function predictionAccuracy(sampleSize: number, method?: string, input: AccuracyInputLevel = "temel"): PredictionAccuracy | null {
  if (method === "average" || !Number.isFinite(sampleSize) || sampleSize < 1) return null;
  return TIERS[input].find((t) => sampleSize >= t.minComparables) ?? null;
}
