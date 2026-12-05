import { describe, expect, it } from "vitest";
import {
  collapseDuplicateHits,
  MAX_PUSH_PER_DAY,
  prefilterCandidate,
  pushBudget,
  radarFiltersFromSearchParams,
  radarFiltersOf,
  radarLabel,
  radarNotification,
  radarSearchHref,
  recentPriceDrop,
  sanitizeRadarFilters,
  toCarFilters,
  type RadarHitInfo,
} from "./radar-filters";
import { isManualArchive, publicRemovedReason } from "./archive-reason";

const ok = (input: unknown) => {
  const res = sanitizeRadarFilters(input);
  if (!res.ok) throw new Error(res.error);
  return res.filters;
};

describe("radar ölçütü temizleme", () => {
  it("hiç daraltan ölçüt yoksa reddeder (her yeni ilanda ötmesin)", () => {
    expect(sanitizeRadarFilters({}).ok).toBe(false);
    expect(sanitizeRadarFilters({ noDamage: true, seller: "bireysel" }).ok).toBe(false);
  });

  it("sayıları metinden okur, ters girilen aralığı düzeltir", () => {
    expect(ok({ priceMin: "2.000.000", priceMax: "1.500.000", yearMin: 2022, yearMax: "2018" })).toEqual({
      priceMin: 1_500_000,
      priceMax: 2_000_000,
      yearMin: 2018,
      yearMax: 2022,
    });
  });

  it("eski kayıtlı arama alanlarını kabul eder", () => {
    expect(ok({ brand: "BMW", maxPrice: 900000, deals: "true" })).toEqual({ brand: "BMW", priceMax: 900000, market: "deal" });
    expect(ok({ brand: "BMW", belowMarket: true }).market).toBe("below");
    expect(ok({ brand: "BMW", firsat: "1" }).market).toBe("deal");
  });

  it("markasız modeli ve geçersiz değerleri atar", () => {
    expect(ok({ model: "Golf", city: "İzmir", seller: "hepsi", vehicleClass: "uzay-gemisi" })).toEqual({ city: "İzmir" });
  });

  it("nesne gönderilse bile sorgu işleci sızmaz", () => {
    const filters = ok({ brand: { $ne: null }, city: "Ankara", priceMax: { $gt: 0 } }) as Record<string, unknown>;
    expect(filters).toEqual({ city: "Ankara" });
  });
});

describe("radar kaydı ve gösterimi", () => {
  it("eski kayıttan ölçüt üretir (maxPrice → priceMax)", () => {
    expect(radarFiltersOf({ brand: "Fiat", model: "Egea", maxPrice: 800000, yearMin: null })).toEqual({
      brand: "Fiat",
      model: "Egea",
      priceMax: 800000,
    });
  });

  it("okunur ad üretir", () => {
    const label = radarLabel({ brand: "BMW", model: "3 Serisi", yearMin: 2018, priceMax: 1_500_000, city: "İstanbul", market: "below" });
    expect(label).toBe("BMW 3 Serisi · 2018 ve üstü · en fazla 1,5 milyon ₺ · İstanbul · Piyasa değerinin altında");
  });

  it("arama bağlantısı en yeni ilanlarla açılır; fırsat ve piyasa altı karşılığını taşır", () => {
    expect(radarSearchHref({ brand: "BMW", priceMax: 1_000_000 })).toBe("/?brand=BMW&priceMax=1000000&sort=newest");
    expect(radarSearchHref({ brand: "BMW", market: "deal" })).toContain("firsat=1");
    expect(radarSearchHref({ brand: "BMW", market: "below" })).toContain("sort=deal");
  });

  it("ana sayfa adresinden ölçüt alır, sayfalama/sıralama alanlarını almaz", () => {
    const params = new URLSearchParams("brand=Audi&page=3&sort=price_asc&firsat=1&priceMax=2000000");
    expect(radarFiltersFromSearchParams(params)).toEqual({ brand: "Audi", firsat: "1", priceMax: "2000000" });
  });

  it("fırsat koşulu arama sorgusuna deals olarak geçer", () => {
    expect(toCarFilters({ brand: "BMW", market: "deal" })).toMatchObject({ brand: "BMW", deals: true });
    expect(toCarFilters({ brand: "BMW", market: "below" }).deals).toBeUndefined();
  });
});

