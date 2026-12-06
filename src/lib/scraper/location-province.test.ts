import { describe, it, expect } from "vitest";
import { provinceFromLocation } from "./location-province";

describe("provinceFromLocation", () => {
  it("il adıyla başlayan şube metninden ili alır", () => {
    expect(provinceFromLocation("İSTANBUL MALTEPE MERKEZ")).toBe("İstanbul");
    expect(provinceFromLocation("ELAZIĞ")).toBe("Elazığ");
    expect(provinceFromLocation("Otomerkezi İzmir Şubesi")).toBe("İzmir");
    expect(provinceFromLocation("kahramanmaraş")).toBe("Kahramanmaraş");
  });

  it("yalnızca tek ile ait ilçe adı tek başına kalıyorsa ili verir", () => {
    expect(provinceFromLocation("SİLİVRİ")).toBe("İstanbul");
    expect(provinceFromLocation("Maltepe Şubesi")).toBe("İstanbul");
  });

  it("mahalle adı, birden çok ile ait ilçe ya da başka kelimelerle geçen ilçe adı için karar vermez", () => {
    expect(provinceFromLocation("OTOMERKEZİ GÜLSUYU")).toBeNull();
    expect(provinceFromLocation("Merkez")).toBeNull();
    expect(provinceFromLocation("Otomerkezi Merkez")).toBeNull();
    // Kale hem Denizli hem Malatya ilçesi.
    expect(provinceFromLocation("Kale")).toBeNull();
    // "Selim" Kars ilçesi ama burada kişi adı: başka kelimeyle birlikte kabul edilmez.
    expect(provinceFromLocation("Selim Otomotiv")).toBeNull();
    expect(provinceFromLocation("")).toBeNull();
    expect(provinceFromLocation(undefined)).toBeNull();
  });
});
