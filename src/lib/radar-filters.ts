/**
 * RADAR — saf yardımcılar (sunucu ve tarayıcıda çalışır, veritabanına dokunmaz).
 *
 * Radar, ana sayfadaki arama filtreleriyle aynı ölçütleri kullanır (bkz. lib/car-query.ts). Kullanıcının girdisi burada
 * temizlenir, radar adı ve "şu an uyanları gör" bağlantısı üretilir, tarama ise aday ilanları önce burada hızlıca eler
 * (marka, yıl, fiyat, km), kalan küçük kümeyi aynı sorgu kurucusuyla veritabanında doğrular (bkz. lib/radar.ts).
 */
import type { CarFilters } from "@/types";
import { isVehicleClass, VEHICLE_CLASSES } from "@/lib/vehicle-scope";
import { brandStorageAliases } from "@/lib/normalize-brand";

export type RadarMarket = "below" | "deal";

export interface RadarFilters {
  q?: string;
  brand?: string;
  model?: string;
  city?: string;
  color?: string;
  yearMin?: number;
  yearMax?: number;
  priceMin?: number;
  priceMax?: number;
  mileageMin?: number;
  mileageMax?: number;
  seller?: "galeriden" | "bireysel";
  noDamage?: boolean;
  fuelType?: string;
  transmission?: string;
  vehicleClass?: string;
  market?: RadarMarket;
}

/** Bir hesabın tutabileceği en fazla radar (her biri her dakikalık taramada bir sorgu demek). */
export const MAX_RADARS_PER_USER = 20;
/** Bir radarın bir günde gönderebileceği en fazla push; fazlası yalnızca uygulama içi bildirime düşer. */
export const MAX_PUSH_PER_DAY = 30;
/** "Piyasa değerinin altında": adil değerin en az %5 altı (kart rozetindeki "piyasa değerinde" bandı %6). */
export const BELOW_MARKET_MIN_DISC = 0.05;
/** E-posta özeti en fazla bu aralıkla gider (her eşleşmede ayrı e-posta yerine). */
export const EMAIL_DIGEST_MIN_MS = 30 * 60 * 1000;

const SELLERS = new Set(["galeriden", "bireysel"]);

const text = (value: unknown, max: number): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().replace(/\s+/g, " ").slice(0, max);
  return trimmed || undefined;
};

const int = (value: unknown, min: number, max: number): number | undefined => {
  if (value === null || value === undefined || value === "") return undefined;
  const n = typeof value === "number" ? value : Number(String(value).replace(/[^\d]/g, ""));
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : undefined;
};

const bool = (value: unknown): boolean => value === true || value === "true" || value === "1" || value === 1;

/** Alt sınır üst sınırdan büyük girildiyse yer değiştirir (kullanıcıyı hatayla durdurmaktan iyidir). */
function ordered(min: number | undefined, max: number | undefined): [number | undefined, number | undefined] {
  if (min !== undefined && max !== undefined && min > max) return [max, min];
  return [min, max];
}

/** Daraltan ölçütler: en az biri olmalı, yoksa radar sitedeki her yeni ilanda öter. */
const NARROWING_KEYS: Array<keyof RadarFilters> = [
  "q",
  "brand",
  "model",
  "city",
  "color",
  "yearMin",
  "yearMax",
  "priceMin",
  "priceMax",
  "mileageMax",
  "fuelType",
  "market",
];

export type SanitizeResult = { ok: true; filters: RadarFilters } | { ok: false; error: string };

/**
 * Kullanıcı girdisini radar ölçütüne çevirir. Eski kayıtlı arama alanları da kabul edilir (maxPrice, minPrice, maxMileage,
 * belowMarket, deals/firsat): eski mobil sürümler ve ana sayfa bağlantıları bunları gönderebilir.
 */
