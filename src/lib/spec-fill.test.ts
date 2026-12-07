import { describe, expect, it } from "vitest";
import {
  FillReference,
  canonicalEngineSize,
  decideDrivetrain,
  decideFuelTank,
  decideHorsepower,
  horsepowerRangeOf,
  mergeSourceSpecs,
  parseRangeText,
  parseVersionName,
  planFills,
  type Counts,
  type FillDoc,
} from "./spec-fill";

const counts = (entries: Record<string, number>): Counts => new Map(Object.entries(entries));

describe("parseVersionName", () => {
  it("motor hacminden sonraki sayıyı beygir adayı alır", () => {
    expect(parseVersionName("Fiat Egea Sedan Easy 1.3 M.jet 95 E6d")).toMatchObject({ engineSize: 1.3, hpInName: 95 });
    expect(parseVersionName("Honda Civic 1.6 (125) Elegance")).toMatchObject({ engineSize: 1.6, hpInName: 125 });
  });
  it("model kodu, km ve emisyon sınıfı hacim/beygir sayılmaz", () => {
    expect(parseVersionName("BMW 3.20i Premium").engineSize).toBeUndefined();
    expect(parseVersionName("Renault Clio 1.2 Joy 160 bin km").hpInName).toBeUndefined();
  });
  it("dört çeker ve 4x2 işaretleri", () => {
    expect(parseVersionName("VW Tiguan 2.0 TDI 4Motion").awd).toBe(true);
    expect(parseVersionName("Ford Ranger 2.2 TDCi 4x2 XL").twoWheelDrive).toBe(true);
  });
});

describe("aralıklar", () => {
  it("kaynağın aralık metni", () => {
    expect(parseRangeText("101 - 125 HP")).toEqual([101, 125]);
    expect(parseRangeText("50 HP'ye kadar")).toEqual([0, 50]);
    expect(parseRangeText("1.401 - 1.600 cm3")).toEqual([1401, 1600]);
    expect(parseRangeText("1200 cm3' e kadar")).toEqual([0, 1200]);
    expect(parseRangeText("110 HP")).toBeNull();
  });
  it("eski Arabam kaydındaki alt sınır aralık sayılır, diğer kaynaklarda sayılmaz", () => {
    expect(horsepowerRangeOf({ sourceSite: "arabam", horsepower: 101 })).toEqual([101, 125]);
    expect(horsepowerRangeOf({ sourceSite: "arabam", horsepower: 110 })).toBeNull();
    expect(horsepowerRangeOf({ sourceSite: "otokoc", horsepower: 101 })).toBeNull();
    expect(horsepowerRangeOf({ sourceSite: "arabam", horsepower: 50, horsepowerRange: [0, 50] })).toEqual([0, 50]);
  });
  it("motor hacmi: sürüm adı ±0,5 içinde kayıttan önce gelir", () => {
    expect(canonicalEngineSize(1.4, "Golf 1.6 TDI Comfortline")).toEqual({ value: 1.6, fromTitle: true });
    expect(canonicalEngineSize(1.2, "Egea 1.3 Multijet")).toEqual({ value: 1.3, fromTitle: true });
    expect(canonicalEngineSize(2.0, "Corolla 1.4 D-4D")).toEqual({ value: 2.0, fromTitle: false });
    expect(canonicalEngineSize(undefined, "Clio 1.5 dCi")).toEqual({ value: 1.5, fromTitle: true });
    expect(canonicalEngineSize(1.6, "Golf 1.6 TDI")).toEqual({ value: 1.6, fromTitle: false });
  });
  it("motor hacmi: başlıkta yoksa model adındaki sürüme bakılır; başlıktaki her zaman önce gelir", () => {
    expect(canonicalEngineSize(1.2, "2021 FABIA PREMIUM 32.000 KM KAMERALI", "Fabia 1.0 TSI Premium")).toEqual({ value: 1.0, fromTitle: true });
    expect(canonicalEngineSize(2.5, "HATASIZ BOYASIZ 18 BIN KM", "Cayenne 3.0")).toEqual({ value: 3.0, fromTitle: true });
    expect(canonicalEngineSize(1.2, "Egea 1.3 Multijet", "Egea 1.4 Fire")).toEqual({ value: 1.3, fromTitle: true });
    // Model adında da hacim yoksa ya da çelişki büyükse kayıt korunur; "1.000 km" hacim sayılmaz.
    expect(canonicalEngineSize(1.6, "1.000 KM'DE TERTEMIZ", "Golf")).toEqual({ value: 1.6, fromTitle: false });
    expect(canonicalEngineSize(2.0, "TEMIZ", "Corolla 1.4 D-4D")).toEqual({ value: 2.0, fromTitle: false });
  });
});

