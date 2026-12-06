import { describe, expect, it } from "vitest";
import {
  carvakPartName,
  normalizeDrivetrain,
  normalizePartState,
  parseCarvakDynamic,
  parseDodDetail,
  parseOtomerkeziDetail,
  parseVavaDetail,
  summarizeParts,
} from "./detail-sources";

describe("carvakPartName", () => {
  it("parça kodunu hasar şemasının Türkçe adına çevirir", () => {
    expect(carvakPartName("frontBumper")).toBe("Ön Tampon");
    expect(carvakPartName("backBumper")).toBe("Arka Tampon");
    expect(carvakPartName("leftFrontDoor")).toBe("Sol Ön Kapı");
    expect(carvakPartName("rightBackFender")).toBe("Sağ Arka Çamurluk");
    expect(carvakPartName("hood")).toBe("Motor Kaputu");
    expect(carvakPartName("trunk")).toBe("Bagaj Kapağı");
    expect(carvakPartName("rightPillarA")).toBe("Sağ A Direği");
    expect(carvakPartName("leftRunningBoard")).toBe("Sol Marşpiyel");
    expect(carvakPartName("rightFragrantSheet")).toBe("Sağ Yan Sac");
    expect(carvakPartName("somethingNew")).toBe("somethingNew");
  });
});

describe("normalizePartState / summarizeParts", () => {
  it("kaynakların durum kodlarını tek sözlüğe çevirir", () => {
    expect(normalizePartState("painted")).toBe("Boyanmış");
    expect(normalizePartState("local_painted")).toBe("Lokal Boyanmış");
    expect(normalizePartState("modified")).toBe("Değişmiş");
    expect(normalizePartState("ok")).toBe("Orijinal");
    expect(normalizePartState("original")).toBe("Orijinal");
    expect(normalizePartState("")).toBeNull();
  });

  it("özet üretir", () => {
    expect(summarizeParts([{ name: "a", state: "Değişmiş" }, { name: "b", state: "Boyanmış" }, { name: "c", state: "Boyanmış" }])).toBe("1 değişen, 2 boyalı");
    expect(summarizeParts([{ name: "a", state: "Orijinal" }])).toBe("Boya/değişen yok");
  });
});

describe("parseCarvakDynamic", () => {
  // Canlı yanıtın yapısı (2026-10), kısaltılmış.
  const json = {
    data: { mainResult: { car_id: 541137, car_make: "BMW", car_model: "5 Serisi", car_trim: "520d", car_year: 2022, ext_color: "Siyah", body_type: "Sedan", transmission: "Otomatik", fuel_type: "Dizel" } },
    media: { gallery: { images: ["https://img.carvak.co/a.jpg", "https://img.carvak.co/b.jpg", "https://img.carvak.co/a.jpg"] } },
    features: { types: [{ items: [{ code: "performance.max_power_hp", value: "190" }, { code: "engine.liters", value: "2.0" }] }] },
    dimples: {
      parts: [
        { partCode: "frontBumper", statusCode: "painted" },
        { partCode: "hood", statusCode: "original" },
        { partCode: "leftFrontDoor", statusCode: "modified" },
      ],
      accidents: [{ amount: "₺56131", date: "25.04.2022", type: "ERP-Carpma" }],
    },
  };

  it("galeri, parça durumları, tramer ve teknik bilgiyi okur", () => {
    const d = parseCarvakDynamic(json)!;
    expect(d.images).toEqual(["https://img.carvak.co/a.jpg", "https://img.carvak.co/b.jpg"]);
    expect(d.damageParts).toEqual([
      { name: "Ön Tampon", state: "Boyanmış" },
      { name: "Motor Kaputu", state: "Orijinal" },
      { name: "Sol Ön Kapı", state: "Değişmiş" },
    ]);
    expect(d.paintChange).toBe("1 değişen, 1 boyalı");
    expect(d.damageFlag).toBe(true);
    expect(d.horsepower).toBe(190);
    expect(d.engineSize).toBe(2);
    expect(d.fuelType).toBe("Dizel");
    expect(d.description).toContain("Tramer kaydı: 25.04.2022 ERP-Carpma ₺56131");
  });

  it("galerisi ve ekspertizi olmayan (satılmış) aracı okumaz", () => {
    expect(parseCarvakDynamic({ data: { mainResult: { car_id: 1 } } })).toBeNull();
    expect(parseCarvakDynamic({})).toBeNull();
  });
});

