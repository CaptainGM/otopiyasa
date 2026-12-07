import { describe, expect, it } from "vitest";
import { formatPriceRange, intervalScale, priceRange, priceRangeFactors, rangeFactorsFromScale } from "./price-interval";

const NOW = new Date("2026-12-07T12:00:00Z");
const base = { sampleSize: 80, method: "segment", logStd: 0.09, local: { medAbs: 0.05 } };

describe("olası fiyat aralığı", () => {
  it("emsal ya da regresyon yoksa aralık uydurulmaz", () => {
    expect(intervalScale({ ...base, method: "average" }, 2020, NOW)).toBeNull();
    expect(intervalScale({ ...base, sampleSize: 0 }, 2020, NOW)).toBeNull();
    expect(intervalScale({ ...base, logStd: undefined }, 2020, NOW)).toBeNull();
    expect(rangeFactorsFromScale(null, 40)).toBeNull();
    expect(rangeFactorsFromScale(0.05, 0)).toBeNull();
  });

  it("emsal arttıkça ve benzer ilanların fiyatı tutarlılaştıkça aralık daralır", () => {
    const width = (p: typeof base, year = 2020) => {
      const f = priceRangeFactors(p, year, "ilan", NOW)!;
      return { w80: f.p80.high - f.p80.low, w50: f.p50.high - f.p50.low };
    };
    const many = width({ ...base, sampleSize: 200 });
    const few = width({ ...base, sampleSize: 5 });
    expect(many.w80).toBeLessThan(few.w80);
    expect(many.w50).toBeLessThan(few.w50);
    const tight = width({ ...base, logStd: 0.06, local: { medAbs: 0.03 } });
    const loose = width({ ...base, logStd: 0.2, local: { medAbs: 0.12 } });
    expect(tight.w80).toBeLessThan(loose.w80);
    // Yaşlı araç: aynı emsal ve dağınıklıkta daha geniş.
    expect(width(base, 2024).w80).toBeLessThan(width(base, 2008).w80);
    // %50 bandı %80 bandının içinde.
    expect(many.w50).toBeLessThan(many.w80);
  });

  it("çok emsalli ve tutarlı araçta dar, az emsalli dağınık araçta geniş", () => {
    const dense = priceRangeFactors({ sampleSize: 150, method: "segment", logStd: 0.07, local: { medAbs: 0.035 } }, 2022, "ilan", NOW)!;
    const sparse = priceRangeFactors({ sampleSize: 6, method: "segment", logStd: 0.16, local: { medAbs: 0.1 } }, 2015, "ilan", NOW)!;
    // Ölçülen dağılımın uçları: yoğun ve tutarlıda %50 bandı ±%4 civarı, seyrek ve dağınıkta ±%10'dan geniş.
    expect((dense.p50.high - dense.p50.low) / 2).toBeLessThan(0.05);
    expect((sparse.p50.high - sparse.p50.low) / 2).toBeGreaterThan(0.1);
  });

  it("form girdisinde (paket ve şema yok) aralık ilan sayfasındakinden geniş", () => {
    const ilan = priceRangeFactors(base, 2020, "ilan", NOW)!;
    const temel = priceRangeFactors(base, 2020, "temel", NOW)!;
    expect(temel.p80.high - temel.p80.low).toBeGreaterThan(ilan.p80.high - ilan.p80.low);
  });

  it("yerel dağınıklık yoksa genel dağınıklıktan türetilir", () => {
    expect(intervalScale({ ...base, local: null }, 2020, NOW)).toBeGreaterThan(0);
  });

  it("yuvarlanmış aralık merkezi içerir, 3 anlamlı basamak, %50 bandı %80 bandının içinde", () => {
    const f = priceRangeFactors(base, 2020, "ilan", NOW)!;
    const r = priceRange(1_553_000, f)!;
    expect(r.low80).toBeLessThanOrEqual(r.low50);
    expect(r.low50).toBeLessThanOrEqual(1_553_000);
    expect(r.high50).toBeGreaterThanOrEqual(1_553_000);
    expect(r.high80).toBeGreaterThanOrEqual(r.high50);
    for (const v of [r.low50, r.high50, r.low80, r.high80]) expect(v % 10_000).toBe(0);
    expect(priceRange(0, f)).toBeNull();
    expect(priceRange(1_000_000, null)).toBeNull();
  });

  it("Türkçe kısa gösterim", () => {
    expect(formatPriceRange(1_470_000, 1_630_000)).toBe("1,47 – 1,63 milyon TL");
    expect(formatPriceRange(685_000, 745_000)).toBe("685 – 745 bin TL");
    expect(formatPriceRange(950_000, 1_080_000)).toBe("950 bin – 1,08 milyon TL");
    expect(formatPriceRange(12_300_000, 14_100_000)).toBe("12,3 – 14,1 milyon TL");
  });
});