describe("decideHorsepower", () => {
  const name = (title: string) => parseVersionName(title);
  it("sürüm adındaki sayı eşdeğerlerin en az %20'sinde varsa yazılır", () => {
    expect(decideHorsepower(name("Egea 1.3 M.jet 95"), counts({ 95: 3, 75: 7 }))).toEqual({ value: 95, method: "surum-adi+esdeger" });
  });
  it("sürüm adındaki sayı eşdeğerlerde yok ya da az: yazılmaz (çoğunluğa da düşmez)", () => {
    expect(decideHorsepower(name("Corsa 1.2 Enjoy 111"), counts({ 75: 30 }))).toBeNull();
    expect(decideHorsepower(name("Arona 1.0 TSI 116"), counts({ 110: 15, 116: 3 }))).toBeNull();
  });
  it("sürüm adında sayı yoksa %95 ve en az 10 ilan", () => {
    expect(decideHorsepower(name("Clio 1.0 TCe Joy"), counts({ 90: 19, 100: 1 }))).toEqual({ value: 90, method: "esdeger" });
    expect(decideHorsepower(name("Clio 1.0 TCe Joy"), counts({ 90: 9 }))).toBeNull();
    expect(decideHorsepower(name("Clio 1.0 TCe Joy"), counts({ 90: 17, 100: 3 }))).toBeNull();
  });
  it("aralık verilince yalnız aralık içindeki değerler aday", () => {
    expect(decideHorsepower(name("Golf 1.6 TDI"), counts({ 105: 12, 115: 2, 90: 20 }), [101, 125])).toBeNull();
    expect(decideHorsepower(name("Golf 1.6 TDI"), counts({ 110: 12, 90: 20 }), [101, 125])).toEqual({ value: 110, method: "esdeger" });
    expect(decideHorsepower(name("Egea 1.3 M.jet 95"), counts({ 95: 12 }), [101, 125])).toBeNull();
  });
});

describe("decideDrivetrain / decideFuelTank", () => {
  it("sürüm adı dört çeker diyor, eşdeğerlerde dört çeker yoksa yazılmaz", () => {
    expect(decideDrivetrain(parseVersionName("Qashqai 1.3 CVT 4X4"), counts({ "Önden Çekiş": 40 }))).toBeNull();
    expect(decideDrivetrain(parseVersionName("Tiguan 2.0 TDI 4Motion"), counts({ "Önden Çekiş": 30, "4WD (Sürekli)": 8 }))).toEqual({
      value: "4WD (Sürekli)",
      method: "surum-adi+esdeger",
    });
  });
  it("çoğunluk: sınıf payı %95, en az 10 ilan; 4x2 sürüm adı dört çekeri engeller", () => {
    expect(decideDrivetrain(parseVersionName("Egea 1.3"), counts({ "Önden Çekiş": 12, "4x2 (Önden çekişli)": 3 }))).toEqual({ value: "Önden Çekiş", method: "esdeger" });
    expect(decideDrivetrain(parseVersionName("Ranger 2.2 4x2"), counts({ "4WD (Sürekli)": 20 }))).toBeNull();
  });
  it("depo: %90 ve en az 5 ilan", () => {
    expect(decideFuelTank(counts({ 50: 9, 45: 1 }))).toEqual({ value: "50 lt", method: "esdeger" });
    expect(decideFuelTank(counts({ 50: 4 }))).toBeNull();
  });
});

