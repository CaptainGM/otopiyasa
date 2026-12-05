import { describe, expect, it } from "vitest";
import { EMAIL_MASK, IBAN_MASK, LINK_MASK, PHONE_MASK, mentionsPrepayment, sanitizeListingDescription } from "./description-safety";

describe("açıklama temizleme", () => {
  it("boşluklu, bitişik ve düzensiz gruplu IBAN'ı maskeler, arkasındaki telefonu yutmaz", () => {
    expect(sanitizeListingDescription("IBAN: TR11 0000 1111 2222 3333 4444 55 banka adı Örnekbank")).toBe(
      `IBAN: ${IBAN_MASK} banka adı Örnekbank`
    );
    expect(sanitizeListingDescription("örnekbank tr110000111122223333444455 ( firma adı )")).toBe(`örnekbank ${IBAN_MASK} ( firma adı )`);
    expect(sanitizeListingDescription("TR22 0000 1111 2222 3333 444455 kapora yolladıktan sonra")).toBe(
      `${IBAN_MASK} kapora yolladıktan sonra`
    );
    expect(sanitizeListingDescription("TR33 0000 1111 2222 3333 4444 55 0500 000 00 00")).toBe(`${IBAN_MASK} ${PHONE_MASK}`);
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

  it("telefon numarasını her yaygın yazımda maskeler", () => {
    for (const phone of [
      "0500 000 00 00", "05000000000", "0 500 000 00 00", "0 (500) 000 00 00", "0(500)000 00 00", "(0500) 000 00 00",
      "+90 500 000 00 00", "+90 (500) 000 00 00", "0090 500 000 00 00", "0500-000-00-00", "0500.000.00.00", "0500 000 0000",
      "0500 0000000", "555 000 00 00", "5550000000", "0212 000 00 00", "(0212) 000 00 00", "0850 000 00 00", "444 0 000", "444 00 00",
    ]) {
      expect(sanitizeListingDescription(`Bilgi için ${phone} arayınız.`), phone).toBe(`Bilgi için ${PHONE_MASK} arayınız.`);
    }
    expect(sanitizeListingDescription("İRTİBAT NO :0212 000 00 00 ŞUBE:2")).toBe(`İRTİBAT NO :${PHONE_MASK} ŞUBE:2`);
    expect(sanitizeListingDescription("aramanız yeterli05000000000")).toBe(`aramanız yeterli ${PHONE_MASK}`);
    expect(sanitizeListingDescription("Ahmet Bey - 0500 000 00 00 / 0500 000 00 01")).toBe(`Ahmet Bey - ${PHONE_MASK} / ${PHONE_MASK}`);
    expect(sanitizeListingDescription("TEL : (0) 212 000 00 00 GSM : (0) 500 000 00 00")).toBe(`TEL : ${PHONE_MASK} GSM : ${PHONE_MASK}`);
    expect(sanitizeListingDescription("Ayşe Hanım 0500 000 00 00- 212 000 00 00")).toBe(`Ayşe Hanım ${PHONE_MASK}- ${PHONE_MASK}`);
  });

  it("fiyat, km, tarih, kredi tablosu ve belge numarasını telefon sanmaz", () => {
    for (const text of [
      "2019 model 120.000 km, 1.250.000 TL",
      "2010 120.000 km'de bakım yapıldı",
      "muayene 07.06.2028 tarihine kadar",
      "kredi: 200.000 12 22.341,38 ₺ 300.000 12 33.512,06 ₺",
      "530.000 12 34 ay vade",
      "212 000 00 00",
      "444.000 TL'ye, 1.444.000 TL'ye",
      "YETKİ BELGE NO: 1234567 8901",
      "Şasi: WVWZZZ1KZ8W000000, motor 1598 cc, 2.0 TDI 150 hp",
    ]) {
      expect(sanitizeListingDescription(text), text).toBe(text);
    }
  });

  it("bağlantı, alan adı, e-posta ve sosyal medya hesabını maskeler", () => {
    expect(sanitizeListingDescription("DİĞER İLANLARIMIZ İÇİN https://ornek.example/galeri/x-oto/")).toBe(`DİĞER İLANLARIMIZ İÇİN ${LINK_MASK}`);
    expect(sanitizeListingDescription("web: www.ornekoto.com adresinde")).toBe(`web: ${LINK_MASK} adresinde`);
    expect(sanitizeListingDescription("Diğer araçlarımız için; ornekotomotiv.com.tr")).toBe(`Diğer araçlarımız için; ${LINK_MASK}`);
    expect(sanitizeListingDescription("FİRMAMIZIN ORNEK.COM SAYFASI")).toBe(`FİRMAMIZIN ${LINK_MASK} SAYFASI`);
    expect(sanitizeListingDescription("e-posta: satis@ornekoto.com")).toBe(`e-posta: ${EMAIL_MASK}`);
    expect(sanitizeListingDescription("instagram: @ornek_otomotiv takip edin")).toBe(`instagram: ${LINK_MASK} takip edin`);
  });

  it("bitişik cümleyi, teknik değeri ve madde imini bağlantı sanmaz", () => {
    for (const text of [
      "Yerden Yükseklik: 140 mm.Net Ağırlık: 1300 kg",
      "Vizesi yapılalı bir ay oldu.Biz aile aracı olarak kullandık",
      "320 Nm @6500rpm, 150 hp @5500rpm",
      "PAZARLIKSIZ@MAX PAKET @PPF KAPLAMA @Ses sistemi tatmin edici",
    ]) {
      expect(sanitizeListingDescription(text), text).toBe(text);
    }
  });

  it("küfrü bağlamına göre yıldızlar: araç dilindeki sözcüğe dokunmaz", () => {
    expect(sanitizeListingDescription("1.6 piç motor, alıcı değilsen siktir git")).toBe("1.6 piç motor, alıcı değilsen s***** git");
    expect(sanitizeListingDescription("salak saçma fiyatlar, amk")).toBe("salak saçma fiyatlar, a**");
    const car = "Kaput yamuk, sağ arka jantta sürtük var, PADDLE SHİT F1";
    expect(sanitizeListingDescription(car)).toBe(car);
  });

  it("kapora/ön ödeme/IBAN geçince uyarır, taksitli satıştaki peşinatta uyarmaz", () => {
    expect(mentionsPrepayment("Kapora atılmadan ayırma işlemi yapılmamaktadır")).toBe(true);
    expect(mentionsPrepayment("Ön ödeme ile aracı ayırabilirsiniz")).toBe(true);
    expect(mentionsPrepayment(`Hesap: ${IBAN_MASK}`)).toBe(true);
    expect(mentionsPrepayment("%30 peşinat ile 48 ay vadeli senetli satış imkanı")).toBe(false);
    expect(mentionsPrepayment("Boya yok, değişen yok, tramer kaydı yok.")).toBe(false);
  });
});
