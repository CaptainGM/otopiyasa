import { describe, it, expect } from "vitest";
import { isCloudflareChallenge, isCloudflareHardBlock, isHeavyArabamRequest, isListingGone, normalizeArabamGallery } from "./browser-scrape";

describe("isListingGone", () => {
  it("detects search redirect URLs as gone", () => {
    expect(isListingGone("<html>...</html>", "https://www.arabam.com/ikinci-el")).toBe(true);
    expect(isListingGone("<html>...</html>", "https://www.arabam.com/ikinci-el/otomobil")).toBe(true);
    expect(isListingGone("<html>...</html>", "https://www.arabam.com/ikinci-el?searchText=bmw")).toBe(true);
    expect(isListingGone("<html>...</html>", "https://www.arabam.com/ilan/ford-fiesta/123456")).toBe(false);
    // Kaldırılan ilan model kategorisine yönlenir (canlı sitede ölçüldü)
    expect(isListingGone("<html>...</html>", "https://www.arabam.com/ikinci-el/otomobil/peugeot-206-1-4-fever")).toBe(true);
  });

  it("does not treat a redirect to the home page as proof of removal", () => {
    // Bot/bölge filtresi de ana sayfaya yönlendirir; bu ilanı öldürmemeli.
    expect(isListingGone("<html>...</html>", "https://www.arabam.com/")).toBe(false);
    expect(isListingGone("<html>...</html>", "https://tr.vava.cars/")).toBe(false);
  });

  it("keeps a parsed live listing even when its HTML contains a generic removal phrase", () => {
    const liveCar = `<script type="application/ld+json">${JSON.stringify({
      "@type": "Car",
      brand: "Porsche",
      model: "911 GT3 RS",
      name: "Porsche 911 GT3 RS",
      productionDate: 2024,
      offers: { price: 60000000 },
    })}</script><footer>Aradığınız ilan bulunamamıştır</footer>`;
    expect(isListingGone(liveCar, "https://www.arabam.com/ilan/porsche-911/12345678")).toBe(false);
  });
});

describe("isCloudflareChallenge", () => {
  it("recognises the Cloudflare interstitial", () => {
    expect(isCloudflareChallenge('<!DOCTYPE html><html><head><title>Just a moment...</title>')).toBe(true);
    expect(isCloudflareChallenge('<script src="https://challenges.cloudflare.com/turnstile"></script>')).toBe(true);
    expect(isCloudflareChallenge("<html><head><title>Sahibinden BMW 3 Serisi</title></head></html>")).toBe(false);
    expect(isCloudflareChallenge("")).toBe(false);
  });

  it("detects error text in HTML as gone", () => {
    expect(isListingGone("<div>Böyle bir ilan bulunamadı</div>")).toBe(true);
    expect(isListingGone("<div>İlan yayından kaldırılmıştır</div>")).toBe(true);
    expect(isListingGone("<div>Aradığınız ilan bulunamamıştır</div>")).toBe(true);
    expect(isListingGone("<div>Sahibinden 2022 Ford Focus Sahibinden Satılık</div>")).toBe(false);
  });
});

describe("normalizeArabamGallery", () => {
  const photo = (uuid: string, size: string, id = "42188516") =>
    `https://arbstorage.mncdn.com/ilanfotograflari/2026/07/19/${id}/${uuid}_image_for_silan_${id}_${size}.jpg`;

  it("keeps one entry per photo even when the page lists several sizes", () => {
    const out = normalizeArabamGallery(
      [photo("a", "120x90"), photo("a", "800x600"), photo("b", "800x600"), photo("a", "1920x1080"), photo("b", "580x435")],
      "42188516"
    );
    expect(out).toEqual([photo("a", "1920x1080"), photo("b", "1920x1080")]);
  });

  it("drops photos of other listings, placeholders and escaped leftovers", () => {
    const out = normalizeArabamGallery(
      [
        photo("a", "800x600"),
        photo("z", "800x600", "40000001"),
        "https://arbimg1.mncdn.com/ilanfotograflari/noImage/01/01/1/noimage5_120x90.jpg",
        photo("b", "120x90") + "\'",
        photo("a", "{0}"),
        photo("c", "{0}"),
      ],
      "42188516"
    );
    // Şablon adresi ("_{0}") boyutla tamamlanır; aynı fotoğrafın gerçek adresi varsa tekilleşir.
    expect(out).toEqual([photo("a", "1920x1080"), photo("b", "1920x1080"), photo("c", "1920x1080")]);
  });

  it("falls back to every photo when none carries the listing number", () => {
    expect(normalizeArabamGallery([photo("a", "800x600", "1")], "42188516")).toEqual([photo("a", "1920x1080", "1")]);
  });
});