describe("FillReference + planFills", () => {
  const car = (over: Partial<FillDoc> & { features?: FillDoc["features"] }): FillDoc => ({
    sourceSite: "arabam",
    brand: "Volkswagen",
    model: "Golf",
    year: 2018,
    title: "Volkswagen Golf 1.6 TDI Comfortline",
    vehicleClass: "otomobil",
    ...over,
    features: { fuelType: "Dizel", engineSize: 1.6, ...(over.features || {}) },
  });
  const refOf = (docs: FillDoc[]) => {
    const ref = new FillReference();
    docs.forEach((d) => ref.add(d));
    return ref;
  };
  const sources = Array.from({ length: 12 }, (_, i) =>
    car({ sourceSite: i % 2 ? "otokoc" : "dod", year: 2017 + (i % 3), features: { horsepower: 115, drivetrain: "Önden Çekiş", fuelTank: "50 lt" } })
  );

  it("referansa doldurulmuş değer ve Arabam alt sınırı girmez", () => {
    const ref = refOf([
      ...sources,
      car({ features: { horsepower: 101 } }),
      car({ sourceSite: "otoplus", features: { horsepower: 150, filledFrom: { horsepower: "esdeger" } } }),
    ]);
    expect(ref.window("hp", "volkswagen|golf|1.6|dizel", 2018)).toEqual(counts({ 115: 12 }));
  });

  it("Arabam alt sınırı aralık içinden tam değere çevrilir, aralık saklanır, adil değer yenilenir", () => {
    const plan = planFills(car({ features: { horsepower: 101 } }), refOf(sources));
    expect(plan?.set).toMatchObject({
      "features.horsepower": 115,
      "features.horsepowerRange": [101, 125],
      "features.filledFrom.horsepower": "esdeger",
      "features.drivetrain": "Önden Çekiş",
      "features.fuelTank": "50 lt",
    });
    expect(plan?.modelInputChanged).toBe(true);
  });

  it("motor hacmi sürüm adından düzeltilir, kaynağın değeri saklanır", () => {
    const plan = planFills(car({ features: { engineSize: 1.4, horsepower: 115, drivetrain: "Önden Çekiş", fuelTank: "50 lt" } }), refOf(sources));
    expect(plan?.set).toEqual({ "features.engineSize": 1.6, "features.filledFrom.engineSize": "surum-adi", "features.engineSizeRaw": 1.4 });
  });

  it("başlıkta hacim yoksa model adındaki sürümden düzeltilir", () => {
    const doc = car({ model: "Golf 1.6 TDI Comfortline", title: "HATASIZ BOYASIZ GOLF", features: { engineSize: 1.4, horsepower: 115, drivetrain: "Önden Çekiş", fuelTank: "50 lt" } });
    expect(planFills(doc, refOf(sources))?.set).toEqual({ "features.engineSize": 1.6, "features.filledFrom.engineSize": "surum-adi", "features.engineSizeRaw": 1.4 });
  });

  it("kaynağın kendi tam değerine ve doldurma sınıfı dışına dokunulmaz", () => {
    expect(planFills(car({ features: { horsepower: 110, drivetrain: "Önden Çekiş", fuelTank: "55 lt" } }), refOf(sources))).toBeNull();
    expect(planFills(car({ vehicleClass: "motosiklet", features: {} }), refOf(sources))).toBeNull();
  });

  it("elektrikliye depo yazılmaz", () => {
    const ev = (over: Partial<FillDoc>) => car({ ...over, model: "ID.3", title: "Volkswagen ID.3 Pro", features: { fuelType: "Elektrik", engineSize: undefined, horsepower: 204 } });
    const ref = refOf(Array.from({ length: 6 }, () => ev({ sourceSite: "dod" })));
    expect(planFills(ev({}), ref)?.fields ?? []).not.toContain("fuelTank");
  });
});

