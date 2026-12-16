import { describe, expect, it } from "vitest";
import { CAR_PANELS } from "./car-panels";
import { INITIAL_PARTS, REGIONS } from "./car-parts-layout";

describe("araç parça şablonu verisi", () => {
  it("her parçanın bir etiketi, her etiketin bir parçası ve çizimde karşılığı var", () => {
    expect(REGIONS.map((r) => r.id).sort()).toEqual(INITIAL_PARTS.map((p) => p.id).sort());
    for (const region of REGIONS) expect(CAR_PANELS.some((p) => p.id === region.id), region.id).toBe(true);
  });

  it("aynı sütundaki yan etiketler dar ekranda üst üste binmeyecek kadar uzak (en az ~62 birim)", () => {
    for (const side of ["left", "right"] as const) {
      const rows = REGIONS.filter((r) => r.label.side === side)
        .map((r) => r.label.y)
        .sort((a, b) => a - b);
      for (let i = 1; i < rows.length; i++) expect(rows[i] - rows[i - 1], `${side} sütunu ${rows[i - 1]}→${rows[i]}`).toBeGreaterThanOrEqual(62);
    }
  });

  it("etiketler çizim alanının içinde kalır", () => {
    for (const region of REGIONS) {
      expect(region.label.y).toBeGreaterThan(0);
      expect(region.label.y).toBeLessThan(420);
    }
  });
});
