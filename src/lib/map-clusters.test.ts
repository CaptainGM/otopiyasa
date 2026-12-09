import { describe, expect, it } from "vitest";
import { buildClusters, buildMapQuery, clusterKeyFor, distanceKm, prettyDistrict } from "./map-clusters";

const car = (city: string, address: string, price: number) => ({ city, address, price });

describe("buildMapQuery", () => {
  it("filters by model family when given", () => {
    const query = buildMapQuery(new URLSearchParams("brand=Fiat&model=Egea&minPrice=500000")) as { model: RegExp; price: { $gte: number } };
    // Aile: "EGEA" ve "Egea 1.3 Multijet" de gelir, ayrı araç olan "Egea Cross" gelmez.
    expect(["Egea", "EGEA", "Egea 1.3 Multijet Easy", "Egea Cross 1.4"].filter((m) => query.model.test(m))).toEqual(["Egea", "EGEA", "Egea 1.3 Multijet Easy"]);
    expect(query.price.$gte).toBe(500000);
  });

  it("limits map results to the selected vehicle class", () => {
    const query = buildMapQuery(new URLSearchParams("vehicleClass=otomobil")) as {
      vehicleClass: { $in: Array<string | null> };
    };
    expect(query.vehicleClass.$in).toEqual(["otomobil", null]);
  });

  it("canonical brand/city filters match stored spelling variants", () => {
    const query = buildMapQuery(new URLSearchParams("brand=KG%20Mobility&city=Elaz%C4%B1%C4%9F")) as {
      brand: { $in: string[] };
      city: { $in: string[] };
    };
    expect(query.brand.$in).toContain("Kgm Ssangyong");
    expect(query.brand.$in).toContain("KGM SSANGYONG");
    expect(query.city.$in).toContain("Elaziğ");
    expect(query.city.$in).toContain("ELAZIĞ");
  });
});

describe("clusterKeyFor", () => {
  it("adreste gerçek ilçe varsa ilçe kümesine düşer", () => {
    const placed = clusterKeyFor(car("İstanbul", "Hasanpaşa Mh. Kadıköy, İstanbul", 1_000_000));
    expect(placed?.level).toBe("district");
    expect(placed?.district).toBe("kadikoy");
    expect(placed?.key).toBe("İstanbul|kadikoy");
  });

  it("il-merkez ilçeleri de çözülür (eskiden çözülemiyordu)", () => {

    for (const [city, district] of [
      ["Kocaeli", "izmit"],
      ["Konya", "karatay"],
      ["Antalya", "muratpasa"],
      ["Eskişehir", "odunpazari"],
    ] as const) {
      const placed = clusterKeyFor(car(city, `X Mh. ${district}, ${city}`, 500_000));
      expect(placed?.level, `${city}/${district}`).toBe("district");
    }
  });

  it("ilçe bilinmiyorsa il kümesine düşer", () => {
    const placed = clusterKeyFor(car("İstanbul", "", 900_000));
    expect(placed?.level).toBe("province");
    expect(placed?.key).toBe("İstanbul|");
  });

  it("başka ildeki aynı adlı ilçeye kaymaz", () => {

    const placed = clusterKeyFor(car("Ankara", "Kadıköy Mah. Çankaya, Ankara", 800_000));
    expect(placed?.district).not.toBe("kadikoy");
  });

  it("aynı il ve adresi bir kez çözer, donmuş sonucu paylaşır; açıklama verilince hatırlananı kullanmaz", () => {
    const first = clusterKeyFor(car("İstanbul", "Moda Mh. Kadıköy, İstanbul", 1_000_000));
    const again = clusterKeyFor(car("İstanbul", "Moda Mh. Kadıköy, İstanbul", 450_000));
    expect(again).toBe(first);
    expect(Object.isFrozen(first)).toBe(true);
    // Fiyat sonucu etkilemez; il farklıysa ayrı sonuç.
    expect(clusterKeyFor(car("Ankara", "Moda Mh. Kadıköy, İstanbul", 1))).not.toBe(first);
    // Açıklama da yerleşime girer: hatırlanan sonuç kullanılmaz, yeniden hesaplanır (aynı değerde).
    const withDescription = clusterKeyFor({ ...car("İstanbul", "Moda Mh. Kadıköy, İstanbul", 1), description: "Sahibinden temiz" });
    expect(withDescription).not.toBe(first);
    expect(withDescription).toEqual(first);
    // İlçesi çözülemeyen (il geneli) ve hiç çözülemeyen sonuç da hatırlanır.
    expect(clusterKeyFor(car("İstanbul", "", 5))).toBe(clusterKeyFor(car("İstanbul", "", 9)));
    expect(clusterKeyFor(car("Bilinmeyen Yer", "", 5))).toBeNull();
    expect(clusterKeyFor(car("Bilinmeyen Yer", "", 5))).toBeNull();
  });
});

