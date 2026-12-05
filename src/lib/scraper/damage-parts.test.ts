import { describe, expect, it } from "vitest";
import { extractArabamDamageParts } from "@/lib/scraper/browser-scrape";

/**
 * Girdiler gerçek Arabam detay sayfasından alındı (canlı fetch ile
 * doğrulandı): her parça bir <path> ve durumu `uib-tooltip` özniteliğinde,
 * adı da <title> içinde duruyor.
 */
const REAL = `
<svg>
  <path d="m1 2" fill="#E9E9E9" id="B01001" uib-tooltip="Boyanmış" tooltip-append-to-body="true" >
    <title>Motor Kaputu</title>
  </path>
  <path d="m3 4" fill="#fff" id="B0201" uib-tooltip="Orijinal" >
    <title>Sağ Arka Çamurluk</title>
  </path>
  <path d="m5 6" id="B0301" uib-tooltip="Değişmiş"><title>Ön Tampon</title></path>
  <path d="m7 8" id="B0401" uib-tooltip="Belirtilmemiş"><title>Tavan</title></path>
</svg>`;

describe("extractArabamDamageParts", () => {
  it("parça adı ve durumunu birlikte çıkarır", () => {
    const parts = extractArabamDamageParts(REAL);
    expect(parts).toHaveLength(4);
    expect(parts[0]).toEqual({ name: "Motor Kaputu", state: "Boyanmış" });
    expect(parts[2]).toEqual({ name: "Ön Tampon", state: "Değişmiş" });
  });

  it("aynı parça iki kez çizilmişse tekrar etmez", () => {
    const parts = extractArabamDamageParts(REAL + REAL);
    expect(parts).toHaveLength(4);
  });

  /**
   * ÖLÇÜLDÜ: bazı ilanlarda şema hiç yok, bazılarında 6, bazılarında 13 parça
   * çıkıyor. Bulunamaması hata değil — arayüz özet görünümüne düşer.
   */
  it("şema yoksa boş dizi döner (hata değil)", () => {
    expect(extractArabamDamageParts("<html><body>şema yok</body></html>")).toEqual([]);
    expect(extractArabamDamageParts("")).toEqual([]);
  });

  // 5 Ara 2026: sayfada 13 parçanın hepsi "ExpertiseDetails" verisinde; SVG'de yalnızca 6'sının <title>'ı var.
  const parts13 = [
    ["B0101", "Sağ Arka Çamurluk", "1", "Orijinal", "original"],
    ["B0201", "Arka Kaput", "1", "Orijinal", "original"],
    ["B0301", "Sol Arka Çamurluk", "3", "Boyanmış", "painted"],
    ["B0401", "Sağ Arka Kapı", "1", "Orijinal", "original"],
    ["B0501", "Sağ Ön Kapı", "1", "Orijinal", "original"],
    ["B0601", "Tavan", "1", "Orijinal", "original"],
    ["B0701", "Sol Arka Kapı", "3", "Boyanmış", "painted"],
    ["B0801", "Sol Ön Kapı", "2", "Değişmiş", "changed"],
    ["B0901", "Sağ Ön Çamurluk", "0", "Belirtilmemiş", "notset"],
    ["B01001", "Motor Kaputu", "1", "Orijinal", "original"],
    ["B01101", "Sol Ön Çamurluk", "3", "Lokal Boyanmış", "localpainted"],
    ["B01201", "Ön Tampon", "1", "Orijinal", "original"],
    ["B01301", "Arka Tampon", "1", "Orijinal", "original"],
  ];
  const json = parts13
    .map(([code, name, value, desc, text], i) => `{"Code":"${code}","Name":"${name}","Value":"${value}","ImagePath":null,"Order":${i},"ValueDescription":"${desc}","ValueText":"${text}","PartNumber":${i + 1}}`)
    .join(",");
  const PAGE = `<script>window.__DATA__={"Expertise":{"ExpertiseDetails":[${json}]}};</script>
    <svg><path id="B01201" uib-tooltip="Orijinal"><title>Ön Tampon: Orijinal</title></path><path id="B0801" uib-tooltip="Değişmiş"></path></svg>`;

  it("sayfa verisindeki 13 parçanın hepsini okur (kapılar ve sol çamurluklar dahil)", () => {
    const parts = extractArabamDamageParts(PAGE);
    expect(parts).toHaveLength(13);
    expect(parts.find((p) => p.name === "Sol Ön Kapı")).toEqual({ name: "Sol Ön Kapı", state: "Değişmiş" });
    expect(parts.find((p) => p.name === "Sol Ön Çamurluk")?.state).toBe("Lokal Boyanmış");
    expect(parts.filter((p) => p.state === "Boyanmış").map((p) => p.name)).toEqual(["Sol Arka Çamurluk", "Sol Arka Kapı"]);
    expect(parts.some((p) => p.name.includes(":"))).toBe(false);
  });

  it("sayfa verisi kaçışlı yazılmışsa (\\u011f) çözer", () => {
    const html = String.raw`{"Code":"B0101","Name":"Sa\u011f Arka \u00c7amurluk","Value":"3","ValueDescription":"Boyanm\u0131\u015f"}`;
    expect(html).toContain("\\u011f");
    expect(extractArabamDamageParts(html)).toEqual([{ name: "Sağ Arka Çamurluk", state: "Boyanmış" }]);
  });

  it("veri yoksa SVG'deki başlıksız parçaların adını koddan bulur, başlıktaki durum ekini atar", () => {
    const svg = `<svg>
      <path fill-rule="nonzero" id="B0701" uib-tooltip="Boyanmış" style="fill: rgb(253, 183, 36);"></path>
      <path fill-rule="nonzero" id="B0801" uib-tooltip="Boyanmış"></path>
      <path id="B01201" uib-tooltip="Belirtilmemiş"><title>Ön Tampon: Belirtilmemiş</title></path>
    </svg>`;
    expect(extractArabamDamageParts(svg)).toEqual([
      { name: "Sol Arka Kapı", state: "Boyanmış" },
      { name: "Sol Ön Kapı", state: "Boyanmış" },
      { name: "Ön Tampon", state: "Belirtilmemiş" },
    ]);
  });

  it("boş ad/durum atlanır", () => {
    const html = `<path uib-tooltip=""><title>Kaput</title></path>
                  <path uib-tooltip="Orijinal"><title>  </title></path>`;
    expect(extractArabamDamageParts(html)).toEqual([]);
  });
});
