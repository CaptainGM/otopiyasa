/**
 * Fiyat tahmininin ÖLÇÜLMÜŞ olası aralığı: emsal sayısı ve benzer ilanların fiyat tutarlılığına göre daralır ya da genişler.
 *
 * Eski aralık tahmin ± eğitim kalıntılarının standart sapmasıydı (exp(±logStd)); ölçülmemişti. Son 14 günün ilanlarında ilan
 * fiyatlarının yalnız %60-73'ü aralığın içindeydi ve genişlik emsal sayısını yansıtmıyordu (3-11 emsalde 30+ emsalden dar çıkıyordu).
 *
 * Yöntem: bölünmüş uyumlu tahmin (split conformal), ölçekli ve emsal kademesine göre ayrı. Geriye dönük testte (7 Ara 2026,
 * scratch/backtest-i.ts, canlı predictFromTiers + anchorToClosePeers, ilan ve kopyası gizli) her ilan için r = log(ilan fiyatı /
 * tahmin) ölçüldü. Hatanın büyüklüğünü en iyi önceden söyleyenler (Spearman): yakın yıllardaki eğitim ilanlarının modele göre
 * dağınıklığı (local.medAbs, +0,40), segmentin genel dağınıklığı (logStd, +0,41), aracın yaşı (+0,34) ve emsal sayısı (−0,29).
 *   ölçek = exp(β0 + β1·ln medAbs + β2·ln logStd + β3·ln emsal + β4·yaş/10)
 * Aralık = tahmin × exp(q_alt·ölçek) … tahmin × exp(q_üst·ölçek); q, r/ölçek'in emsal kademesi ve girdi türü başına nicelikleri
 * (%80 için 10. ve 90., %50 için 25. ve 75. yüzdelik; alt ve üst ayrı, böylece tahminin sistematik sapması da aralığa girer).
 *
 * Kalibrasyon: rastgele 14.000 yayındaki ilan (LOO). Doğrulama: son 14 günde eklenen 3.027 ilan, yalnız öncesindeki veriyle eğitilerek.
 * İlan sayfası ("ilan" girdisi), %80 aralık, TIME: kapsam %80,8; yarı genişlik (10./50./90. yüzdelik) 30+ emsal ±7,0/±10,2/±16,0,
 * 12-29 ±8,3/±14,4/±26,2, 3-11 ±10,0/±15,0/±31,5. %50 aralık: kapsam %51,0; 30+ emsal ±3,5/±5,0/±7,8. Fiyatları tutarlı ile dağınık
 * segmentler arasında kapsam dengeli (dağınıklık beşlilerinde %76-86); yalnız emsal sayısına bakan aralıkta %95'ten %66'ya düşüyordu.
 * Aralık ilan (istek) fiyatına göre ölçüldü; satış fiyatı değildir.
 *
 * Model ya da test değişirse scratch/backtest-i.ts + scratch/interval-final.py ile yeniden ölç ve sabitleri güncelle.
 */

export const PRICE_INTERVAL_MEASURED_AT = "2026-12-07";

/** Girdi türü: ilan sayfası (ilanın tüm bilgisi) ya da tahmin formu düzeyleri (bkz. prediction-accuracy.ts AccuracyInputLevel). */
export type IntervalKind = "ilan" | "temel" | "sema" | "paket";

/** Ölçek katsayıları: sabit, ln(yerel medyan mutlak kalıntı), ln(logStd), ln(emsal), yaş/10. */
const BETA = [-0.9482, 0.1907, 0.3732, -0.122, 0.1916] as const;

type Pair = readonly [low: number, high: number];
/** Emsal kademeleri: <3, 3-11, 12-29, 30+ (prediction-accuracy.ts ile aynı sınırlar). */
type TierQuantiles = readonly [Pair, Pair, Pair, Pair];

const Q: Record<IntervalKind, { p80: TierQuantiles; p50: TierQuantiles }> = {
  ilan: {
    p80: [[-2.1611, 2.2664], [-2.1611, 1.9692], [-1.9661, 2.0211], [-1.7791, 1.8276]],
    p50: [[-1.0635, 0.9549], [-1.0178, 0.9521], [-0.9483, 1.0421], [-0.8758, 0.8976]],
  },
  temel: {
    p80: [[-2.2908, 2.5402], [-2.2908, 2.0954], [-2.1772, 2.2426], [-2.3523, 2.374]],
    p50: [[-1.0923, 1.1528], [-1.0923, 0.9549], [-1.0418, 1.1052], [-1.1364, 1.1717]],
  },
  sema: {
    p80: [[-2.3045, 2.5554], [-2.3045, 2.023], [-2.1274, 2.201], [-2.3043, 2.2898]],
    p50: [[-1.1, 1.1533], [-1.0904, 0.9533], [-1.0494, 1.0871], [-1.1446, 1.1095]],
  },
  paket: {
    p80: [[-2.2411, 2.5789], [-2.2411, 2.0416], [-2.1187, 2.1554], [-2.0876, 2.1519]],
    p50: [[-1.1322, 0.9807], [-1.1322, 0.9162], [-1.0207, 1.0543], [-1.0086, 1.0093]],
  },
};

