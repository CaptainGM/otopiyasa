import { provinceFromLocation } from "@/lib/scraper/location-province";
import { normalizeBrand } from "@/lib/normalize-brand";
import { fetchPageHtml } from "@/lib/scraper/browser-scrape";
import { reportProgress } from "@/lib/scraper/progress";
import { CrawlReport, ScrapedListing } from "@/lib/scraper/types";



const LIST_URL = "https://www.otomerkezi.net/ikinci-el";
const ITEMS_PER_PAGE = 15;
const MAX_PAGES = 40;

const FUEL_MAP: Record<string, string> = {
  gasoline: "Benzin",
  petrol: "Benzin",
  diesel: "Dizel",
  lpg: "LPG",
  hybrid: "Hibrit",
  electric: "Elektrik",
};

const TRANSMISSION_MAP: Record<string, string> = {
  automatic: "Otomatik",
  manual: "Manuel",
  "semi-automatic": "Yarı Otomatik",
};

interface LdItem {
  url?: string;
  name?: string;
  brand?: { name?: string };
  model?: string;
  image?: string[];
  description?: string;
  productionDate?: string;
  fuelType?: string;
  vehicleTransmission?: string;
  offers?: {
    price?: number;
    seller?: { address?: { addressLocality?: string } };
  };
}

function titleCase(value: string) {
  
  return value
    .replace(/İ/g, "I")
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}


const BODY_TYPE_PATTERNS: [RegExp, string][] = [
  [/suv|crossover|arazi/i, "SUV"],
  [/pick[\s-]?up|kamyonet/i, "Pick-up"],
  [/\bvan\b|minibüs|minibus|panelvan/i, "Van"],
  [/hat[cs]?h?back|\bhb\b/i, "Hatchback"],
  [/station\s?wagon|karavan/i, "Station wagon"],
  [/cabrio|convertible|roadster/i, "Cabrio"],
  [/coupe|coupé/i, "Coupe"],
  [/\bsedan\b/i, "Sedan"],
];

function bodyTypeFromDescription(description: string): string | null {
  for (const [pattern, label] of BODY_TYPE_PATTERNS) {
    if (pattern.test(description)) return label;
  }
  return null;
}

function mileageFromDescription(description: string) {
  const match = description.match(/([\d.,]{2,})\s*km/i);
  if (!match) return 0;
  const digits = match[1].replace(/[^\d]/g, "");
  return digits ? Number(digits) : 0;
}


function titleFromDescription(description: string, fallback: string) {
  
  const firstSentence = description.split(/\.\s/)[0] || "";
  const cleaned = firstSentence.replace(/^\s*(19|20)\d{2}\s+model\s+/i, "").trim();
  return cleaned ? titleCase(cleaned) : titleCase(fallback);
}

interface RscVehicle {
  id?: string;
  slug?: string;
  name?: string;
  brand?: string;
  model?: string;
  year?: number;
  mileage?: number;
  pricePerDay?: number; 
  image?: string;
  images?: string[];
  description?: string;
  specs?: {
    transmission?: string;
    fuelType?: string;
    engineSize?: string;
    horsepower?: number;
  };
  dealerLocation?: string;
  tramerAmount?: number | null;
}


