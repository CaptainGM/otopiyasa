import { CARD_IMAGE_SIZE, sanitizeImageUrl } from "@/lib/image-url";
import { describe, expect, it } from "vitest";


describe("kart boyutu tercihi", () => {
  const url =
    "https://arbstorage.mncdn.com/ilanfotograflari/2026/01/01/x_image_for_silan_1_1920x1080.jpg";

  it("tercih edilen boyutu en başa alır", async () => {
    const { sizeVariants } = await import("@/lib/image-url");
    const out = sizeVariants(url, CARD_IMAGE_SIZE);
    expect(out[0]).toContain(`_${CARD_IMAGE_SIZE}.jpg`);
  });

  it("yedek olarak diğer boyutları KORUR", async () => {
    const { sizeVariants } = await import("@/lib/image-url");
    const out = sizeVariants(url, CARD_IMAGE_SIZE);
    expect(out.some((u) => u.includes("_1920x1080.jpg"))).toBe(true);
    expect(out.length).toBeGreaterThan(1);
  });

  it("boyut deseni olmayan adresi (otomerkezi/data:) bozmaz", async () => {
    const { sizeVariants } = await import("@/lib/image-url");
    const raw = "https://asset.otomerkezi.net/car-photo/1715_foto.jpg";
    expect(sizeVariants(raw, CARD_IMAGE_SIZE)).toEqual([raw]);
  });

  it("imageCandidates tercihi uçtan uca taşır", async () => {
    const { imageCandidates } = await import("@/lib/image-url");
    const out = imageCandidates(url, [], 6, CARD_IMAGE_SIZE);
    expect(out[0]).toContain(`_${CARD_IMAGE_SIZE}.jpg`);
  });
});
import { imageCandidates, sizeVariants } from "./image-url";

const ARABAM =
  "https://arbstorage.mncdn.com/ilanfotograflari/2026/03/24/38982622/10ab609f_image_for_silan_38982622_1920x1080.jpg";
const OTO =
  "https://asset.otomerkezi.net/car-photo/2388_1784294910193_WhatsApp Image 2026-07-17 at 16.09.58 (2).jpeg";

describe("sizeVariants", () => {
  it("arabam URL'si için 800x600 alternatifini üretir", () => {
    const variants = sizeVariants(ARABAM);
    expect(variants[0]).toBe(ARABAM);
    expect(variants).toContain(ARABAM.replace("1920x1080", "800x600"));
  });

  it("mevcut boyutu tekrar denemez", () => {
    const small = ARABAM.replace("1920x1080", "800x600");
    const variants = sizeVariants(small);
    expect(variants.filter((v) => v.includes("800x600"))).toHaveLength(1);
    expect(variants).toContain(ARABAM);
  });

  it("boyut deseni olmayan URL'yi olduğu gibi bırakır", () => {
    expect(sizeVariants(OTO)).toEqual([OTO]);
  });

  it("km/fiyat gibi sayıları boyut sanmaz", () => {
    const url = "https://cdn.example.com/foto/araba-2026.jpg";
    expect(sizeVariants(url)).toEqual([url]);
  });
});

describe("galeri ara boyutu (580x435)", () => {
  const DOD = "https://images.dod.com.tr/dodvehicle2/1708120_WhatsApp%20Image%202026-09-30%20at%2012.13.13_800x600.jpg";
  const ARB = "https://arbstorage.mncdn.com/ilanfotograflari/2026/02/05/37554027/c7_image_for_silan_37554027_800x600.jpg";

  it("yalnızca arbstorage'da öne alınır", () => {
    expect(sizeVariants(ARB, "580x435")[0]).toBe(ARB.replace("_800x600", "_580x435"));
  });

  it("DOD gibi 580x435 sunmayan kaynakta istenmez (404 dönüyordu), asıl adres ilk sırada kalır", () => {
    const out = imageCandidates(DOD, [], 1, "580x435");
    expect(out[0]).toBe(DOD);
    expect(out.some((u) => u.includes("580x435"))).toBe(false);
  });
});

