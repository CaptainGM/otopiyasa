import { describe, it, expect } from "vitest";
import {
  classifyTramer,
  detailLocationAndDriveUpdates,
  mergeDetailIntoListing,
  parseOtokocDetail,
  parseOtoplusDetail,
  shouldReplaceDetailDescription,
  shouldReplaceFuel,
} from "./enrich-detail";
import type { ScrapedListing } from "./types";

const otokocHtml = (opts: { tramer?: string; paint?: string; images?: string[]; fuel?: string; volume?: string } = {}) => {
  const images = opts.images ?? [
    "https://2el-cdn.otokoc.com.tr/otokoc2el/car/450x/a1.webp",
    "https://2el-cdn.otokoc.com.tr/otokoc2el/car/450x/a2.webp",
    "https://2el-cdn.otokoc.com.tr/otokoc2el/car/450x/a3.webp",
  ];
  const ld = {
    "@type": "Car",
    name: "RENAULT CLIO EVOLUTION 2021 | Otokoç 2. El",
    image: images,
    color: "Beyaz",
    bodyType: "Hatchback",
    vehicleTransmission: "Otomatik",
    vehicleEngine: { fuelType: opts.fuel ?? "Benzin" },
    mileageFromOdometer: { value: 41250 },
  };
  // RSC yükü kaçışlı JSON içerir
  const rsc = `\\"tramerRecords\\":\\"${opts.tramer ?? "SORGU TARİHİ: TRAMER KAYDI YOKTUR."}\\",\\"engineVolume\\":\\"${opts.volume ?? "1.0"}\\"`;
  const paint = opts.paint ?? "Araçta boya veya değişen parça kaydı bulunmamaktadır. Tüm parçalar orijinaldir.";
  return `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body>
    <script>self.__next_f.push([1,"${rsc}"])</script>
    <div class="status-box-module__AbC123__box"><p class="status-box-module__AbC123__description">${paint}</p></div></body></html>`;
};

describe("parseOtokocDetail", () => {
  it("tüm fotoğrafları 640x'e yükseltip renk, kasa, motor hacmi ve açıklamayı çıkarır", () => {
    const p = parseOtokocDetail(otokocHtml())!;
    expect(p.images).toHaveLength(3);
    expect(p.images![0]).toBe("https://2el-cdn.otokoc.com.tr/otokoc2el/car/640x/a1.webp");
    expect(p.color).toBe("Beyaz");
    expect(p.bodyType).toBe("Hatchback");
    expect(p.engineSize).toBe(1);
    expect(p.damageFlag).toBe(false);
    expect(p.paintChange).toContain("Boya/değişen yok");
    expect(p.description).toContain("RENAULT CLIO EVOLUTION 2021");
    expect(p.description).toContain("41.250 km");
    expect(p.description).toContain("Tramer sorgusunda hasar kaydı bulunmuyor");
    expect(p.description).not.toContain("| Otokoç");
  });

  it("tramer kaydı varsa hasarlı işaretler ve açıklamaya yazar", () => {
    const p = parseOtokocDetail(otokocHtml({ tramer: "SORGU TARİHİ:13.04.2026 15.04.2025:ERP-ÇARPMA:11.000TL" }))!;
    expect(p.damageFlag).toBe(true);
    expect(p.description).toContain("Tramer kaydı:");
    expect(p.description).toContain("11.000TL");
  });

  it("tramer sorgulanamadıysa hasar hakkında hüküm vermez", () => {
    const p = parseOtokocDetail(otokocHtml({ tramer: "Tramer kaydı teknik bir sebepten dolayı sorgulanamamıştır." }))!;
    expect(p.damageFlag).toBeUndefined();
    expect(p.description).not.toContain("Tramer");
  });

  it("elektrikli araçta güvenilmez motor hacmini almaz", () => {
    expect(parseOtokocDetail(otokocHtml({ fuel: "Elektrik", volume: "1.2" }))!.engineSize).toBeUndefined();
  });

  it("ilan verisi olmayan sayfada (soft 404) null döner", () => {
    expect(parseOtokocDetail("<html><h1>404 | Sayfa Bulunamadı</h1></html>")).toBeNull();
  });
});