describe("mergeSourceSpecs", () => {
  const filled = { horsepower: 115, horsepowerRange: [101, 125], engineSize: 1.6, filledFrom: { horsepower: "esdeger" } };
  it("kaynak yine aralık veriyorsa aralıktan doldurulmuş tam değer korunur", () => {
    const res = mergeSourceSpecs(filled, { horsepower: 101, horsepowerRange: [101, 125], engineSize: 1.6 }, { title: "Golf 1.6 TDI", sourceSite: "arabam" });
    expect(res).toEqual({ set: {}, unset: [] });
  });
  it("aralıksız gelen Arabam alt sınırı (101) da aralık sayılır: doldurulmuş 115 korunur, adil değer silinmez", () => {
    expect(mergeSourceSpecs(filled, { horsepower: 101 }, { title: "Golf 1.6 TDI", sourceSite: "arabam" })).toEqual({ set: {}, unset: [] });
    // Aralık dışına düşen doldurma (kaynak başka aralık bildiriyor) kaynağa bırakılır.
    const moved = mergeSourceSpecs(filled, { horsepower: 126 }, { title: "Golf 1.6 TDI", sourceSite: "arabam" });
    expect(moved.set).toEqual({ "features.horsepower": 126, "features.horsepowerRange": [126, 150] });
    expect(moved.unset).toEqual(["features.filledFrom.horsepower"]);
  });
  it("kaynağın tam değeri doldurulanın yerine yazar, işaret ve aralık silinir", () => {
    const res = mergeSourceSpecs(filled, { horsepower: 116 }, { title: "Golf 1.6 TDI", sourceSite: "otokoc" });
    expect(res.set).toEqual({ "features.horsepower": 116 });
    expect(res.unset.sort()).toEqual(["features.filledFrom.horsepower", "features.horsepowerRange"]);
  });
  it("motor hacmi her taramada sürüm adına göre kanonikleşir (eski hatalı değere dönmez)", () => {
    const stored = { engineSize: 1.6, engineSizeRaw: 1.4, filledFrom: { engineSize: "surum-adi" } };
    expect(mergeSourceSpecs(stored, { engineSize: 1.4 }, { title: "Golf 1.6 TDI", sourceSite: "arabam" })).toEqual({ set: {}, unset: [] });
  });
  it("başlıkta hacim yoksa model adındaki sürümle kanonikleşir, tarama düzeltmeyi geri almaz", () => {
    const stored = { engineSize: 1.0, engineSizeRaw: 1.2, filledFrom: { engineSize: "surum-adi" } };
    const ctx = { title: "2021 FABIA PREMIUM KAMERALI", model: "Fabia 1.0 TSI Premium", sourceSite: "arabam" };
    expect(mergeSourceSpecs(stored, { engineSize: 1.2 }, ctx)).toEqual({ set: {}, unset: [] });
    const fresh = mergeSourceSpecs({ engineSize: 1.2 }, { engineSize: 1.2 }, ctx);
    expect(fresh.set).toEqual({ "features.engineSize": 1.0, "features.filledFrom.engineSize": "surum-adi", "features.engineSizeRaw": 1.2 });
  });
  it("gerçek çekiş doldurulmuş çekişin yerine geçer", () => {
    const res = mergeSourceSpecs({ drivetrain: "Önden Çekiş", filledFrom: { drivetrain: "esdeger" } }, { drivetrain: "4WD (Sürekli)" }, { title: "", sourceSite: "dod" });
    expect(res).toEqual({ set: { "features.drivetrain": "4WD (Sürekli)" }, unset: ["features.filledFrom.drivetrain"] });
  });
});