export function sanitizeRadarFilters(input: unknown): SanitizeResult {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const [yearMin, yearMax] = ordered(int(raw.yearMin, 1950, 2100), int(raw.yearMax, 1950, 2100));
  const [priceMin, priceMax] = ordered(
    int(raw.priceMin ?? raw.minPrice, 1, 1_000_000_000),
    int(raw.priceMax ?? raw.maxPrice, 1, 1_000_000_000)
  );
  const [mileageMin, mileageMax] = ordered(
    int(raw.mileageMin ?? raw.minMileage, 0, 2_000_000),
    int(raw.mileageMax ?? raw.maxMileage, 1, 2_000_000)
  );
  const seller = typeof raw.seller === "string" && SELLERS.has(raw.seller) ? (raw.seller as RadarFilters["seller"]) : undefined;
  const vehicleClass = isVehicleClass(raw.vehicleClass) ? (raw.vehicleClass as string) : undefined;
  const market: RadarMarket | undefined =
    raw.market === "deal" || bool(raw.deals) || raw.firsat === "1" || raw.firsat === 1
      ? "deal"
      : raw.market === "below" || bool(raw.belowMarket)
        ? "below"
        : undefined;

  const filters: RadarFilters = {
    q: text(raw.q, 60),
    brand: text(raw.brand, 40),
    model: text(raw.model, 60),
    city: text(raw.city, 40),
    color: text(raw.color, 30),
    yearMin,
    yearMax,
    priceMin,
    priceMax,
    mileageMin: mileageMin || undefined,
    mileageMax,
    seller,
    noDamage: bool(raw.noDamage) || undefined,
    fuelType: text(raw.fuelType, 30),
    transmission: text(raw.transmission, 30),
    vehicleClass,
    market,
  };
  // Model, marka olmadan anlamsız (model ailesi markaya göre çözülür).
  if (!filters.brand) filters.model = undefined;

  const clean = compactFilters(filters);
  if (!NARROWING_KEYS.some((key) => clean[key] !== undefined)) {
    return { ok: false, error: "En az bir ölçüt seç: marka, fiyat, yıl, şehir, km ya da anahtar kelime." };
  }
  return { ok: true, filters: clean };
}

/** Boş alanları atar (kayıt ve karşılaştırma için kararlı biçim). */
export function compactFilters(filters: RadarFilters): RadarFilters {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === null || value === "" || value === false) continue;
    out[key] = value;
  }
  return out as RadarFilters;
}

/** Kayıttan ölçüt: yeni kayıtlarda filters alanı, eski kayıtlı aramalarda brand/model/yıl/maxPrice. */
export function radarFiltersOf(doc: {
  filters?: RadarFilters | null;
  brand?: string | null;
  model?: string | null;
  yearMin?: number | null;
  yearMax?: number | null;
  maxPrice?: number | null;
}): RadarFilters {
  if (doc.filters && Object.keys(doc.filters).length > 0) return compactFilters({ ...doc.filters });
  return compactFilters({
    brand: doc.brand || undefined,
    model: doc.model || undefined,
    yearMin: doc.yearMin ?? undefined,
    yearMax: doc.yearMax ?? undefined,
    priceMax: doc.maxPrice ?? undefined,
  });
}

/** Radar ölçütünü arama sorgusunun beklediği biçime çevirir (piyasa koşulu ayrıca uygulanır). */
export function toCarFilters(filters: RadarFilters): CarFilters {
  const { market, ...rest } = filters;
  return { ...rest, deals: market === "deal" ? true : undefined };
}

/** Kısa TL gösterimi: 750 bin ₺, 1,5 milyon ₺. */
export function compactTl(value: number): string {
  if (value >= 1_000_000) {
    const m = Math.round((value / 1_000_000) * 100) / 100;
    return `${m.toLocaleString("tr-TR", { maximumFractionDigits: 2 })} milyon ₺`;
  }
  if (value >= 1000) return `${Math.round(value / 1000).toLocaleString("tr-TR")} bin ₺`;
  return `${value.toLocaleString("tr-TR")} ₺`;
}

function range(min: number | undefined, max: number | undefined, fmt: (n: number) => string): string | null {
  if (min !== undefined && max !== undefined) return min === max ? fmt(min) : `${fmt(min)} – ${fmt(max)}`;
  if (min !== undefined) return `${fmt(min)} ve üstü`;
  if (max !== undefined) return `en fazla ${fmt(max)}`;
  return null;
}

