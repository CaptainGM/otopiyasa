import { describe, expect, it } from "vitest";
import { addDescDamageToUpdate, buildDescDamage, damageClassOf, descDamageOutdated, effectiveDamageParts, effectivePaintChange, heavyDamageRecord, listingCondition } from "./damage-effective";
import { DESC_DAMAGE_VERSION } from "./description-damage";

describe("effectivePaintChange", () => {
  const desc = (summary: string) => ({ v: DESC_DAMAGE_VERSION, summary });

  it("kaynak bilgi vermiyorsa açıklamadaki özeti kullanır", () => {
    expect(effectivePaintChange({ paintChange: "Belirtilmemiş", descDamage: desc("1 değişen, 2 boyalı") })).toEqual({
      paintChange: "1 değişen, 2 boyalı",
      fromDescription: true,
    });
    expect(effectivePaintChange({ paintChange: "", descDamage: desc("Tamamı orjinal") }).fromDescription).toBe(true);
  });

  it("işaretlenmemiş 'Tamamı orjinal' şemayı açıklamadaki işlem geçersiz kılar, temiz açıklama kılmaz", () => {
    expect(effectivePaintChange({ paintChange: "Tamamı orjinal", descDamage: desc("2 boyalı, 1 lokal boyalı") })).toEqual({
      paintChange: "2 boyalı, 1 lokal boyalı",
      fromDescription: true,
    });
    expect(effectivePaintChange({ paintChange: "Tamamı orjinal", descDamage: desc("Tamamı orjinal") })).toEqual({
      paintChange: "Tamamı orjinal",
      fromDescription: false,
    });
  });

  it("kaynak işlem bildiriyorsa kaynak kazanır", () => {
    expect(effectivePaintChange({ paintChange: "3 boyalı", descDamage: desc("Tamamı orjinal") })).toEqual({ paintChange: "3 boyalı", fromDescription: false });
  });

  it("açıklama özeti yoksa kaynağı olduğu gibi döndürür", () => {
    expect(effectivePaintChange({ paintChange: "Belirtilmemiş" })).toEqual({ paintChange: "Belirtilmemiş", fromDescription: false });
    expect(effectivePaintChange({ paintChange: undefined, descDamage: { v: DESC_DAMAGE_VERSION } })).toEqual({ paintChange: undefined, fromDescription: false });
  });
});

describe("buildDescDamage", () => {
  it("özeti, tramer tutarını ve kısa kanıtı yazar", () => {
    const record = buildDescDamage("Sağ ön çamurluk boyalı. Tramer 7 bin TL.");
    expect(record).toMatchObject({ v: DESC_DAMAGE_VERSION, summary: "1 boyalı", tramer: 7000 });
    expect(record.evidence?.length).toBeGreaterThan(0);
  });

  it("bilgi yoksa yalnızca sürümü yazar", () => {
    expect(buildDescDamage("Bakımları yeni yapıldı, lastikler yeni.")).toEqual({ v: DESC_DAMAGE_VERSION });
  });

  it("eski sürümle hesaplanan kaydı yeniden hesaplatır", () => {
    expect(descDamageOutdated(undefined)).toBe(true);
    expect(descDamageOutdated({ v: DESC_DAMAGE_VERSION - 1 })).toBe(true);
    expect(descDamageOutdated({ v: DESC_DAMAGE_VERSION })).toBe(false);
  });
});

describe("addDescDamageToUpdate", () => {
  it("açıklamayı yazan güncellemeye özeti ekler ve adil değeri yeniden hesaplatır", () => {
    const update: Record<string, any> = { $set: { description: "Sol ön kapı değişen, kaput boyalı.", detailCheckedAt: new Date() }, $unset: { detailCheckFailedAt: 1 } };
    addDescDamageToUpdate(update);
    expect(update.$set.descDamage).toMatchObject({ v: DESC_DAMAGE_VERSION, summary: "1 değişen, 1 boyalı" });
    expect(update.$unset).toEqual({ detailCheckFailedAt: 1, "market.fairAt": 1 });
  });

  it("$set'siz düz güncellemede de özeti ekler", () => {
    const update: Record<string, any> = { description: "Tamamı orijinal, boyasız değişensiz." };
    addDescDamageToUpdate(update);
    expect(update.descDamage).toMatchObject({ v: DESC_DAMAGE_VERSION, summary: "Tamamı orjinal" });
  });

  it("açıklama yazmayan ya da özeti kendisi veren güncellemeye dokunmaz", () => {
    const priceOnly: Record<string, any> = { $set: { price: 1_000_000 } };
    addDescDamageToUpdate(priceOnly);
    expect(priceOnly).toEqual({ $set: { price: 1_000_000 } });
    const explicit: Record<string, any> = { $set: { description: "Kaput boyalı.", descDamage: { v: DESC_DAMAGE_VERSION } } };
    addDescDamageToUpdate(explicit);
    expect(explicit).toEqual({ $set: { description: "Kaput boyalı.", descDamage: { v: DESC_DAMAGE_VERSION } } });
    addDescDamageToUpdate(null);
  });
});