describe("imageCandidates", () => {
  it("ana fotoğrafın varyantlarını galerideki diğer fotoğraflardan ÖNCE dener", () => {
    const other = ARABAM.replace("38982622", "99999999");
    const list = imageCandidates(ARABAM, [other]);
    expect(list[0]).toBe(ARABAM);
    expect(list[1]).toBe(ARABAM.replace("1920x1080", "800x600"));
    expect(list[2]).toBe(other);
  });

  it("tekrarlanan URL'leri eler", () => {
    const list = imageCandidates(ARABAM, [ARABAM, ARABAM]);
    expect(list).toHaveLength(2); 
  });

  it("fotoğraf sayısını sınırlar", () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      ARABAM.replace("38982622", String(10000000 + i))
    );
    expect(imageCandidates(many[0], many.slice(1), 3)).toHaveLength(6); // 3 foto × 2 boyut
  });

  it("görsel yoksa boş liste döner", () => {
    expect(imageCandidates(undefined, [])).toEqual([]);
    expect(imageCandidates("", [""])).toEqual([]);
  });
});

describe("cardImageUrl", () => {
  it("Arabam 800x600 kapağını kart için 580x435'e indirir (aynı oran, daha az bayt)", async () => {
    const { cardImageUrl } = await import("@/lib/image-url");
    expect(cardImageUrl("https://arbstorage.mncdn.com/ilanfotograflari/2026/02/05/37554027/c7_image_for_silan_37554027_800x600.jpg")).toBe(
      "https://arbstorage.mncdn.com/ilanfotograflari/2026/02/05/37554027/c7_image_for_silan_37554027_580x435.jpg"
    );
    // Başka boyut ve başka alan adı dokunulmadan kalır.
    expect(cardImageUrl("https://arbstorage.mncdn.com/x/a_image_240x180.jpg")).toBe("https://arbstorage.mncdn.com/x/a_image_240x180.jpg");
  });

  it("Carvak ve Otokoç için kart boyutunda daha hafif varyant seçer", async () => {
    const { cardImageUrl } = await import("@/lib/image-url");
    expect(cardImageUrl("https://img.carvak.co/image/upload/w_1920,h_1080,c_thumb,g_auto/uploads/1.jpg")).toBe(
      "https://img.carvak.co/image/upload/w_640,h_360,c_thumb,g_auto/uploads/1.jpg"
    );
    expect(cardImageUrl("https://2el-cdn.otokoc.com.tr/otokoc2el/car/640x/a.webp")).toBe(
      "https://2el-cdn.otokoc.com.tr/otokoc2el/car/450x/a.webp"
    );
  });

  it("küçük boyut sunmayan kaynakları sunucuda küçültülen adrese çevirir", async () => {
    const { cardImageUrl } = await import("@/lib/image-url");
    const vava = "https://dat-tr-prda-ops-vava.azureedge.net/cars/1/documents/a.webp";
    expect(cardImageUrl(vava)).toBe("/api/img?u=" + encodeURIComponent(vava) + "&w=480");
    expect(cardImageUrl("https://asset.otomerkezi.net/car-photo/1_x.jpeg")).toContain("/api/img?u=");
    expect(cardImageUrl("https://cdn.otoplus.com/img/u/v/d6/arac-1_1920x1080.jpg")).toContain("/api/img?u=");
  });

  it("tanınmayan adreslere ve Arabam'a dokunmaz", async () => {
    const { cardImageUrl } = await import("@/lib/image-url");
    for (const url of [
      "https://arbimg1.mncdn.com/ilanfotograflari/2026/x_800x600.jpg",
      "https://images.dod.com.tr/dodvehicle2/1705291_1_800x600.jpg",
      "https://example.com/photo_1920x1080.jpg",
      "",
    ]) {
      expect(cardImageUrl(url)).toBe(url);
    }
  });
});

describe("sanitizeImageUrl", () => {
  it("görsel sunucusu adresini (zaten kodlanmış) ÇİFT kodlamaz", () => {
    const proxied = "/api/img?u=https%3A%2F%2Fcdn.otoplus.com%2Fimg%2Farac.jpg&w=480";
    expect(sanitizeImageUrl(proxied)).toBe(proxied);
  });

  it("boşluk ve Türkçe karakterleri kodlar", () => {
    expect(sanitizeImageUrl("https://x.com/a b/çarşı.jpg")).toBe("https://x.com/a%20b/%C3%A7ar%C5%9F%C4%B1.jpg");
  });

  it("kodlanmış adresi olduğu gibi bırakır, çıplak % işaretini kaçırır", () => {
    expect(sanitizeImageUrl("https://x.com/a%20b.jpg")).toBe("https://x.com/a%20b.jpg");
    expect(sanitizeImageUrl("https://x.com/%50?q=100%")).toBe("https://x.com/%50?q=100%25");
  });

  it("boş girdide boş döner", () => {
    expect(sanitizeImageUrl(undefined)).toBe("");
    expect(sanitizeImageUrl("   ")).toBe("");
  });
});