describe("parseDodDetail", () => {
  it("galeriyi sırasıyla, ekspertiz parçalarını ve resmi tüketimi okur", () => {
    const d = parseDodDetail(
      [
        { orderNo: 2, imagePathBig: "https://images.dod.com.tr/x_2_800x600.jpg" },
        { orderNo: 1, imagePathBig: "https://images.dod.com.tr/x_1_800x600.jpg" },
      ],
      { paintedPart: ["Ön Tampon", ""], changedPart: [""], localPaintedPart: ["Tavan"], crushedPart: ["Bagaj"], vehicleExpertiseStatus: "Boyanan Parça Var." },
      [{ brandName: "ALFA ROMEO", modelName: "GIULIETTA", modelYear: 2018, maxPowerHP: 120, ccTypeDefinitionDouble: 1.6, fuelTypeDefinition: "Dizel", fuelConsumptionInnerCity: 4.9, fuelConsumptionOuterCity: 3.3, color: "Gri", bodyTypeExplanation: "hatchback" }]
    )!;
    expect(d.images).toEqual(["https://images.dod.com.tr/x_1_800x600.jpg", "https://images.dod.com.tr/x_2_800x600.jpg"]);
    expect(d.damageParts).toEqual([
      { name: "Ön Tampon", state: "Boyanmış" },
      { name: "Tavan", state: "Lokal Boyanmış" },
    ]);
    expect(d.paintChange).toBe("1 boyalı, 1 lokal boyalı");
    expect(d.horsepower).toBe(120);
    expect(d.engineSize).toBe(1.6);
    // 4,9 × 0,37 + 3,3 × 0,63 = 3,89 → 3,9
    expect(d.avgFuelConsumption).toBe("3,9 lt");
    expect(d.bodyType).toBe("Hatchback");
    expect(d.description).toContain("Çizik/ezik: Bagaj");
  });

  it("hiç veri yoksa okumaz", () => {
    expect(parseDodDetail(null, null, null)).toBeNull();
  });

  it("konumu aracı satan bayinin ilinden, çekişi kaynağın kendi alanından alır", () => {
    const d = parseDodDetail([], null, [{ brandName: "SKODA", modelName: "OCTAVIA", firmCode: "Örnek Otomotiv", firmCity: "Kayseri", transmissionTypeDefinition: "Önden Çekiş" }])!;
    expect(d.city).toBe("Kayseri");
    expect(d.address).toBe("Örnek Otomotiv (DOD bayisi), Kayseri");
    expect(d.drivetrain).toBe("Önden Çekiş");
  });

  it("il olmayan konumda ve tanınmayan çekişte hüküm vermez", () => {
    const d = parseDodDetail([], null, [{ brandName: "SKODA", firmCode: "X", firmCity: "Bilinmiyor", transmissionTypeDefinition: "Diğer" }])!;
    expect(d.city).toBeUndefined();
    expect(d.address).toBeUndefined();
    expect(d.drivetrain).toBeUndefined();
  });
});

describe("normalizeDrivetrain", () => {
  it("kaynakların çekiş yazımını sitedeki sözlüğe çevirir", () => {
    expect(normalizeDrivetrain("Önden Çekiş")).toBe("Önden Çekiş");
    expect(normalizeDrivetrain("FWD")).toBe("Önden Çekiş");
    expect(normalizeDrivetrain("Arkadan İtiş")).toBe("Arkadan İtiş");
    expect(normalizeDrivetrain("RWD")).toBe("Arkadan İtiş");
    expect(normalizeDrivetrain("4x4")).toBe("4x4");
    expect(normalizeDrivetrain("AWD")).toBe("4x4");
    expect(normalizeDrivetrain("")).toBeUndefined();
    expect(normalizeDrivetrain("Bilinmiyor")).toBeUndefined();
  });
});