describe("buildClusters", () => {
  const cars = [
    car("İstanbul", "A Mh. Kadıköy, İstanbul", 900_000),
    car("İstanbul", "B Mh. Kadıköy, İstanbul", 750_000),
    car("İstanbul", "C Mh. Beşiktaş, İstanbul", 2_000_000),
    car("İstanbul", "", 600_000),
    car("Ankara", "D Mh. Çankaya, Ankara", 1_100_000),
  ];

  it("aynı ilçedeki ilanları tek kümede toplar", () => {
    const { clusters } = buildClusters(cars);
    const kadikoy = clusters.find((c) => c.district === "kadikoy");
    expect(kadikoy?.count).toBe(2);
    expect(kadikoy?.minPrice).toBe(750_000);
  });

  it("her ilan tam olarak bir kümeye girer", () => {
    const { clusters, total, unmapped } = buildClusters(cars);
    expect(clusters.reduce((s, c) => s + c.count, 0)).toBe(cars.length);
    expect(total).toBe(cars.length);
    expect(unmapped).toBe(0);
  });

  it("kalabalık kümeler önce sıralanır", () => {
    const { clusters } = buildClusters(cars);
    for (let i = 1; i < clusters.length; i++) {
      expect(clusters[i - 1].count).toBeGreaterThanOrEqual(clusters[i].count);
    }
  });

  it("haritalanamayan ilanı sayar, kümeye katmaz", () => {
    const { clusters, total, unmapped } = buildClusters([car("Atlantis", "", 1)]);
    expect(unmapped).toBe(1);
    expect(total).toBe(1);
    expect(clusters).toHaveLength(0);
  });

  it("fiyatı olmayan ilanlarda minPrice 0'a düşer, NaN olmaz", () => {
    const { clusters } = buildClusters([car("İstanbul", "A Mh. Kadıköy, İstanbul", 0)]);
    expect(clusters[0].minPrice).toBe(0);
  });
});

describe("distanceKm", () => {
  it("İstanbul–Ankara arasını (~350 km) doğru hesaplar", () => {
    const d = distanceKm({ lat: 41.0082, lng: 28.9784 }, { lat: 39.9334, lng: 32.8597 });
    expect(d).toBeGreaterThan(320);
    expect(d).toBeLessThan(380);
  });

  it("aynı nokta için 0 döner", () => {
    expect(distanceKm({ lat: 41, lng: 29 }, { lat: 41, lng: 29 })).toBe(0);
  });
});

describe("prettyDistrict", () => {
  it("sade anahtarı Türkçe yazılışa çevirir", () => {
    expect(prettyDistrict("cerkezkoy")).toBe("Çerkezköy");
    expect(prettyDistrict("beyoglu")).toBe("Beyoğlu");
    expect(prettyDistrict("mustafakemalpasa")).toBe("Mustafakemalpaşa");
  });

  it("listede olmayan adın baş harflerini büyütür", () => {
    expect(prettyDistrict("yeni bolge")).toBe("Yeni Bolge");
  });

  it("kümelerde görünen adı da verir", () => {
    const { clusters } = buildClusters([car("İstanbul", "X Mh. Kadıköy, İstanbul", 1_000_000)]);
    expect(clusters[0].districtLabel).toBe("Kadıköy");
  });
});