/** Radarın okunur adı: "BMW 3 Serisi · 2018 – 2022 · en fazla 1,5 milyon ₺ · Otomatik · İstanbul". */
export function radarLabel(filters: RadarFilters): string {
  const parts: string[] = [];
  const head = [filters.brand, filters.model].filter(Boolean).join(" ");
  if (head) parts.push(head);
  if (filters.q) parts.push(`“${filters.q}”`);
  if (!head && !filters.q) parts.push("Tüm markalar");
  const years = range(filters.yearMin, filters.yearMax, (n) => String(n));
  if (years) parts.push(years);
  const price = range(filters.priceMin, filters.priceMax, compactTl);
  if (price) parts.push(price);
  const km = range(filters.mileageMin, filters.mileageMax, (n) => `${n.toLocaleString("tr-TR")} km`);
  if (km) parts.push(km);
  if (filters.fuelType) parts.push(filters.fuelType);
  if (filters.transmission) parts.push(filters.transmission);
  if (filters.vehicleClass) parts.push(VEHICLE_CLASSES.find((c) => c.value === filters.vehicleClass)?.label ?? filters.vehicleClass);
  if (filters.color) parts.push(filters.color);
  if (filters.city) parts.push(filters.city);
  if (filters.seller) parts.push(filters.seller === "galeriden" ? "Galeriden" : "Bireysel");
  if (filters.noDamage) parts.push("Hasarsız");
  if (filters.market === "below") parts.push("Piyasa değerinin altında");
  if (filters.market === "deal") parts.push("Fırsat");
  return parts.join(" · ");
}

/** Ana sayfada bu ölçütle arama (en yeni ilanlar önce). Piyasa altı koşulunun sayfada karşılığı "piyasanın en altında" sıralaması. */
export function radarSearchHref(filters: RadarFilters): string {
  const params = new URLSearchParams();
  const keys: Array<keyof RadarFilters> = [
    "q",
    "brand",
    "model",
    "city",
    "color",
    "yearMin",
    "yearMax",
    "priceMin",
    "priceMax",
    "mileageMin",
    "mileageMax",
    "seller",
    "fuelType",
    "transmission",
    "vehicleClass",
  ];
  for (const key of keys) {
    const value = filters[key];
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  if (filters.noDamage) params.set("noDamage", "true");
  if (filters.market === "deal") params.set("firsat", "1");
  params.set("sort", filters.market === "below" ? "deal" : "newest");
  return `/?${params.toString()}`;
}

/** Ana sayfadaki arama adresinden radar ölçütü ("Radara ekle" bu adresle /radar sayfasını açar). */
export function radarFiltersFromSearchParams(params: { get(key: string): string | null }): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of [
    "q",
    "brand",
    "model",
    "city",
    "color",
    "yearMin",
    "yearMax",
    "priceMin",
    "priceMax",
    "mileageMin",
    "mileageMax",
    "seller",
    "noDamage",
    "fuelType",
    "transmission",
    "vehicleClass",
    "market",
    "firsat",
  ]) {
    const value = params.get(key);
    if (value) out[key] = value;
  }
  return out;
}

export interface RadarCandidate {
  _id: { toString(): string };
  brand?: string;
  year?: number;
  price?: number;
  mileage?: number;
}

/**
 * Veritabanına gitmeden önce hızlı eleme: marka, yıl, fiyat ve km sınırları. Kalan ölçütler (model ailesi, şehir,
 * yakıt, vites...) sorgu kurucusuyla veritabanında doğrulanır; burada "belki" diyen ilan elenmez.
 */
export function prefilterCandidate(filters: RadarFilters, car: RadarCandidate, brandSet?: Set<string>): boolean {
  if (filters.brand) {
    const set = brandSet ?? brandAliasSet(filters.brand);
    if (!set.has((car.brand || "").toLocaleLowerCase("tr-TR"))) return false;
  }
  const year = car.year ?? 0;
  if (filters.yearMin !== undefined && year < filters.yearMin) return false;
  if (filters.yearMax !== undefined && year > filters.yearMax) return false;
  const price = car.price ?? 0;
  if (filters.priceMin !== undefined && price < filters.priceMin) return false;
  if (filters.priceMax !== undefined && price > filters.priceMax) return false;
  const km = car.mileage ?? 0;
  if (filters.mileageMin !== undefined && km < filters.mileageMin) return false;
  if (filters.mileageMax !== undefined && km > filters.mileageMax) return false;
  return true;
}

