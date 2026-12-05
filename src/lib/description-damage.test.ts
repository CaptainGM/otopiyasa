import { describe, expect, it } from "vitest";
import { descriptionDamageSummary, hasDamageInfo, parseDescriptionDamage } from "./description-damage";

const summary = (text: string) => descriptionDamageSummary(parseDescriptionDamage(text));

describe("parseDescriptionDamage — temiz beyanı", () => {
  it("yaygın temiz yazımlarını tanır", () => {
    for (const text of [
      "ARAÇ HATASIZ BOYASIZ 6 LASTİK YENİ KLİMALI",
      "EKSPERTİZ DURUMU BOYA : YOK DEĞİŞEN : YOK HASAR KAYDI : YOK YEDEK ANAHTAR : VAR",
      "*ARACIMIZDA KAZA,DARBE,BOYA,DEĞİŞEN VE HASAR KAYDI YOKTUR",
      "Boyanan Ya da Değişen Parçası Bulunmamaktadır",
      "HATA BOYA DEĞİŞEN TRAMER KESİNLİKLE YOKTUR",
      "Kaportasında hata, boya, değişen ve sök-tak dahi yoktur",
      "Bakımlı boyasız , damperli kasa",
      "KUSURSUZ HATASIZ BOYASIZ DEĞİŞENSİZ TRAMERSİZ",
    ]) {
      expect(summary(text), text).toBe("Tamamı orjinal");
    }
  });

  it("yalnızca değişen yok denmişse boya bilinmediği için özet üretmez", () => {
    const d = parseDescriptionDamage("Kazası ve değişeni yoktur");
    expect(d.changeClean).toBe(true);
    expect(descriptionDamageSummary(d)).toBeUndefined();
  });
});

describe("parseDescriptionDamage — sayı ve parça", () => {
  it("adetleri okur, aralıkta büyüğü alır, yazım hatalarını tolere eder", () => {
    expect(summary("Araba 2 değişeen 1 boya olup 30 bin normal hasarı var")).toBe("2 değişen, 1 boyalı");
    expect(summary("LASTİKLERİ ORTA DERECEDE 3 4PARÇA BOYA 1DEGİŞEN VARDIR")).toBe("1 değişen, 4 boyalı");
    expect(summary("yanlarda 1 tam 2 parça lokal boyası mevcuttur, kesinlikle değişen yoktur")).toBe("1 boyalı, 2 lokal boyalı");
    expect(summary("HAVUZ HATASIZ ARAC KOMPLE BOYALI DEĞİŞEN 2 PARÇA")).toBe("Tamamı boyalı");
  });

  it("parça ve durumunu eşler", () => {
    const d = parseDescriptionDamage("Kaput boyalı, sağ ön çamurluk değişen. SOL ARKA ÇAMURLUK YARIM BOYALIDIR");
    expect(d.parts).toEqual(
      expect.arrayContaining([
        { name: "Motor Kaputu", state: "Boyanmış" },
        { name: "Sağ Ön Çamurluk", state: "Değişmiş" },
        { name: "Sol Arka Çamurluk", state: "Lokal Boyanmış" },
      ])
    );
    expect(descriptionDamageSummary(d)).toBe("1 değişen, 1 boyalı, 1 lokal boyalı");
  });

  it("'X haricinde boyasız' istisnasını işlem olarak sayar", () => {
    const d = parseDescriptionDamage("EKSPERTİZ: SAĞ ÖN KAPI VE SAĞ ÖN ÇAMURLUK DEĞİŞEN HARİCİ HATASIZ BOYASIZ");
    expect(d.parts.map((p) => p.name).sort()).toEqual(["Sağ Ön Kapı", "Sağ Ön Çamurluk"].sort());
    expect(descriptionDamageSummary(d)).toBe("2 değişen");
  });

  it("'değiştirilmiştir' fiilini yalnızca kaporta parçasıyla sayar", () => {
    expect(summary("ön tamponun bazı yerlerinde kırıklar olması nedeniyle ön tampon değiştirilmiştir")).toBe("1 değişen");
  });

  it("'ama / sadece' ile ayrılan cümleleri ayrı okur", () => {
    expect(summary("Değişen yok sadece kaput boyalı")).toBe("1 boyalı");
  });
});

