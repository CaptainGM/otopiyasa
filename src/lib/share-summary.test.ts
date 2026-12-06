import { describe, expect, it } from "vitest";
import { buildShareSummary, shareTextWithUrl } from "./share-summary";

describe("buildShareSummary", () => {
  it("fiyat, piyasa konumu, temel bilgiler, şehir ve hasar özeti", () => {
    const text = buildShareSummary({
      title: "2019 Renault Clio 1.0 TCe Joy",
      year: 2019,
      price: 920_000,
      mileage: 95000,
      city: "İstanbul",
      sourceSite: "arabam",
      paintChange: "1 değişen, 2 boyalı",
      descDamage: { v: 2, tramer: 49564 },
      features: { fuelType: "Benzin", transmission: "Manuel" },
      fair: 1_000_000,
      fairN: 32,
    });
    expect(text.split("\n")).toEqual([
      "🚗 2019 Renault Clio 1.0 TCe Joy",
      "💰 920.000 TL · %8 ucuz (adil değer ~1.000.000 TL, 32 emsal)",
      "🛣️ 2019 model · 95.000 km · Benzin · Manuel",
      "📍 İstanbul",
      "🛠️ 1 değişen, 2 boyalı · tramer 49.564 TL",
    ]);
  });

  it("bilinmeyen alanlar yazılmaz; adil değer yoksa yalnız fiyat", () => {
    const text = buildShareSummary({
      title: "Fiat Egea",
      price: 700_000,
      mileage: 0,
      city: "",
      paintChange: "Belirtilmemiş",
      features: { fuelType: "Bilinmiyor", transmission: "Doğrulanıyor" },
    });
    expect(text).toBe("🚗 Fiat Egea\n💰 700.000 TL");
  });

  it("ağır hasar ve kurumsal tramer kaydı ayrı yazılır", () => {
    expect(buildShareSummary({ title: "A", price: 1, sourceSite: "arabam", damageFlag: true })).toContain("🛠️ Ağır hasar kaydı var");
    const corp = buildShareSummary({ title: "B", price: 1, sourceSite: "otokoc", damageFlag: true, paintChange: "Boya/değişen yok" });
    expect(corp).toContain("🛠️ Boya/değişen yok · tramer kaydı var");
    expect(corp).not.toContain("Ağır");
  });

  it("açıklamadaki 'tramer yok' bilgisi kaynağıyla yazılır", () => {
    expect(buildShareSummary({ title: "C", price: 1, paintChange: "Tamamı orjinal", descDamage: { v: 2, tramer: 0 } })).toContain(
      "🛠️ Boya/değişen yok · tramer yok (ilan açıklaması)"
    );
  });

  it("bağlantı en sona eklenir", () => {
    expect(shareTextWithUrl("🚗 X", "https://otopiyasa.app/cars/1")).toBe("🚗 X\n🔗 https://otopiyasa.app/cars/1");
  });
});