describe("parseArabamDetailHtml etiket yazımı", () => {
  const page = (labels: { vites: string; yakit: string; kasa: string }) => `<html><body>
    <script type="application/ld+json">${JSON.stringify({
      "@type": "Car",
      brand: "Seat",
      model: "1.6 TDI Ecomotive Xcellence",
      name: "Seat Ateca 1.6 TDI Xcellence | Arabam",
      vehicleTransmission: "Otomatik",
      color: "Beyaz",
      productionDate: 2020,
      mileageFromOdometer: { value: 101000 },
      offers: { price: 1325000 },
    })}</script>
    <div class="property-item">${labels.vites}</div>
    <div class="property-item">${labels.yakit}</div>
    <div class="property-item">${labels.kasa}</div>
    <div class="property-item">Renk Beyaz</div>
    <div class="property-item">Çekiş Önden Çekiş</div>
  </body></html>`;

  it("sitenin güncel küçük harfli etiketlerini (Vites tipi / Kasa tipi) okur", async () => {
    const { parseArabamDetailHtml } = await import("./browser-scrape");
    const listing = parseArabamDetailHtml(
      page({ vites: "Vites tipi Otomatik", yakit: "Yakıt tipi Dizel", kasa: "Kasa tipi SUV" }),
      "https://www.arabam.com/ilan/seat-ateca/41921782"
    );
    expect(listing?.features.transmission).toBe("Otomatik");
    expect(listing?.features.fuelType).toBe("Dizel");
    expect(listing?.features.bodyType).toBe("SUV");
    expect(listing?.confirmedFeatures).toEqual(expect.arrayContaining(["transmission", "fuelType", "bodyType", "color"]));
  });

  it("eski büyük harfli etiketleri de okur", async () => {
    const { parseArabamDetailHtml } = await import("./browser-scrape");
    const listing = parseArabamDetailHtml(
      page({ vites: "Vites Tipi Otomatik", yakit: "Yakıt Tipi Dizel", kasa: "Kasa Tipi Sedan" }),
      "https://www.arabam.com/ilan/seat-ateca/41921782"
    );
    expect(listing?.features.bodyType).toBe("Sedan");
    expect(listing?.confirmedFeatures).toContain("bodyType");
  });

  it("sayfada yazmayan yakıt/kasa tahmin sayılır, doğrulanmış işaretlenmez", async () => {
    const { parseArabamDetailHtml } = await import("./browser-scrape");
    const listing = parseArabamDetailHtml(
      "<html><body><script type=\"application/ld+json\">" +
        JSON.stringify({ "@type": "Car", brand: "Seat", model: "Ateca", name: "Seat Ateca", offers: { price: 1000000 } }) +
        "</script></body></html>",
      "https://www.arabam.com/ilan/seat-ateca/41921782"
    );
    expect(listing?.confirmedFeatures).not.toContain("bodyType");
    expect(listing?.confirmedFeatures).not.toContain("fuelType");
  });

  const withNote = (note: string) =>
    "<html><body><script type=\"application/ld+json\">" +
    JSON.stringify({ "@type": "Car", brand: "Seat", model: "Ateca", name: "Seat Ateca", offers: { price: 1000000 } }) +
    `</script><div id="tab-description"><h5>Açıklama</h5><p>${note}</p></div></body></html>`;

  it("kısa ama gerçek satıcı notunu açıklama olarak alır, boş notta yer tutucu yazar", async () => {
    const { parseArabamDetailHtml } = await import("./browser-scrape");
    const url = "https://www.arabam.com/ilan/seat-ateca/41921782";
    const short = parseArabamDetailHtml(withNote("Temiz araç"), url);
    expect(short?.description).toBe("Temiz araç");
    expect(short?.descriptionVerified).toBe(true);
    const empty = parseArabamDetailHtml(withNote(" - "), url);
    expect(empty?.description).toMatch(/ - Arabam ilanı$/);
    expect(empty?.descriptionVerified).toBe(false);
  });
});

