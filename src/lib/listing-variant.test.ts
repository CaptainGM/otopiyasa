import { describe, expect, it } from "vitest";
import { listingVariantKey, slugifyVariant, variantLabel } from "./listing-variant";

describe("listingVariantKey", () => {
  it("arabam adresinden satıcı önekini atıp paket anahtarını okur", () => {
    expect(
      listingVariantKey({
        sourceSite: "arabam",
        listingUrl: "https://www.arabam.com/ilan/galeriden-satilik-fiat-egea-1-4-fire-easy/hatasiz-2020-egea/45193002",
      })
    ).toBe("fiat-egea-1-4-fire-easy");
    expect(
      listingVariantKey({
        sourceSite: "arabam",
        listingUrl: "https://www.arabam.com/ilan/sahibinden-satilik-bmw-1-serisi-116d-m-sport/bmw-116d/43161789",
      })
    ).toBe("bmw-1-serisi-116d-m-sport");
  });

  it("kurumsal kaynakların adres biçimlerini okur, ilan numarasını atar", () => {
    expect(listingVariantKey({ sourceSite: "dod", listingUrl: "https://dod.com.tr/arac-detay/fiat-egea-14-fire-95-hp-easy-260700283" })).toBe(
      "fiat-egea-14-fire-95-hp-easy"
    );
    expect(
      listingVariantKey({
        sourceSite: "otokoc",
        listingUrl: "https://www.otokocikinciel.com/ilan/vasita-sedan-ford-focus-ford-focus-15l-tdci-120ps-titanium-powershift-68222",
      })
    ).toBe("ford-focus-ford-focus-15l-tdci-120ps-titanium-powershift");
    expect(
      listingVariantKey({ sourceSite: "carvak", listingUrl: "https://carvak.com/tr/ikinci-el/renault-clio-10_tce_rs_line-hatchback-2020?id=541147" })
    ).toBe("renault-clio-10-tce-rs-line-hatchback");
    expect(
      listingVariantKey({
        sourceSite: "otoplus",
        listingUrl: "https://www.otoplus.com/hyundai/tucson/tucson-1.6-t-gdi-prime-plus-dct/sahibinden-2023-otomatik-573441",
      })
    ).toBe("hyundai-tucson-1-6-t-gdi-prime-plus-dct");
  });

  it("başlığı kaynağın model adı olan kaynaklarda başlıktan okur, yıl ve km'yi atar", () => {
    expect(listingVariantKey({ sourceSite: "vavacars", title: "Chery Omoda 5 SUV 1.6 T-GDI Comfort 2024 20.656 km" })).toBe(
      "chery-omoda-5-suv-1-6-t-gdi-comfort"
    );
    expect(listingVariantKey({ sourceSite: "otomerkezi", title: "Chery Tiggo 7 Pro Luxury" })).toBe("chery-tiggo-7-pro-luxury");
  });

  it("üye ilanında ve bilinmeyen kaynakta anahtar yok", () => {
    expect(listingVariantKey({ sourceSite: "user", title: "Seat Leon 2012" })).toBeNull();
    expect(listingVariantKey({ sourceSite: "arabam", listingUrl: "" })).toBeNull();
  });
});

describe("variantLabel", () => {
  it("marka ve model belirteçlerini atar, motor hacmini birleştirir", () => {
    expect(variantLabel("fiat-egea-1-4-fire-easy", "Fiat", "Egea")).toBe("1.4 Fire Easy");
    expect(variantLabel("hyundai-tucson-1-6-t-gdi-prime-plus-dct", "Hyundai", "TUCSON")).toBe("1.6 T GDI Prime Plus DCT");
    expect(variantLabel("ford-focus-ford-focus-15l-tdci-120ps-titanium-powershift", "Ford", "FOCUS")).toBe("15l Tdci 120ps Titanium Powershift");
  });

  it("paket belirteci kalmazsa null", () => {
    expect(variantLabel("fiat-egea", "Fiat", "Egea")).toBeNull();
    expect(variantLabel(null, "Fiat", "Egea")).toBeNull();
  });

  it("slugifyVariant Türkçe harfleri sadeleştirir", () => {
    expect(slugifyVariant("Şahin İçin Güç 1.6")).toBe("sahin-icin-guc-1-6");
  });
});