describe("parseOtomerkeziDetail", () => {
  const page = (id: string) =>
    `<script>self.__next_f.push([1,"{\\"images\\":[\\"https://asset.otomerkezi.net/car-photo/${id}_1.jpg\\",\\"https://asset.otomerkezi.net/car-photo/${id}_2.jfif\\"],\\"x\\":1} {\\"key\\":\\"frontBumper\\",\\"label\\":\\"Ön Tampon\\",\\"status\\":\\"painted\\"},{\\"key\\":\\"kaput\\",\\"label\\":\\"Motor Kaputu\\",\\"status\\":\\"ok\\"}"])</script><p>Toplam Hasar Kaydı: <span>Bilgi Yok</span></p><p>Hasar Detayı: <span>Bilgi Yok</span></p>`;

  it("sayfanın aracı bizimkiyse galeri ve ekspertizi okur", () => {
    const d = parseOtomerkeziDetail(page("2719"), "2719")!;
    expect(d.images).toHaveLength(2);
    expect(d.damageParts).toEqual([
      { name: "Ön Tampon", state: "Boyanmış" },
      { name: "Motor Kaputu", state: "Orijinal" },
    ]);
    expect(d.damageFlag).toBeUndefined();
  });

  it("aynı adresi paylaşan başka aracın sayfasını yazmaz", () => {
    expect(parseOtomerkeziDetail(page("2718"), "2700")).toBeNull();
  });
});

describe("parseOtomerkeziDetail — şube konumu", () => {
  const page = (id: string, location: string) =>
    `<script>self.__next_f.push([1,"{\\"images\\":[\\"https://asset.otomerkezi.net/car-photo/${id}_1.jpg\\",\\"https://asset.otomerkezi.net/car-photo/${id}_2.jpg\\"]}"])</script>` +
    `<dl><div><dt><span><svg></svg></span>Kasa Tipi</dt><dd class="text-sm">Sedan</dd></div>` +
    `<div><dt><span><svg></svg></span>Lokasyon</dt><dd class="text-sm font-bold">${location}</dd></div></dl>`;

  it("Lokasyon il adıyla başlıyorsa ili ve şubeyi yazar, sitenin varsayılan kasa tipini almaz", () => {
    const d = parseOtomerkeziDetail(page("2961", "İSTANBUL MALTEPE MERKEZ"), "2961")!;
    expect(d.city).toBe("İstanbul");
    expect(d.address).toBe("İstanbul Maltepe Merkez (Otomerkezi)");
    expect(d.bodyType).toBeUndefined();
  });

  it("tek ile ait ilçe adını ile çevirir, il bilgisi olmayan şube adında konum yazmaz", () => {
    expect(parseOtomerkeziDetail(page("2961", "SİLİVRİ"), "2961")!.city).toBe("İstanbul");
    const d = parseOtomerkeziDetail(page("2961", "OTOMERKEZİ GÜLSUYU"), "2961")!;
    expect(d.city).toBeUndefined();
    expect(d.address).toBeUndefined();
  });
});

describe("parseVavaDetail", () => {
  const base = {
    id: "00000000-0000-4000-8000-000000000001",
    mainImageUrl: "https://cdn.example/cover.webp",
    images: [{ url: "https://cdn.example/interior.webp" }, { url: "https://cdn.example/cover.webp" }],
    colorCode: "DKGY",
    bodyType: "Hatchback 5 kapi",
    driveType: "FWD",
    engineVolumeLiters: 1.4,
    engineHorsePower: 0,
    fuelType: "Benzin",
    transmission: "Otomatik",
    isRepainted: true,
    isReplaced: false,
    hasTramer: false,
  };

  it("sitenin kendi renk etiketini, çekişi ve motor hacmini okur; kapak fotoğrafını başta tutar", () => {
    const d = parseVavaDetail(base)!;
    expect(d.color).toBe("Koyu Gri");
    expect(d.bodyType).toBe("Hatchback");
    expect(d.drivetrain).toBe("Önden Çekiş");
    expect(d.engineSize).toBe(1.4);
    expect(d.horsepower).toBeUndefined();
    expect(d.images).toEqual(["https://cdn.example/cover.webp", "https://cdn.example/interior.webp"]);
    // Liste verisiyle aynı hesap: detay okuyucusuna geçince liste taraması bu alanları güncellemiyor.
    expect(d.paintChange).toBe("Boyalı parça var");
    expect(d.damageFlag).toBe(false);
  });

  it("'Diğer' rengi, sıfır motor hacmini ve elektrikli aracın hacmini bilinmiyor bırakır", () => {
    const d = parseVavaDetail({ ...base, colorCode: "OTER", engineVolumeLiters: 0 })!;
    expect(d.color).toBeUndefined();
    expect(d.engineSize).toBeUndefined();
    expect(parseVavaDetail({ ...base, fuelType: "Elektrik", engineVolumeLiters: 1 })!.engineSize).toBeUndefined();
    expect(parseVavaDetail({})).toBeNull();
  });
});
