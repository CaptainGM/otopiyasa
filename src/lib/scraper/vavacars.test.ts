import { describe, expect, it } from "vitest";
import { parseDamageReport } from "@/lib/damage-report";
import { derivePainted } from "@/lib/price-prediction";
import { vavaPaintChange } from "./vavacars";

describe("vavaPaintChange", () => {
  it("kaynağın boya/değişen alanlarını sitedeki sözlüğe çevirir", () => {
    expect(vavaPaintChange({ isRepainted: false, isReplaced: false })).toBe("Boya/değişen yok");
    expect(vavaPaintChange({ isRepainted: true, isReplaced: false })).toBe("Boyalı parça var");
    expect(vavaPaintChange({ isRepainted: false, isReplaced: true })).toBe("Değişen parça var");
    expect(vavaPaintChange({ isRepainted: true, isReplaced: true })).toBe("Boyalı ve değişen parça var");
  });

  it("alanlar yoksa bilgi uydurmaz", () => {
    expect(vavaPaintChange({})).toBeUndefined();
  });

  it("üretilen metinler fiyat ve rapor tarafında doğru sınıflanır", () => {
    const clean = vavaPaintChange({ isRepainted: false, isReplaced: false });
    expect(parseDamageReport(clean).level).toBe("original");
    expect(derivePainted(clean)).toBe(0);
    for (const worked of [
      vavaPaintChange({ isRepainted: true, isReplaced: false }),
      vavaPaintChange({ isRepainted: false, isReplaced: true }),
      vavaPaintChange({ isRepainted: true, isReplaced: true }),
    ]) {
      expect(parseDamageReport(worked).allOriginal, worked).toBe(false);
      expect(parseDamageReport(worked).unknown, worked).toBe(false);
      expect(derivePainted(worked), worked).toBe(1);
    }
  });
});
