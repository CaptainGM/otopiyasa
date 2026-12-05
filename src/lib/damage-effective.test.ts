import { describe, expect, it } from "vitest";
import { buildDescDamage, descDamageOutdated, effectivePaintChange } from "./damage-effective";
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