function tierIndex(sampleSize: number): 0 | 1 | 2 | 3 {
  return sampleSize < 3 ? 0 : sampleSize < 12 ? 1 : sampleSize < 30 ? 2 : 3;
}

/** Aralığın hesaplandığı tahmin alanları (PricePrediction'ın alt kümesi). */
export interface IntervalInput {
  sampleSize: number;
  method?: string;
  logStd?: number;
  local?: { medAbs: number } | null;
}

/** Tahmine göre çarpanlar: alt = tahmin × low, üst = tahmin × high. */
export interface RangeFactors {
  p50: { low: number; high: number };
  p80: { low: number; high: number };
  kind: IntervalKind;
}

/**
 * Aralığın ölçeği (log ölçeğinde tipik hata büyüklüğü; 0,05 ≈ %5). Emsal yoksa ya da regresyon kurulamadıysa (ortalama yedeği) null:
 * o durum ölçülmedi, aralık uydurulmaz. Adil değerle birlikte market.fs olarak saklanır; ilan sayfası tahmini yeniden kurmadan
 * aralığı bundan hesaplar. year: aracın model yılı (yaş öznitelik olarak girer). now: test için.
 */
export function intervalScale(prediction: IntervalInput, year: number, now = new Date()): number | null {
  if (prediction.method === "average" || !(prediction.sampleSize >= 1) || !(prediction.logStd && prediction.logStd > 0)) return null;
  const logStd = prediction.logStd;
  const medAbs = prediction.local && prediction.local.medAbs >= 0 ? prediction.local.medAbs : 0.6 * logStd;
  const age = Math.min(Math.max(now.getFullYear() - year, 0), 30) / 10;
  const z =
    BETA[0] +
    BETA[1] * Math.log(Math.max(medAbs, 0.01)) +
    BETA[2] * Math.log(Math.max(logStd, 0.02)) +
    BETA[3] * Math.log(prediction.sampleSize) +
    BETA[4] * age;
  return Math.round(Math.exp(z) * 10000) / 10000;
}

/** Ölçek ve emsal sayısından aralık çarpanları (kademe nicelikleri girdi türüne göre). */
export function rangeFactorsFromScale(scale: number | null | undefined, sampleSize: number, kind: IntervalKind = "ilan"): RangeFactors | null {
  if (!(scale && scale > 0) || !(sampleSize >= 1)) return null;
  const t = tierIndex(sampleSize);
  const q = Q[kind];
  return {
    p50: { low: Math.exp(q.p50[t][0] * scale), high: Math.exp(q.p50[t][1] * scale) },
    p80: { low: Math.exp(q.p80[t][0] * scale), high: Math.exp(q.p80[t][1] * scale) },
    kind,
  };
}

/** Tahminden doğrudan aralık çarpanları (bkz. intervalScale, rangeFactorsFromScale). */
export function priceRangeFactors(prediction: IntervalInput, year: number, kind: IntervalKind = "ilan", now = new Date()): RangeFactors | null {
  return rangeFactorsFromScale(intervalScale(prediction, year, now), prediction.sampleSize, kind);
}

/** 3 anlamlı basamağa aşağı (alt sınır) ya da yukarı (üst sınır) yuvarlar: 1.473.210 → 1.470.000 / 1.480.000. */
function roundSig(value: number, dir: "down" | "up"): number {
  if (!(value > 0)) return 0;
  const step = 10 ** Math.max(0, Math.floor(Math.log10(value)) - 2);
  return (dir === "down" ? Math.floor(value / step) : Math.ceil(value / step)) * step;
}

export interface PriceRange {
  /** %50 aralık: benzer ilanların yarısı bu aralıkta. */
  low50: number;
  high50: number;
  /** %80 aralık: benzer ilanların beşte dördü bu aralıkta. */
  low80: number;
  high80: number;
  kind: IntervalKind;
}

/** Gösterilen merkeze (adil değer) uygulanmış, yuvarlanmış aralık; merkez her zaman iki aralığın da içinde kalır. */
export function priceRange(center: number, factors: RangeFactors | null): PriceRange | null {
  if (!factors || !(center > 0)) return null;
  const lo = (f: number) => roundSig(Math.min(center, center * f), "down");
  const hi = (f: number) => roundSig(Math.max(center, center * f), "up");
  return {
    low50: lo(factors.p50.low),
    high50: hi(factors.p50.high),
    low80: lo(factors.p80.low),
    high80: hi(factors.p80.high),
    kind: factors.kind,
  };
}

/** Kısa Türkçe gösterim: "1,47 – 1,63 milyon TL", "685 – 745 bin TL", "950 bin – 1,08 milyon TL". */
export function formatPriceRange(low: number, high: number): string {
  const part = (v: number) =>
    v >= 1_000_000
      ? { text: (v / 1_000_000).toLocaleString("tr-TR", { maximumFractionDigits: v >= 10_000_000 ? 1 : 2 }), unit: "milyon" }
      : { text: Math.round(v / 1000).toLocaleString("tr-TR"), unit: "bin" };
  const a = part(low);
  const b = part(high);
  return a.unit === b.unit ? `${a.text} – ${b.text} ${b.unit} TL` : `${a.text} ${a.unit} – ${b.text} ${b.unit} TL`;
}