describe("parseDescriptionDamage — tuzaklar", () => {
  it("bakım parçalarının değişimini hasar saymaz", () => {
    const d = parseDescriptionDamage("Yağ değişimi yapılmıştır, lastikler yeni değişti, aküsü değiştirilmiştir, kayış değişimi ve alt takım komple değişmiştir.");
    expect(hasDamageInfo(d)).toBe(false);
    expect(d.changed).toBe(0);
  });

  it("boyasız göçük onarımını, boya korumayı, jant boyasını, KM orijinalliğini temiz/boyalı saymaz", () => {
    for (const text of [
      "Park halindeyken sağ arka kapıda boyasız göçük düzeltme yapılmıştır",
      "Boya koruma ve seramik kaplama yapıldı, jantlar boyalı",
      "ARACIMIZIN KM'Sİ ORJİNALDİR",
      "Panoramik cam tavan, otomatik kapı, 5 kapı hatchback",
      "Fiyat ve kampanya koşulları değişebilir; günlük kullanıma bağlı olarak km değişebilir",
    ]) {
      const d = parseDescriptionDamage(text);
      expect(descriptionDamageSummary(d), text).toBeUndefined();
      expect(d.parts, text).toEqual([]);
    }
  });

  it("satıcı emin değilse hiçbir şey çıkarmaz", () => {
    expect(hasDamageInfo(parseDescriptionDamage("Benden önceki döneme ait boya ve değişen durumu hakkında kesin bilgim yoktur"))).toBe(false);
    expect(hasDamageInfo(parseDescriptionDamage("Alırken 1-2 parça boyalı aldık diye hatırlıyorum"))).toBe(false);
    expect(hasDamageInfo(parseDescriptionDamage("Değişen 2-3 parça çıkabilir"))).toBe(false);
  });

  it("'işaretli olanlar haricinde / bunun dışında temiz' beyanını aracın tamamı için temiz saymaz", () => {
    for (const text of [
      "Aracın ekspertiz raporu ilanda işaretli, harici hatasız boyasız",
      "Bu kazadan hasar kaydı bulunmaktadır. Bunun haricinde değişen ve boya yoktur",
      "İşaretlenen dışında araç boyasızdır",
      "Şablonda gösterilen haricinde boya değişen yok",
    ]) {
      const d = parseDescriptionDamage(text);
      expect(d.paintClean, text).toBe(false);
      expect(descriptionDamageSummary(d), text).toBeUndefined();
    }
  });

  it("'X hariç boyalı' cümlesinde istisna olan parçayı boyalı saymaz", () => {
    expect(parseDescriptionDamage("Tavan hariç boyalıdır").parts).toEqual([]);
  });

  it("gösterge panelini kaporta paneli saymaz", () => {
    expect(parseDescriptionDamage("Sanal gösterge paneli, önceki sahibinde değişen multimedya ekranı boyalı değil").parts).toEqual([]);
    expect(parseDescriptionDamage("Sağ arka panel boyalı").parts).toEqual([{ name: "Sağ Arka Panel", state: "Boyanmış" }]);
  });

  it("işlemli parçadan sonra gelen 'başka işlem yok', 'değişen yok' olumsuzluğunu parçaya uygulamaz", () => {
    const summary = (text: string) => descriptionDamageSummary(parseDescriptionDamage(text));
    expect(summary("Kaput lokal boyalı, başka işlem yok.")).toBe("1 lokal boyalı");
    expect(summary("Sol ön kapı boyalı değişen yok tramer yok")).toBe("1 boyalı");
    expect(summary("Sol ön kapı değişen sol ön çamurluk boyalı tramer: yok")).toBe("1 değişen, 1 boyalı");
    expect(summary("Sağ arka kapı sürtmeden dolayı lokal boyalı değişen parça yok")).toBe("1 lokal boyalı");
    expect(summary("Kaputu çatıdan buz düşmesi sebebiyle değişmiştir, büyük bir kazası yoktur")).toBe("1 değişen");
  });

  it("parça sayılan olumsuz listede ve doğrudan olumsuzlukta parçayı boyalı saymaz", () => {
    const summary = (text: string) => descriptionDamageSummary(parseDescriptionDamage(text));
    expect(summary("Kaporta, çamurluklar ve kapılar dahil hiçbir parçasında boya veya değişen yoktur")).toBeUndefined();
    expect(summary("Ekspertiz durumu boya: tamponlar dahil yok / değişen: yok")).toBeUndefined();
    expect(summary("Sol arka çamurlukta kuru çekiç var bir avuç, hasar boya değişen yok")).toBeUndefined();
    expect(summary("Tavanda boya atması olmayan model")).toBeUndefined();
    expect(parseDescriptionDamage("Kaput boya yok").parts).toEqual([]);
    expect(parseDescriptionDamage("Sağ çamurluk boyalı değil").parts).toEqual([]);
  });
});

describe("parseDescriptionDamage — tramer", () => {
  it("tutarı ve 'tramer yok' beyanını okur", () => {
    expect(parseDescriptionDamage("tramer toplam 5000 tl bakımları yapılmış").tramer).toBe(5000);
    expect(parseDescriptionDamage("Kazası yoktur 1 parça halinde 41 bin trameri var").tramer).toBe(41000);
    expect(parseDescriptionDamage("TRAMER : 7 BİN TL(PLASTİK AKSAM)").tramer).toBe(7000);
    expect(parseDescriptionDamage("Tramer kaydı: 12.500 TL").tramer).toBe(12500);
    expect(parseDescriptionDamage("HATASIZ BOYASIZ TRAMERSİZ").tramer).toBe(0);
    expect(parseDescriptionDamage("Tramer yok, hasar kaydı yoktur").tramer).toBe(0);
  });

  it("tramer sözcüğü yoksa fiyatı ya da kredi tablosunu tramer sanmaz", () => {
    expect(parseDescriptionDamage("Fiyat 1.250.000 TL, 200.000 TL peşinat 12 ay taksit").tramer).toBeUndefined();
    expect(parseDescriptionDamage("EKSPER RAPORU, TRAMER KAYDI, KM SORGUSU FOTOĞRAFLARDA VARDIR").tramer).toBeUndefined();
  });
});