describe("Arabam engel ve ağır istek filtresi", () => {
  it("sert IP engelini ayırt eder; JS sınaması ve normal sayfa engel değildir", () => {
    expect(isCloudflareHardBlock("<html><head><title>Attention Required! | Cloudflare</title></head></html>")).toBe(true);
    expect(isCloudflareHardBlock("<html><head><title>Just a moment...</title></head></html>")).toBe(false);
    expect(isCloudflareHardBlock("<html><head><title>BMW 3 Serisi | Arabam</title></head></html>")).toBe(false);
    expect(isCloudflareHardBlock("")).toBe(false);
  });

  it("Arabam sayfasında görsel, medya ve yazı tipini keser; betik ve stil dosyalarına dokunmaz", () => {
    const page = "https://www.arabam.com/ilan/bmw-3-serisi/41921782";
    const photo = "https://arbstorage.mncdn.com/ilanfotograflari/2026/07/19/1/a_image_for_silan_1_800x600.jpg";
    expect(isHeavyArabamRequest(photo, "image", page)).toBe(true);
    expect(isHeavyArabamRequest("https://www.arabam.com/font/x.woff2", "font", page)).toBe(true);
    expect(isHeavyArabamRequest("https://www.arabam.com/static/app.js", "script", page)).toBe(false);
    expect(isHeavyArabamRequest("https://www.arabam.com/static/app.css", "stylesheet", page)).toBe(false);
  });

  it("Arabam dışındaki sayfalara ve belgelere dokunmaz", () => {
    expect(isHeavyArabamRequest("https://cdn.example.com/a.jpg", "image", "https://www.sahibinden.com/ilan/1")).toBe(false);
    expect(isHeavyArabamRequest("https://www.arabam.com/ikinci-el", "document", "https://www.arabam.com/ikinci-el")).toBe(false);
  });
});

describe("isNonCarArabamPage", () => {
  const crumb = (...paths: string[]) =>
    `<script type="application/ld+json">{"@type": "BreadcrumbList", "itemListElement": [` +
    `{"@type":"ListItem","position":1,"item":{"@id":"https://www.arabam.com/","name":"Anasayfa"}},` +
    `{"@type":"ListItem","position":2,"item":{"@id":"https://www.arabam.com/ikinci-el","name":"İkinci El"}}` +
    paths.map((p, i) => `,{"@type":"ListItem","position":${i + 3},"item":{"@id":"https://www.arabam.com/ikinci-el/${p}","name":"x"}}`).join("") +
    `]}</script>`;

  it("ATV, deniz aracı ve hat-plaka ilanlarını kapsam dışı sayar", async () => {
    const { isNonCarArabamPage, parseArabamDetailHtml } = await import("./browser-scrape");
    expect(isNonCarArabamPage(crumb("atv", "atv/polaris"))).toBe(true);
    expect(isNonCarArabamPage(crumb("deniz-araclari"))).toBe(true);
    expect(isNonCarArabamPage(crumb("ticari-araclar", "ticari-araclar-hat-plaka"))).toBe(true);
    const ld = (brand: string) => '<script type="application/ld+json">' + JSON.stringify({ "@type": "Car", brand, name: brand, offers: { price: 195000 } }) + "</script>";
    expect(parseArabamDetailHtml(crumb("atv") + ld("Polaris"), "https://www.arabam.com/ilan/x/44612422")).toBeNull();
    // Motosiklet kapsamdadır; kategori ilanla birlikte saklanır.
    expect(parseArabamDetailHtml(crumb("motosiklet", "motosiklet/yamaha") + ld("Yamaha"), "https://www.arabam.com/ilan/x/44612422")?.sourceCategory).toBe("motosiklet");
  });

  it("otomobil, SUV, panelvan, motosiklet, ticari ve karavanı kapsamda sayar", async () => {
    const { isNonCarArabamPage } = await import("./browser-scrape");
    expect(isNonCarArabamPage(crumb("otomobil", "otomobil/renault"))).toBe(false);
    expect(isNonCarArabamPage(crumb("arazi-suv-pick-up", "arazi-suv-pick-up/dacia-duster"))).toBe(false);
    expect(isNonCarArabamPage(crumb("minivan-panelvan", "minivan-panelvan/fiat-doblo"))).toBe(false);
    expect(isNonCarArabamPage(crumb("motosiklet", "motosiklet/yamaha"))).toBe(false);
    expect(isNonCarArabamPage(crumb("ticari-araclar", "ticari-araclar-kamyon-kamyonet"))).toBe(false);
    expect(isNonCarArabamPage(crumb("karavan", "karavan-motokaravan"))).toBe(false);
    expect(isNonCarArabamPage("<html></html>")).toBe(false);
  });
});
