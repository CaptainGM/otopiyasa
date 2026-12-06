import { describe, expect, it } from "vitest";
import { groupVariants } from "./model-variants";

const arabam = (slug: string) => ({ sourceSite: "arabam", listingUrl: `https://www.arabam.com/ilan/galeriden-satilik-${slug}/temiz/1`, title: "" });

describe("groupVariants", () => {
  it("paketleri ilan sayısına göre sıralar, tek ilanlık paketi göstermez", () => {
    const docs = [
      ...Array.from({ length: 5 }, () => arabam("fiat-egea-1-4-fire-easy")),
      ...Array.from({ length: 3 }, () => arabam("fiat-egea-1-6-multijet-lounge")),
      arabam("fiat-egea-1-3-multijet-urban"),
      { sourceSite: "user", listingUrl: "", title: "Egea" },
    ];
    expect(groupVariants(docs, "Fiat", "Egea")).toEqual([
      { key: "fiat-egea-1-4-fire-easy", label: "1.4 Fire Easy", count: 5 },
      { key: "fiat-egea-1-6-multijet-lounge", label: "1.6 Multijet Lounge", count: 3 },
    ]);
  });

  it("aynı görünen adlı anahtarlardan en çok ilanı olan seçilir", () => {
    const docs = [
      // Kurumsal kaynak adı tekrarlıyor ("fiat-egea-fiat-egea-..."): anahtar farklı, görünen ad aynı.
      ...Array.from({ length: 2 }, () => ({ sourceSite: "otokoc", listingUrl: "https://www.otokoc.com.tr/ilan/vasita-sedan-fiat-egea-fiat-egea-1-4-fire-easy-123", title: "" })),
      ...Array.from({ length: 4 }, () => arabam("fiat-egea-1-4-fire-easy")),
    ];
    const options = groupVariants(docs, "Fiat", "Egea");
    expect(options).toEqual([{ key: "fiat-egea-1-4-fire-easy", label: "1.4 Fire Easy", count: 4 }]);
  });
});
