import { describe, expect, it } from "vitest";
import { buildBuyerChecklist, formChecklistInput, type ChecklistInput } from "./buyer-checklist";

const now = new Date("2026-12-06T12:00:00Z");
const ids = (car: ChecklistInput, context: "listing" | "form" = "listing") => buildBuyerChecklist(car, { now, context }).map((i) => i.id);
const byId = (car: ChecklistInput, id: string, context: "listing" | "form" = "listing") =>
  buildBuyerChecklist(car, { now, context, max: 50 }).find((i) => i.id === id);

const base: ChecklistInput = {
  year: 2019,
  mileage: 90000,
  price: 1_000_000,
  sourceSite: "arabam",
  sellerType: "Galeriden",
  damageFlag: false,
  paintChange: "Tamamı orjinal",
  features: { fuelType: "Benzin", transmission: "Manuel" },
};

describe("buildBuyerChecklist", () => {
  it("tamamı orijinal, tramer bilgisi yok: yalnız tramer sorusu, sorgu ve boya doğrulaması", () => {
    expect(ids(base)).toEqual(["tramer-sor", "tramer-sorgu", "orijinal-dogrula"]);
  });

  it("değişen ve boyalı parça + tramer tutarı: parça adlarıyla soru, ölçüm ve tramer ayrıntısı", () => {
    const car: ChecklistInput = {
      ...base,
      paintChange: "1 değişen, 2 boyalı",
      damageParts: [
        { name: "Motor Kaputu", state: "Değişmiş" },
        { name: "Ön Tampon", state: "Boyanmış" },
        { name: "Sağ Arka Çamurluk", state: "Boyanmış" },
        { name: "Tavan", state: "Orijinal" },
      ],
      descDamage: { v: 2, tramer: 54000 },
    };
    const list = ids(car);
    expect(list).toEqual(["kaput-degisen", "degisen-neden", "degisen-eksper", "boya-neden", "boya-olcum", "tramer-detay", "tramer-sorgu"]);
    expect(byId(car, "degisen-neden")?.text).toContain("Değişen parça (Motor Kaputu)");
    expect(byId(car, "tramer-detay")?.text).toContain("54.000 TL");
    expect(byId(car, "boya-olcum")?.why).toBe("İlanda: 1 değişen, 2 boyalı");
  });

  it("ağır hasar kaydı en üstte; tramer soruları sorulmaz", () => {
    const list = ids({ ...base, damageFlag: true, paintChange: "Belirtilmemiş" });
    expect(list.slice(0, 2)).toEqual(["agir-hasar-neden", "agir-hasar-eksper"]);
    expect(list).not.toContain("tramer-sor");
    expect(list).not.toContain("tramer-sorgu");
  });

  it("kurumsal kaynakta hasar bayrağı tramer kaydıdır, ağır hasar değil", () => {
    const car: ChecklistInput = { ...base, sourceSite: "otokoc", sellerType: "Kurumsal", damageFlag: true, paintChange: "1 boyalı" };
    const list = ids(car);
    expect(list).not.toContain("agir-hasar-neden");
    expect(byId(car, "tramer-detay")?.why).toBe("İlanda hasar kaydı (tramer) olduğu belirtiliyor.");
    expect(list).toContain("kurumsal-ekspertiz");
    expect(list).not.toContain("tramer-sor");
    expect(list).not.toContain("tramer-sorgu");
  });

  it("tamamı orijinal görünüp tramer tutarı olan ilanda çelişki sorulur", () => {
    const car: ChecklistInput = { ...base, descDamage: { v: 2, tramer: 30000 } };
    const list = ids(car);
    expect(list[0]).toBe("orijinal-tramer");
    expect(list).not.toContain("tramer-detay");
  });

  it("fiyat adil değerin %20+ altındaysa uyarı; emsal azsa uyarı yok", () => {
    expect(ids({ ...base, price: 750_000, fair: 1_000_000, fairN: 10 })[0]).toBe("fiyat-dusuk");
    expect(byId({ ...base, price: 750_000, fair: 1_000_000, fairN: 10 }, "fiyat-dusuk")?.text).toContain("%25");
    expect(ids({ ...base, price: 750_000, fair: 1_000_000, fairN: 2 })).not.toContain("fiyat-dusuk");
    expect(ids({ ...base, price: 850_000, fair: 1_000_000, fairN: 10 })).not.toContain("fiyat-dusuk");
  });

  it("yakıta göre LPG ve batarya soruları", () => {
    expect(ids({ ...base, features: { fuelType: "LPG & Benzin", transmission: "Manuel" } })).toContain("lpg");
    expect(ids({ ...base, features: { fuelType: "Elektrik", transmission: "Otomatik" } })).toContain("ev-batarya");
    expect(ids({ ...base, features: { fuelType: "Hibrit", transmission: "Otomatik" } })).toContain("hibrit-batarya");
    expect(ids(base)).not.toContain("lpg");
  });

  it("kilometre kuralları: düşük, yoğun, yüksek ve otomatik şanzıman bakımı", () => {
    expect(ids({ ...base, year: 2018, mileage: 20000 })).toContain("km-dusuk");
    expect(ids({ ...base, year: 2024, mileage: 100000 })).toContain("km-yogun");
    const high = ids({ ...base, year: 2012, mileage: 260000 });
    expect(high).toContain("km-yuksek");
    expect(high).toContain("km-yuksek-eksper");
    expect(ids({ ...base, mileage: 150000, features: { fuelType: "Dizel", transmission: "Otomatik" } })).toContain("sanziman-bakim");
    expect(ids({ ...base, mileage: 150000 })).not.toContain("sanziman-bakim");
    // km girilmemiş (0) ilanda km kuralı çalışmaz
    expect(ids({ ...base, year: 2015, mileage: 0 })).not.toContain("km-dusuk");
  });

  it("boya/değişen bilgisi yoksa parça parça sorulur", () => {
    const list = ids({ ...base, paintChange: "Belirtilmemiş" });
    expect(list).toContain("boya-bilgi-yok");
    expect(byId({ ...base, paintChange: "Belirtilmemiş" }, "boya-olcum")?.text).toBe("Tüm parçalarda boya kalınlığını ölçtür.");
  });

  it("açıklamadan okunan özet: neden satırı açıklamayı gösterir, kaynak şeması kullanılmaz", () => {
    const car: ChecklistInput = {
      ...base,
      paintChange: "Belirtilmemiş",
      descDamage: { v: 2, summary: "2 boyalı" },
      damageParts: [{ name: "Motor Kaputu", state: "Değişmiş" }],
    };
    expect(byId(car, "boya-neden")?.why).toBe("Açıklamada: 2 boyalı");
    expect(ids(car)).not.toContain("kaput-degisen");
  });

  it("tavan işlemi ve bozuk kayıtlı parça adı ('Ad: Durum') okunur", () => {
    const car: ChecklistInput = {
      ...base,
      paintChange: "1 değişen, 1 boyalı",
      damageParts: [{ name: "Tavan", state: "Boyanmış" }, { name: "Motor Kaputu: Değişmiş", state: "" }],
    };
    const list = ids(car);
    expect(list).toContain("tavan");
    expect(list).toContain("kaput-degisen");
    expect(byId(car, "tavan")?.text).toMatch(/^Tavan boyalı/);
  });

  it("komple boyalı araçta renk ve ruhsat sorusu", () => {
    expect(ids({ ...base, paintChange: "Tamamı boyalı" })).toContain("komple-boya");
  });

  it("üye ilanında hasar bayrağı 'tramer ya da ağır hasar' beyanıdır", () => {
    const item = byId({ ...base, sourceSite: "user", sellerType: "", damageFlag: true, paintChange: "" }, "agir-hasar-neden");
    expect(item?.text).toMatch(/ağır hasar mı, yalnızca tramer mi/);
  });

  it("en çok 7 madde, öncelik sırasıyla", () => {
    const car: ChecklistInput = {
      ...base,
      year: 2014,
      mileage: 280000,
      price: 500_000,
      fair: 800_000,
      fairN: 20,
      paintChange: "2 değişen, 3 boyalı",
      descDamage: { v: 2, tramer: 120000 },
      features: { fuelType: "LPG & Benzin", transmission: "Otomatik" },
    };
    const list = buildBuyerChecklist(car, { now });
    expect(list).toHaveLength(7);
    expect(list[0].id).toBe("fiyat-dusuk");
  });

  describe("parça şeması boş eski kayıt", () => {
    const base: ChecklistInput = {
      year: 2018,
      mileage: 120000,
      price: 900000,
      sourceSite: "arabam",
      paintChange: "1 değişen, 1 boyalı",
      damageParts: [],
      description: "Aracımız temizdir. Kaput değişen, sol ön kapı boyalı. Tramer yoktur.",
    };

    it("parça adları açıklamadan okunur ve gerekçede açıklama yazar", () => {
      const list = buildBuyerChecklist(base, { now });
      const texts = list.map((i) => i.text).join(" ");
      expect(texts).toContain("Değişen parça (Motor Kaputu)");
      expect(texts).toContain("Boyalı parça (Sol Ön Kapı)");
      expect(list.find((i) => i.id === "kaput-degisen")?.why).toBe("Açıklamada motor kaputu: değişmiş.");
    });

    it("açıklamadaki parça sayısı ilandaki adetten fazlaysa adlar yazılmaz", () => {
      const list = buildBuyerChecklist({ ...base, description: "Kaput, sol ön kapı ve sağ ön kapı değişen." }, { now });
      const changed = list.find((i) => i.id === "degisen-neden");
      expect(changed?.text.startsWith("Değişen parça neden")).toBe(true);
    });

    it("kaynağın şeması işaretliyse açıklamaya bakılmaz", () => {
      const list = buildBuyerChecklist(
        { ...base, damageParts: [{ name: "Sağ Arka Çamurluk", state: "Değişmiş" }, { name: "Tavan", state: "Orijinal" }] },
        { now }
      );
      expect(list.map((i) => i.text).join(" ")).toContain("Değişen parça (Sağ Arka Çamurluk)");
    });
  });

  describe("tahmin formu", () => {
    const form = (condition: "clean" | "painted" | "damaged", mileage = 90000, year = 2019) =>
      buildBuyerChecklist(formChecklistInput({ year, mileage, condition }), { now, context: "form" });

    it("hatasız beyan: doğrulama ve tramer sorgusu; ilan sorusu ve kurumsal madde yok", () => {
      const list = form("clean");
      expect(list.map((i) => i.id)).toEqual(["tramer-sorgu", "orijinal-dogrula"]);
      expect(list[0].text).toContain("hatasız denen araçta");
    });

    it("boyalı beyan (adetsiz): hangi parçalar sorusu ve ölçüm", () => {
      const list = form("painted").map((i) => i.id);
      expect(list).toEqual(["boya-neden", "boya-olcum"]);
    });

    it("ağır hasar beyanı: beyan cümlesiyle", () => {
      const list = form("damaged");
      expect(list[0].id).toBe("agir-hasar-neden");
      expect(list[0].why).toBe("Ağır hasar kaydı beyan edildi.");
    });

    it("parça şeması doluysa sorular işaretlenen parçaların adıyla sorulur", () => {
      const list = buildBuyerChecklist(
        formChecklistInput({
          year: 2019,
          mileage: 90000,
          condition: "painted",
          damageParts: [
            { name: "Ön Kaput", state: "Değişmiş" },
            { name: "Sol Ön Kapı", state: "Boyanmış" },
          ],
          paintSummary: "1 değişen, 1 boyalı",
        }),
        { now, context: "form" }
      );
      expect(list.map((i) => i.text).join(" ")).toContain("Ön Kaput");
    });
  });
});