export function brandAliasSet(brand: string): Set<string> {
  return new Set(brandStorageAliases(brand).map((b) => b.toLocaleLowerCase("tr-TR")));
}

/** Son fiyat kaydı bir düşüşse ve verilen andan sonra yazıldıysa eski fiyatı döner. */
export function recentPriceDrop(
  history: Array<{ price: number; recordedAt?: Date | string | null }> | undefined,
  sinceMs: number
): { oldPrice: number; at: number } | null {
  if (!history || history.length < 2) return null;
  const last = history[history.length - 1];
  const prev = history[history.length - 2];
  const at = last.recordedAt ? new Date(last.recordedAt).getTime() : NaN;
  if (!Number.isFinite(at) || at < sinceMs) return null;
  if (!(last.price > 0) || !(prev.price > last.price)) return null;
  return { oldPrice: prev.price, at };
}

export interface RadarHitInfo {
  carId: string;
  title: string;
  brand?: string;
  year?: number;
  price: number;
  mileage?: number;
  city?: string;
  kind: "new" | "price";
  oldPrice?: number;
}

/**
 * Aynı araç birden fazla sitede ilanda olabiliyor (bkz. kaynak eşleme): aynı taramada aynı radara düşen yıl + km + fiyatı
 * aynı ilanlar tek bildirimde sayılır.
 */
export function collapseDuplicateHits<T extends RadarHitInfo>(hits: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const hit of hits) {
    const key = `${(hit.brand || "").toLocaleLowerCase("tr-TR")}|${hit.year ?? ""}|${hit.mileage ?? ""}|${hit.price}`;
    if (hit.mileage !== undefined && seen.has(key)) continue;
    seen.add(key);
    out.push(hit);
  }
  return out;
}

const tl = (value: number) => `${value.toLocaleString("tr-TR")} TL`;

function hitLine(hit: RadarHitInfo): string {
  const bits = [hit.title, tl(hit.price)];
  if (hit.mileage !== undefined) bits.push(`${hit.mileage.toLocaleString("tr-TR")} km`);
  if (hit.city) bits.push(hit.city);
  return bits.join(" · ");
}

/**
 * Bir taramada bir radara düşen eşleşmelerin bildirimi. Tek ilan: doğrudan ilana gider. Birden fazla: radarın
 * eşleşmeler listesine gider (telefonu her ilan için ayrı bildirime boğmaz).
 */
export function radarNotification(
  radar: { id: string; label: string },
  hits: RadarHitInfo[]
): { title: string; body: string; link: string } {
  if (hits.length === 1) {
    const hit = hits[0];
    if (hit.kind === "price" && hit.oldPrice) {
      return {
        title: "Radar: fiyatı düştü, kriterine uyuyor",
        body: `${hitLine(hit)} (önce ${tl(hit.oldPrice)})`,
        link: `/cars/${hit.carId}`,
      };
    }
    return { title: "Radar: yeni ilan", body: hitLine(hit), link: `/cars/${hit.carId}` };
  }
  const names = hits.slice(0, 2).map((h) => `${h.title} (${tl(h.price)})`);
  const more = hits.length > 2 ? ` ve ${hits.length - 2} ilan daha` : "";
  return {
    title: `Radar: ${hits.length} yeni eşleşme`,
    body: `${radar.label}: ${names.join(", ")}${more}`,
    link: `/radar?r=${radar.id}`,
  };
}

/** Europe/Istanbul takvim günü (günlük push sınırı için). */
export function istanbulDay(at: Date = new Date()): string {
  return at.toLocaleDateString("en-CA", { timeZone: "Europe/Istanbul" });
}

/** Bugün bu radardan push gönderilebilir mi; gönderilecekse yeni sayaç. */
export function pushBudget(
  radar: { pushDay?: string | null; pushCount?: number | null },
  now: Date = new Date()
): { allowed: boolean; day: string; count: number } {
  const day = istanbulDay(now);
  const count = radar.pushDay === day ? radar.pushCount ?? 0 : 0;
  return { allowed: count < MAX_PUSH_PER_DAY, day, count };
}