describe("heavyDamageRecord / listingCondition", () => {
  it("Arabam ve üye ilanında hasar işareti ağır hasardır", () => {
    expect(heavyDamageRecord({ damageFlag: true, sourceSite: "arabam" })).toBe(true);
    expect(heavyDamageRecord({ damageFlag: true, sourceSite: "user" })).toBe(true);
    expect(heavyDamageRecord({ damageFlag: true })).toBe(true);
    expect(listingCondition({ damageFlag: true, sourceSite: "arabam", paintChange: "Tamamı orjinal" })).toBe("damaged");
  });

  it("kurumsal kaynakların tramer işareti ağır hasar sayılmaz; durum ekspertizden gelir", () => {
    for (const sourceSite of ["carvak", "otomerkezi", "otokoc", "vavacars"]) {
      expect(heavyDamageRecord({ damageFlag: true, sourceSite })).toBe(false);
      expect(listingCondition({ damageFlag: true, sourceSite, paintChange: "2 boyalı" })).toBe("painted");
      expect(listingCondition({ damageFlag: true, sourceSite, paintChange: "Tamamı orjinal" })).toBe("clean");
    }
  });

  it("işaret yoksa hiçbir kaynakta ağır hasar yok", () => {
    expect(heavyDamageRecord({ damageFlag: false, sourceSite: "arabam" })).toBe(false);
    expect(heavyDamageRecord({ sourceSite: "carvak" })).toBe(false);
  });
});

describe("damageClassOf (fiyat skalası hasar sınıfı)", () => {
  it("boya/değişen puanına göre temiz, hafif, orta, ağır; ağır hasar kaydı ayrı", () => {
    expect(damageClassOf({ paintChange: "Tamamı orjinal" })).toBe("temiz");
    expect(damageClassOf({ paintChange: "1 lokal boyalı" })).toBe("hafif");
    expect(damageClassOf({ paintChange: "1 değişen, 1 boyalı" })).toBe("orta");
    expect(damageClassOf({ paintChange: "4 değişen" })).toBe("agir");
    expect(damageClassOf({ paintChange: "Tamamı orjinal", damageFlag: true, sourceSite: "arabam" })).toBe("kayitli");
  });

  it("bilgi yoksa ya da adet yazılmamışsa bilinmiyor (null)", () => {
    expect(damageClassOf({})).toBeNull();
    expect(damageClassOf({ paintChange: "Boyalı / değişen parça var" })).toBeNull();
  });
});

describe("effectiveDamageParts", () => {
  it("kaynak şeması işaretliyse o kullanılır", () => {
    const view = effectiveDamageParts({
      paintChange: "1 değişen",
      damageParts: [{ name: "Tavan", state: "Değişmiş" }],
      description: "Kaput boyalı.",
    });
    expect(view).toEqual({ parts: [{ name: "Tavan", state: "Değişmiş" }], fromDescription: false });
  });

  it("kaynak şeması boşsa parça adları açıklamadan okunur", () => {
    const view = effectiveDamageParts({ paintChange: "1 değişen, 1 boyalı", damageParts: [], description: "Kaput değişen, sol ön kapı boyalı." });
    expect(view.fromDescription).toBe(true);
    expect(view.parts).toEqual([
      { name: "Motor Kaputu", state: "Değişmiş" },
      { name: "Sol Ön Kapı", state: "Boyanmış" },
    ]);
  });

  it("açıklama ilandaki adetten fazla işlemli parça sayıyorsa kullanılmaz", () => {
    const view = effectiveDamageParts({ paintChange: "1 boyalı", damageParts: [], description: "Kaput, tavan ve sol ön kapı boyalı." });
    expect(view).toEqual({ parts: [], fromDescription: false });
  });
});