function extractRscVehicles(html: string): RscVehicle[] {
  const marker = '\\"vehicle\\":{';
  const vehicles: RscVehicle[] = [];
  let index = html.indexOf(marker);

  while (index !== -1) {
    const start = index + marker.length - 1; 
    let depth = 0;
    let end = -1;
    for (let i = start; i < html.length && i < start + 8000; i++) {
      if (html[i] === "{") depth += 1;
      else if (html[i] === "}") {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end === -1) break;

    const raw = html.slice(start, end + 1).replace(/\\(["\\])/g, "$1");
    try {
      vehicles.push(JSON.parse(raw));
    } catch {
    
    }
    index = html.indexOf(marker, end);
  }

  return vehicles;
}


/**
 * Şube adından il: "ELAZIĞ" → Elazığ, "SİLİVRİ" (İstanbul ilçesi) → İstanbul. "Merkez" ve "OTOMERKEZİ GÜLSUYU" gibi il
 * bilgisi taşımayan şube adları bilinmiyor kalır; bunların ili ilan sayfasının "Lokasyon" alanından okunur (detail-sources).
 * Eskiden serbest metin cityToCoords'un kısmi eşleşmesine veriliyordu.
 */
function resolvableCity(dealer: string): { city: string; verified: boolean } {
  const province = provinceFromLocation(dealer);
  return province ? { city: province, verified: true } : { city: "Türkiye", verified: false };
}

function rscVehicleToListing(vehicle: RscVehicle): ScrapedListing | null {
  if (!vehicle.slug || !vehicle.pricePerDay) return null;

  const description = vehicle.description || "";
  const dealer = vehicle.dealerLocation || "";
  const city = resolvableCity(dealer);
  const engineSize = parseFloat((vehicle.specs?.engineSize || "").replace(",", "."));

  const photoIdMatch = (vehicle.image || vehicle.images?.[0] || "").match(/\/(\d{3,8})_/);
  const photoId = vehicle.id || (photoIdMatch ? photoIdMatch[1] : undefined);
  const externalId = photoId ? `${vehicle.slug}-${photoId}` : vehicle.slug;

  return {
    externalId,
    sourceSite: "otomerkezi",
    listingUrl: `https://www.otomerkezi.net/ikinci-el/araba/${vehicle.slug}`,
    title: titleFromDescription(description, vehicle.name || vehicle.model || ""),
    brand: normalizeBrand(vehicle.brand || "Bilinmiyor"),
    model: titleCase(vehicle.model || "Model"),
    year: vehicle.year || new Date().getFullYear() - 3,
    yearVerified: Number(vehicle.year) > 0,
    price: vehicle.pricePerDay,
    mileage: vehicle.mileage ?? mileageFromDescription(description),
    
    city: city.city,
    cityVerified: city.verified,
    description,
    imageUrl: vehicle.image || vehicle.images?.[0] || "",
    images: (vehicle.images || []).filter(Boolean),
    damageFlag: Boolean(vehicle.tramerAmount),
    sellerType: "Galeriden",
    features: {
      fuelType: FUEL_MAP[(vehicle.specs?.fuelType || "").toLowerCase()] || "Bilinmiyor",
      transmission:
        TRANSMISSION_MAP[(vehicle.specs?.transmission || "").toLowerCase()] || "Bilinmiyor",
      bodyType: bodyTypeFromDescription(description) || "Belirtilmemiş",
      color: "Belirtilmemiş",
      engineSize: Number.isFinite(engineSize) && engineSize > 0 ? engineSize : undefined,
      horsepower: vehicle.specs?.horsepower || undefined,
    },
  };
}

/**
 * Site liste sayfasını sağlıklı açıp "0 araç bulundu / uygun araç bulunamadı" diyorsa kaynak şu an ilan göstermiyordur
 * (ayrıştırıcı bozuk değildir). Bu ayrım yapılmazsa boş envanter "site yapısı değişmiş" alarmı olarak görünüyordu.
 */
export function isOtomerkeziEmptyInventory(html: string): boolean {
  if (!/Aradığınız kriterlere uygun araç bulunamadı/.test(html)) return false;
  return /<span[^>]*>\s*0\s*<\/span>\s*araç bulundu/.test(html) || /"numberOfItems":0\b/.test(html);
}

export function parseOtomerkeziListHtml(html: string): ScrapedListing[] {
  return parseOtomerkeziListPage(html).listings;
}

function parseOtomerkeziListPage(html: string): { listings: ScrapedListing[]; unsafeOmissions: number } {
  const vehicles = extractRscVehicles(html);
  if (vehicles.length > 0) {
    const listings = vehicles.map(rscVehicleToListing).filter((listing): listing is ScrapedListing => listing !== null);
    return { listings, unsafeOmissions: vehicles.length - listings.length };
  }

  return parseOtomerkeziLdJson(html);
}

function parseOtomerkeziLdJson(html: string): { listings: ScrapedListing[]; unsafeOmissions: number } {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];

  let items: { url?: string; item?: LdItem }[] = [];
  for (const block of blocks) {
    try {
      const data = JSON.parse(block[1]);
      if (data["@type"] === "CollectionPage" && data.mainEntity?.itemListElement) {
        items = data.mainEntity.itemListElement;
        break;
      }
    } catch {
      continue;
    }
  }

  const listings: ScrapedListing[] = [];
  let unsafeOmissions = 0;
  for (const entry of items) {
    const item = entry.item;
    const url = item?.url || entry.url;
    if (!item || !url || !item.offers?.price) {
      unsafeOmissions++;
      continue;
    }

    const slug = url.split("/").filter(Boolean).pop();
    if (!slug) {
      unsafeOmissions++;
      continue;
    }

    const rawBrand = item.brand?.name || "Bilinmiyor";
    const rawModel = item.model || "";
    const modelWithoutBrand = rawModel.startsWith(rawBrand)
      ? rawModel.slice(rawBrand.length).trim()
      : rawModel;
    const description = item.description || "";

    let photoId = "";
    if (item.image?.[0]) {
      const match = item.image[0].match(/\/(\d{3,8})_/);
      if (match) photoId = match[1];
    }
    const externalId = photoId ? `${slug}-${photoId}` : slug;

    listings.push({
      externalId,
      sourceSite: "otomerkezi",
      listingUrl: url,
      title: titleFromDescription(description, item.name || rawModel),
      brand: normalizeBrand(rawBrand),
      model: titleCase(modelWithoutBrand || rawModel || "Model"),
      year: Number(item.productionDate) || new Date().getFullYear() - 3,
      yearVerified: Number(item.productionDate) > 0,
      price: item.offers.price,
      mileage: mileageFromDescription(description),
      city: resolvableCity(item.offers.seller?.address?.addressLocality || "").city,
      cityVerified: resolvableCity(item.offers.seller?.address?.addressLocality || "").verified,
      description,
      imageUrl: item.image?.[0] || "",
      images: item.image?.filter(Boolean),
      damageFlag: false,
      sellerType: "Galeriden",
      features: {
        fuelType: FUEL_MAP[(item.fuelType || "").toLowerCase()] || "Bilinmiyor",
        transmission:
          TRANSMISSION_MAP[(item.vehicleTransmission || "").toLowerCase()] || "Bilinmiyor",
        bodyType: "Belirtilmemiş",
        color: "Belirtilmemiş",
      },
    });
  }

  return { listings, unsafeOmissions };
}

export async function scrapeOtomerkeziListings(
  limit: number,
  onListing: (listing: ScrapedListing) => Promise<unknown>,
  pageOffset = 1,
  report?: CrawlReport
): Promise<number> {
  const startPage = Math.max(1, pageOffset);
  const maxPagesToScan = Math.ceil(limit / ITEMS_PER_PAGE) + 2;
  const endPage = Math.min(startPage + maxPagesToScan, MAX_PAGES);
  let fetched = 0;

  for (let page = startPage; page <= endPage; page++) {
    if (fetched >= limit) break;
    reportProgress(`Otomerkezi sayfaları çekiliyor (Sf.${page})`, page - startPage + 1, maxPagesToScan);
    const url = page === 1 ? LIST_URL : `${LIST_URL}?page=${page}`;
    const result = await fetchPageHtml(url);
    if (!result.ok) {
      if (report) {
        if (result.status === 404 && page > 1) report.endedNaturally = true;
        else report.error = `HTTP ${result.status} (Sf.${page})`;
      }
      break;
    }
    if (report) report.pages += 1;

    const parsedPage = parseOtomerkeziListPage(result.html);
    const pageListings = parsedPage.listings;
    if (report && parsedPage.unsafeOmissions > 0) {
      report.unsafeOmissions = (report.unsafeOmissions || 0) + parsedPage.unsafeOmissions;
    }
    if (pageListings.length === 0) {
      if (page === 1 && isOtomerkeziEmptyInventory(result.html)) {
        // Kaynak şu an hiç ilan göstermiyor. "Tamamlandı" sayılmaz: kaynakta var olan ilanlar toplu "kayıp" işaretlenmesin,
        // tek tek bekçi doğrulasın.
        if (report) report.error = "Kaynak şu an 0 ilan gösteriyor (site boş envanter bildirdi); mevcut ilanlar kaldırılmış sayılmadı.";
        return 0;
      }
      // Son sayfanın ötesi boş döner (ölçüldü: ?page=999 → 0 araç).
      if (report) {
        if (page > 1) report.endedNaturally = true;
        else report.error = "İlk sayfada araç bulunamadı (site yapısı değişmiş olabilir).";
      }
      break;
    }
    // ld+json yedeği araç kimliği taşımıyor (slug/foto no ile kimlik uyduruluyor);
    // bu kimliklerle yapılan envanter karşılaştırması aynı aracı "kayıp" sanar.
    if (report && !result.html.includes('\\"vehicle\\":{')) {
      report.error = `Sf.${page} araç kimlikleri okunamadı (RSC verisi yok); envanter karşılaştırması yapılmayacak.`;
    }


    for (const listing of pageListings) {
      if (fetched >= limit) break;
      await onListing(listing);
      fetched += 1;
    }
  }

  if (fetched === 0 && startPage === 1) {
    throw new Error("Otomerkezi ilanları okunamadı. Site yapısı değişmiş olabilir.");
  }

  return fetched;
}