describe("tarama yardımcıları", () => {
  it("ön eleme marka eş adlarını, yıl/fiyat/km sınırlarını uygular", () => {
    const car = { _id: "x", brand: "Mercedes-Benz", year: 2019, price: 1_200_000, mileage: 90000 };
    expect(prefilterCandidate({ brand: "Mercedes-Benz", yearMin: 2018, priceMax: 1_500_000 }, car)).toBe(true);
    expect(prefilterCandidate({ brand: "BMW" }, car)).toBe(false);
    expect(prefilterCandidate({ priceMax: 1_000_000 }, car)).toBe(false);
    expect(prefilterCandidate({ mileageMax: 80000 }, car)).toBe(false);
    expect(prefilterCandidate({ yearMax: 2018 }, car)).toBe(false);
  });

  it("yalnızca verilen andan sonraki fiyat düşüşünü sayar", () => {
    const since = Date.parse("2026-12-05T10:00:00Z");
    expect(recentPriceDrop([{ price: 1000 }, { price: 900, recordedAt: "2026-12-05T10:05:00Z" }], since)).toEqual({
      oldPrice: 1000,
      at: Date.parse("2026-12-05T10:05:00Z"),
    });
    expect(recentPriceDrop([{ price: 1000 }, { price: 900, recordedAt: "2026-12-05T09:00:00Z" }], since)).toBeNull();
    expect(recentPriceDrop([{ price: 900 }, { price: 1000, recordedAt: "2026-12-05T10:05:00Z" }], since)).toBeNull();
    expect(recentPriceDrop([{ price: 900, recordedAt: "2026-12-05T10:05:00Z" }], since)).toBeNull();
  });

  it("aynı aracın farklı sitelerdeki ilanları tek eşleşme sayılır", () => {
    const hit = (carId: string, price: number): RadarHitInfo => ({ carId, title: "Egea", brand: "Fiat", year: 2021, mileage: 50000, price, kind: "new" });
    expect(collapseDuplicateHits([hit("a", 800000), hit("b", 800000), hit("c", 790000)]).map((h) => h.carId)).toEqual(["a", "c"]);
  });

  it("tek eşleşme ilana, çok eşleşme radar listesine gider", () => {
    const one: RadarHitInfo = { carId: "c1", title: "Fiat Egea", price: 800000, kind: "new", city: "Bursa" };
    expect(radarNotification({ id: "r1", label: "Fiat" }, [one])).toMatchObject({ title: "Radar: yeni ilan", link: "/cars/c1" });
    expect(radarNotification({ id: "r1", label: "Fiat" }, [{ ...one, kind: "price", oldPrice: 850000 }]).title).toContain("fiyatı düştü");
    const many = radarNotification({ id: "r1", label: "Fiat" }, [one, { ...one, carId: "c2" }, { ...one, carId: "c3" }]);
    expect(many.link).toBe("/radar?r=r1");
    expect(many.body).toContain("ve 1 ilan daha");
  });

  it("günlük push sınırı İstanbul gününe göre sıfırlanır", () => {
    const now = new Date("2026-12-05T12:00:00Z");
    expect(pushBudget({ pushDay: "2026-12-05", pushCount: MAX_PUSH_PER_DAY }, now).allowed).toBe(false);
    expect(pushBudget({ pushDay: "2026-12-04", pushCount: MAX_PUSH_PER_DAY }, now)).toEqual({ allowed: true, day: "2026-12-05", count: 0 });
    // UTC 21:30 → İstanbul'da ertesi gün
    expect(pushBudget({}, new Date("2026-12-05T21:30:00Z")).day).toBe("2026-12-06");
  });
});

describe("arşiv sebebi", () => {
  it("elle arşivde yöneticiyi (e-postasını) göstermez", () => {
    expect(isManualArchive("manuel: admin@ornek.com")).toBe(true);
    expect(publicRemovedReason("manuel: admin@ornek.com")).toBe("yönetici tarafından arşive alındı");
    expect(publicRemovedReason("manuel: yönetici")).toBe("yönetici tarafından arşive alındı");
  });

  it("kaynak sebebini korur, içindeki e-postayı siler", () => {
    expect(isManualArchive("kaynak: 404")).toBe(false);
    expect(publicRemovedReason("kaynak: 404")).toBe("kaynak: 404");
    expect(publicRemovedReason("not a@b.co eklendi")).toBe("not eklendi");
    expect(publicRemovedReason(undefined)).toBe("");
  });
});
