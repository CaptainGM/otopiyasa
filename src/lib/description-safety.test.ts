import { describe, expect, it } from "vitest";
import { IBAN_MASK, mentionsPrepayment, sanitizeListingDescription } from "./description-safety";

describe("açıklama temizleme", () => {
  it("boşluklu, bitişik ve düzensiz gruplu IBAN'ı maskeler, arkasındaki telefonu yutmaz", () => {
    expect(sanitizeListingDescription("IBAN: TR11 0000 1111 2222 3333 4444 55 banka adı Örnekbank")).toBe(
      `IBAN: ${IBAN_MASK} banka adı Örnekbank`
    );
    expect(sanitizeListingDescription("örnekbank tr110000111122223333444455 ( firma adı )")).toBe(`örnekbank ${IBAN_MASK} ( firma adı )`);
    expect(sanitizeListingDescription("TR22 0000 1111 2222 3333 444455 kapora yolladıktan sonra")).toBe(
      `${IBAN_MASK} kapora yolladıktan sonra`
    );
    expect(sanitizeListingDescription("TR33 0000 1111 2222 3333 4444 55 0500 000 00 00")).toBe(`${IBAN_MASK} 0500 000 00 00`);
    expect(sanitizeListingDescription("GEÇERLİDİR!ÖRNEKBANKTR440000111122223333444455")).toBe(`GEÇERLİDİR!ÖRNEKBANK ${IBAN_MASK}`);
  });

  it("plaka, model kodu ve fiyatı IBAN sanmaz", () => {
    const text = "TR plakalı, 2019 model, 1.250.000 TL, TRENDLINE paket";
    expect(sanitizeListingDescription(text)).toBe(text);
  });

  it("küfürlü sözcüğü yıldızlar, ekspertiz dilini olduğu gibi bırakır", () => {
    expect(sanitizeListingDescription("alıcı değilsen siktir git")).toBe("alıcı değilsen s***** git");
    const clean = "Sağ ön çamurluk değişiktir, ezik çizik sürtük yoktur.";
    expect(sanitizeListingDescription(clean)).toBe(clean);
  });

  it("kapora/ön ödeme/IBAN geçince uyarır, taksitli satıştaki peşinatta uyarmaz", () => {
    expect(mentionsPrepayment("Kapora atılmadan ayırma işlemi yapılmamaktadır")).toBe(true);
    expect(mentionsPrepayment("Ön ödeme ile aracı ayırabilirsiniz")).toBe(true);
    expect(mentionsPrepayment(`Hesap: ${IBAN_MASK}`)).toBe(true);
    expect(mentionsPrepayment("%30 peşinat ile 48 ay vadeli senetli satış imkanı")).toBe(false);
    expect(mentionsPrepayment("Boya yok, değişen yok, tramer kaydı yok.")).toBe(false);
  });
});