// Kasım 2026'dan beri: ekspertiz RSC yükünde "appearances" dizisi, tramer alanı yok, kutunun sınıf adı karma.
const otokocExpertiseHtml = (appearances: unknown[] | null, clean = false) => {
  const ld = {
    "@type": "Car",
    name: "2023 Volkswagen Passat Business | Otokoç 2. El",
    image: ["https://2el-cdn.otokoc.com.tr/otokoc2el/car/450x/p1.webp"],
    color: "Gri",
    bodyType: "Vagon",
    vehicleTransmission: "Otomatik",
    vehicleEngine: { fuelType: "Benzin" },
    mileageFromOdometer: { value: 75559 },
  };
  const rsc = appearances ? JSON.stringify({ advertNo: 71166, title: "Ekspertiz Bilgileri", appearances, sourceStatus: "available" }).replace(/"/g, '\\"') : "";
  const box = clean
    ? '<h4 class="_5lPL0W_title">Boya ve Değişen Bilgileri</h4><p class="_5lPL0W_description">Araçta boya veya değişen parça kaydı bulunmamaktadır. Tüm parçalar orijinaldir.</p>'
    : "";
  return `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body>
    <small aria-current="page">VOLKSWAGEN - PASSAT - BUSINESS - 1.5 TSI ACT 150 PS BUSINESS DSG</small>
    <script>self.__next_f.push([1,"${rsc}"])</script>${box}</body></html>`;
};

describe("parseOtokocDetail — ekspertiz dizisi", () => {
  const part = (partNameTR: string, damageNameTR: string, damageNameEN: string, microDamage = false) => ({
    partNameTR,
    damageNameTR,
    damageNameEN,
    microDamage,
    url: "",
  });

  it("değişen/boyalı parçaları okur, adları şemaya uyarlar, küçük hasarları saymaz", () => {
    const p = parseOtokocDetail(
      otokocExpertiseHtml([
        part("Bagaj Kaputu", "Boyalı", "Painted"),
        part("Sağ Ön Çamurluk", "Değişen Parça", "Replaced"),
        part("Motor Kaputu", "Değişen Parça", "Replaced"),
        part("ÖnTampon", "Çizik", "Scratch", true),
      ])
    )!;
    expect(p.paintChange).toBe("2 değişen, 1 boyalı");
    expect(p.damageParts).toEqual([
      { name: "Bagaj Kapağı", state: "Boyanmış" },
      { name: "Sağ Ön Çamurluk", state: "Değişmiş" },
      { name: "Motor Kaputu", state: "Değişmiş" },
    ]);
    expect(p.description).toContain("Ekspertiz: Sağ Ön Çamurluk, Motor Kaputu değişen; Bagaj Kapağı boyalı.");
    expect(p.description).toContain("Küçük hasarlar: Ön Tampon (çizik).");
    // Tramer alanı artık yok: hasar kaydı hakkında hüküm verilmez.
    expect(p.damageFlag).toBeUndefined();
    // Motor hacmi donanım adından ("1.5 TSI").
    expect(p.engineSize).toBe(1.5);
  });

  it("yalnızca küçük hasar varsa ve kutu temiz diyorsa orijinal yazar", () => {
    const p = parseOtokocDetail(otokocExpertiseHtml([part("Sağ Ön Kapı", "Ezik", "Crushed", true)], true))!;
    expect(p.paintChange).toBe("Boya/değişen yok (tüm parçalar orijinal)");
    expect(p.damageParts).toBeUndefined();
  });

  it("boş dizi ve temiz kutusu yoksa orijinal varsaymaz", () => {
    const p = parseOtokocDetail(otokocExpertiseHtml([]))!;
    expect(p.paintChange).toBeUndefined();
  });
});

describe("classifyTramer", () => {
  it("gerçek ilanlarda görülen 'kayıt yok' biçimlerini tanır", () => {
    for (const raw of [
      "SORGU TARİHİ: TRAMER KAYDI YOKTUR.",
      "SORGU TARİHİ: TRAMER YOK",
      "SORGU TARİHİ: YOK",
      "SORGU TARİHİ:11.03.2026\n\nHASAR KAYDI YOK.",
      "SORGU TARİHİ: 2026-08-29 >>> Aracın SBM kayıtlarında geçmiş hasarı bulunamamıştır.",
    ]) {
      expect(classifyTramer(raw).status, raw).toBe("none");
    }
  });

  it("hasar/tramer kayıtlarını tanır", () => {
    for (const raw of [
      "SORGU TARİHİ:  TRAMER 2 ADET ; 36.409 TL",
      "SORGU TARİHİ:13.04.2026\n\n15.04.2025:ERP-ÇARPMA:11.000TL",
      "SORGU TARİHİ: 02.04.2026:32.000 TL",
      "SORGU TARİHİ: 16.12.2025  ÇARPMA   TUTARSIZ",
    ]) {
      expect(classifyTramer(raw).status, raw).toBe("record");
    }
  });

  it("sorgulanamayan ya da boş değeri bilinmiyor sayar", () => {
    expect(classifyTramer("Tramer kaydı teknik bir sebepten dolayı sorgulanamamıştır.").status).toBe("unknown");
    expect(classifyTramer("undefined").status).toBe("unknown");
    expect(classifyTramer("").status).toBe("unknown");
  });
});

describe("parseOtoplusDetail", () => {
  const ld = {
    "@type": "Car",
    description: "Galeriden Fiat DOBLO 2022 Model otomobil ilanı. 96.333 km, Gri, boyasız.",
    color: "Gri",
    image: ["https://cdn.otoplus.com/a_1920x1080.jpg", "https://cdn.otoplus.com/b_1920x1080.jpg"],
  };
  const ldTag = `<script type="application/ld+json">${JSON.stringify(ld)}</script>`;
  const PART_NAMES = ["Tavan", "Motor Kaputu", "Sağ Ön Çamurluk", "Sol Arka Çamurluk", "Sağ Arka Çamurluk", "Sağ Ön Kapı", "Sol Ön Çamurluk", "Ön Tampon", "Arka Tampon", "Bagaj Kapağı", "Sağ Arka Kapı", "Sol Arka Kapı", "Sol Ön Kapı"];
  const report = (states: Record<string, string[]> = {}) => ({
    carExterior: {
      hood: PART_NAMES.map((location, i) => ({ code: `p${i}`, yesNo: false, images: [], location, damageType: states[location] ?? ["good"] })),
    },
    extrasCheck: [{ code: "glass-ceiling", location: "Cam Tavan", damageType: ["changed"] }],
    engineMechanicExpertise: [{ code: "2000", location: "Motorda Yağ Kaçağı", damageType: ["not_available"] }],
  });
  const page = (vehicle: Record<string, unknown>, id = 587000) => {
    const rsc = `27:${JSON.stringify(["$", "$L29", null, { data: { id, price: "1000000", vehicle } }])}`;
    return `${ldTag}<script>self.__next_f.push(${JSON.stringify([1, rsc])})</script>`;
  };
  const vehicle = (extra: Record<string, unknown> = {}) => ({
    model: 2022,
    city: "Ankara",
    location: "Otoplus - Örnek Park Ankara",
    hardware: { transmission: "Manuel", engine: "Dizel", body_config: "Hatchback 5 Kapı", displacement: "1.6", max_power: null, drivetrain: null },
    inspection: { report: report({ "Ön Tampon": ["painted"], "Arka Tampon": ["painted"], "Sağ Arka Çamurluk": ["painted"], "Sol Ön Kapı": ["hit_major", "scratch"] }) },
    ...extra,
  });

  it("galeri ve rengi ld+json'dan alır; açıklamadaki şablon 'boyasız' kelimesini boya bilgisi saymaz", () => {
    const p = parseOtoplusDetail(ldTag)!;
    expect(p.images).toHaveLength(2);
    expect(p.color).toBe("Gri");
    expect(p.paintChange).toBeUndefined();
    expect(p.description).toContain("Otoplus ekspertizli araç");
    expect(p.description).not.toMatch(/boyasız/i);
  });

  it("araç kaydından il, şube, kasa, motor hacmi ve kaporta ekspertizini okur", () => {
    const p = parseOtoplusDetail(page(vehicle()), "587000")!;
    expect(p.city).toBe("Ankara");
    expect(p.address).toBe("Otoplus - Örnek Park Ankara");
    expect(p.bodyType).toBe("Hatchback");
    expect(p.engineSize).toBe(1.6);
    expect(p.horsepower).toBeUndefined();
    expect(p.drivetrain).toBeUndefined();
    expect(p.paintChange).toBe("3 boyalı");
    // İç mekân/ekstra kontrolleri (Cam Tavan "changed") parça şemasına girmez; göçük boya sayılmaz.
    expect(p.damageParts).toHaveLength(12);
    expect(p.damageParts).toContainEqual({ name: "Ön Tampon", state: "Boyanmış" });
    expect(p.damageParts).not.toContainEqual(expect.objectContaining({ name: "Cam Tavan" }));
    expect(p.description).toContain("Kaporta: 3 boyalı.");
    expect(p.description).toContain("Sol Ön Kapı (göçük, çizik)");
    expect(p.description).not.toMatch(/boyasız/i);
  });

  it("elektrikli aracın motor hacmini ve başka ilana ait kaydı almaz", () => {
    expect(parseOtoplusDetail(page(vehicle({ hardware: { engine: "Elektrik", body_config: "SUV", displacement: "1" } })), "587000")!.engineSize).toBeUndefined();
    const other = parseOtoplusDetail(page(vehicle(), 111), "587000")!;
    expect(other.city).toBeUndefined();
    expect(other.paintChange).toBeUndefined();
  });

  it("sitenin 'değişim gerekli' / 'orijinal değil' gibi kodlarını boya-değişen ya da orijinal saymaz; eksik raporla hüküm vermez", () => {
    const odd = vehicle({ inspection: { report: report({ "Ön Tampon": ["need_to_change"], "Arka Tampon": ["not_original"] }) } });
    const p = parseOtoplusDetail(page(odd), "587000")!;
    expect(p.paintChange).toBe("Boya/değişen yok");
    expect(p.damageParts).not.toContainEqual(expect.objectContaining({ name: "Ön Tampon" }));
    expect(p.damageParts).not.toContainEqual(expect.objectContaining({ name: "Arka Tampon" }));
    const thin = vehicle({ inspection: { report: { carExterior: { hood: [{ location: "Tavan", damageType: ["good"] }] } } } });
    expect(parseOtoplusDetail(page(thin), "587000")!.paintChange).toBeUndefined();
  });
});

describe("parseOtokocDetail — ilan bilgileri tablosu", () => {
  const html = (power: string, volume: string, fuel = "Dizel") => {
    const ld = { "@type": "Car", name: "FORD KUGA 2017 | Otokoç 2. El", image: ["https://2el-cdn.otokoc.com.tr/otokoc2el/car/450x/k1.webp"], vehicleEngine: { fuelType: fuel } };
    const rsc = `\\"info\\":{\\"Marka\\":\\"FORD\\",\\"Motor Gücü\\":\\"${power}\\",\\"Motor Hacmi\\":\\"${volume}\\"}`;
    return `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body><script>self.__next_f.push([1,"${rsc}"])</script></body></html>`;
  };

  it("beygiri 'Motor Gücü', motor hacmini 'Motor Hacmi' alanından alır", () => {
    const p = parseOtokocDetail(html("1.5 Dizel HP:120 KW:88", "1,5"))!;
    expect(p.horsepower).toBe(120);
    expect(p.engineSize).toBe(1.5);
    expect(p.description).toContain("motor gücü 120 HP");
  });

  it("elektrikli araçta boş güç ve '0' hacimden değer üretmez", () => {
    const p = parseOtokocDetail(html("", "0", "Elektrik"))!;
    expect(p.horsepower).toBeUndefined();
    expect(p.engineSize).toBeUndefined();
  });
});

describe("mergeDetailIntoListing", () => {
  const base: ScrapedListing = {
    externalId: "otokoc-1",
    sourceSite: "otokoc",
    listingUrl: "https://www.otokocikinciel.com/ilan/x",
    title: "Renault CLIO 2021",
    brand: "Renault",
    model: "CLIO",
    year: 2021,
    price: 900000,
    mileage: 41250,
    city: "İstanbul",
    description: "şablon açıklama",
    imageUrl: "https://cdn/1.webp",
    images: ["https://cdn/1.webp"],
    features: { fuelType: "Benzin", transmission: "Otomatik", bodyType: "Belirtilmemiş", color: "Beyaz" },
  };

  it("daha zengin galeriyi alır, ilan sayfasındaki özellikler liste verisinin önüne geçer", () => {
    const merged = mergeDetailIntoListing(base, {
      images: ["https://cdn/1.webp", "https://cdn/2.webp", "https://cdn/3.webp"],
      description: "detaylı açıklama",
      bodyType: "Hatchback",
      color: "Siyah",
      damageFlag: false,
    });
    expect(merged.images).toHaveLength(3);
    expect(merged.description).toBe("detaylı açıklama");
    expect(merged.features.bodyType).toBe("Hatchback");
    // İlan sayfası aracın kendi kaydıdır: liste kartındaki renk ondan farklıysa sayfadaki yazılır.
    expect(merged.features.color).toBe("Siyah");
    expect(merged.confirmedFeatures).toEqual(expect.arrayContaining(["bodyType", "color"]));
    expect(merged.damageFlag).toBe(false);
  });

  it("daha az fotoğraf gelirse mevcut galeriyi küçültmez", () => {
    const merged = mergeDetailIntoListing({ ...base, images: ["a", "b", "c"] }, { images: ["a"] });
    expect(merged.images).toEqual(["a", "b", "c"]);
  });

  it("detaydaki konumu doğrulanmış şehir olarak, çekişi özellik olarak işler", () => {
    const merged = mergeDetailIntoListing({ ...base, city: "Türkiye", cityVerified: false }, { city: "Kayseri", address: "Örnek (DOD bayisi), Kayseri", drivetrain: "Önden Çekiş" });
    expect(merged.city).toBe("Kayseri");
    expect(merged.cityVerified).toBe(true);
    expect(merged.address).toBe("Örnek (DOD bayisi), Kayseri");
    expect(merged.features.drivetrain).toBe("Önden Çekiş");
    const untouched = mergeDetailIntoListing(base, {});
    expect(untouched.city).toBe("İstanbul");
  });

  it("kısa açıklama ve hasar listesi mevcut detaydan daha zayıfsa korur", () => {
    const merged = mergeDetailIntoListing(
      { ...base, description: "Satıcının araç hakkındaki uzun açıklaması ve önemli bilgiler.", damageParts: [{ name: "Kaput", state: "Boyalı" }, { name: "Kapı", state: "Değişen" }] },
      { description: "Araç iyi.", damageParts: [{ name: "Kaput", state: "Boyalı" }] }
    );
    expect(merged.description).toBe("Satıcının araç hakkındaki uzun açıklaması ve önemli bilgiler.");
    expect(merged.damageParts).toHaveLength(2);
  });
});

describe("shouldReplaceDetailDescription", () => {
  it("boş açıklamayı doldurur ama belirgin kısalmada kayıtlı metni korur", () => {
    expect(shouldReplaceDetailDescription("", "Yeni açıklama")).toBe(true);
    expect(shouldReplaceDetailDescription("Bu daha uzun açıklama", "Kısa")).toBe(false);
    expect(shouldReplaceDetailDescription("Önceki açıklama", "Yeni açıklama")).toBe(true);
  });

  it("yer tutucu açıklamanın yerine kısa ama gerçek notu yazar, yer tutucuyla yer tutucuyu ezmez", () => {
    expect(shouldReplaceDetailDescription("Seat Ateca 1.6 TDI Xcellence - Arabam ilanı", "Temiz araç")).toBe(true);
    expect(shouldReplaceDetailDescription("", "Seat Ateca - Arabam ilanı")).toBe(false);
    expect(shouldReplaceDetailDescription("Seat Ateca - Arabam ilanı", "Seat Ateca 1.6 - Arabam ilanı")).toBe(false);
  });
});

describe("shouldReplaceFuel", () => {
  it("liste tahminini aracın kendi kaydıyla düzeltir", () => {
    // "RANGE ROVER EVOQUE" ve "QASHQAI 1.3DIG-T MHEV" liste açıklamasından elektrikli sanılıyordu.
    expect(shouldReplaceFuel("Elektrik", "Kurşunsuz")).toBe(true);
    expect(shouldReplaceFuel("Elektrik", "Hibrit")).toBe(true);
    expect(shouldReplaceFuel("Bilinmiyor", "Dizel")).toBe(true);
    expect(shouldReplaceFuel("Kurşunsuz", "Benzin")).toBe(true);
  });

  it("aynı yakıtı, sonradan takılan LPG'yi ve anlaşılmayan değeri ezmez", () => {
    expect(shouldReplaceFuel("Benzin", "Kurşunsuz")).toBe(false);
    expect(shouldReplaceFuel("LPG & Benzin", "Benzin")).toBe(false);
    expect(shouldReplaceFuel("Dizel", "Hidrojen")).toBe(false);
    expect(shouldReplaceFuel("Dizel", "")).toBe(false);
    expect(shouldReplaceFuel("Dizel", "Bilinmiyor")).toBe(false);
  });
});

describe("detailLocationAndDriveUpdates", () => {
  it("kayıtlı şehirden farklı doğrulanmış konumu ve eski adresi düzeltir", () => {
    expect(
      detailLocationAndDriveUpdates({ city: "Samsun", address: "Örnek (DOD bayisi), Samsun" }, { city: "İstanbul", address: "İstanbul DOD Doğuş Otomotiv Bayisi" })
    ).toEqual({ city: "Samsun", address: "Örnek (DOD bayisi), Samsun" });
    // Konumu aynıysa yazılacak bir şey yok.
    expect(detailLocationAndDriveUpdates({ city: "Samsun", address: "A" }, { city: "Samsun", address: "A" })).toEqual({});
    // Konum okunamadıysa kayıtlı konuma dokunulmaz.
    expect(detailLocationAndDriveUpdates({}, { city: "İstanbul", address: "B" })).toEqual({});
  });

  it("çekişi bilinmiyorsa ya da basit sözlükte farklıysa yazar, ayrıntılı kayıtlı değeri ezmez", () => {
    expect(detailLocationAndDriveUpdates({ drivetrain: "Önden Çekiş" }, { features: {} })).toEqual({ "features.drivetrain": "Önden Çekiş" });
    expect(detailLocationAndDriveUpdates({ drivetrain: "Önden Çekiş" }, { features: { drivetrain: "4x4" } })).toEqual({ "features.drivetrain": "Önden Çekiş" });
    expect(detailLocationAndDriveUpdates({ drivetrain: "4x4" }, { features: { drivetrain: "AWD (Elektronik)" } })).toEqual({});
    expect(detailLocationAndDriveUpdates({ drivetrain: "4x4" }, { features: { drivetrain: "4x4" } })).toEqual({});
  });
});
