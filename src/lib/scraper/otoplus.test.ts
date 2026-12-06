import { describe, it, expect } from "vitest";
import { otoplusListCities } from "./otoplus";

describe("otoplusListCities", () => {
  const page = (sales: unknown[]) => {
    const rsc = `5:${JSON.stringify(["$", "$L9", null, { filters: { brands: [] }, sales: { total: sales.length, sales } }])}`;
    return `<html><script type="application/ld+json">{}</script><script>self.__next_f.push(${JSON.stringify([1, rsc])})</script></html>`;
  };

  it("liste kaydındaki ilan → il eşlemesini okur (ilan adresindeki sabit 'istanbul' kullanılmaz)", () => {
    const cities = otoplusListCities(
      page([
        { id: 584756, resource: "x/y/sahibinden-2024-otomatik-dizel-29601km-ekspertizli-istanbul-2475000tl-584756", city: "İzmir" },
        { id: 587498, city: "Ankara" },
        { id: 587499, city: "" },
        { id: 587500, city: "Merkez" },
      ])
    );
    expect(cities.get("584756")).toBe("İzmir");
    expect(cities.get("587498")).toBe("Ankara");
    expect(cities.has("587499")).toBe(false);
    expect(cities.has("587500")).toBe(false);
  });

  it("gömülü veri yoksa boş döner", () => {
    expect(otoplusListCities("<html></html>").size).toBe(0);
  });
});
