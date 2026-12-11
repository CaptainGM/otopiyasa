import { Car } from "@/models/Car";
import { User } from "@/models/User";
import { getMarketMap } from "@/lib/market-price";
import { attachMarketToCars, isLeanCarDoc, LeanCarDoc } from "@/lib/serialize-car";
import { byPriceAscending, similarQuery, rankSimilar } from "@/lib/comparables";
import { matchesTier, packageKey, SCALE_TIERS } from "@/lib/price-scale";
import { toScaleCar } from "@/lib/price-scale-data";
import { Car as CarType } from "@/types";
import { PUBLIC_LISTING_FILTER } from "@/lib/listing-visibility";
import { BRAND_MODEL_INDEX } from "@/lib/query-hints";
import { cached, CACHE_TTL } from "@/lib/cache";


async function toSerializedCars(docs: unknown[]): Promise<CarType[]> {
  const leanDocs = docs.filter(isLeanCarDoc);
  const marketMap = await getMarketMap(
    leanDocs.map((car) => ({ brand: car.brand, model: car.model, year: car.year, vehicleClass: car.vehicleClass }))
  );
  return attachMarketToCars(leanDocs, marketMap);
}

async function fallbackPopularCars(excludeIds: string[], limit: number): Promise<CarType[]> {
  // İndeksli en güncel aktif ilanlar (status: 1, createdAt: -1) ile anında döner
  const newestDocs = await Car.find({
    ...PUBLIC_LISTING_FILTER,
    _id: { $nin: excludeIds },
  })
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();

  return toSerializedCars(newestDocs);
}

export async function getRecommendationsForUser(
  userId: string,
  limit = 50,
  preloadedFavorites?: LeanCarDoc[]
): Promise<CarType[]> {
  let favorites = preloadedFavorites;
  if (!favorites) {
    const user = await User.findById(userId).populate("favorites").lean<{
      favorites: LeanCarDoc[];
    }>();
    favorites = (user?.favorites || []).filter(isLeanCarDoc);
  }

  const favoriteIds = favorites.map((f) => f._id.toString());

  if (favorites.length === 0) {
    return fallbackPopularCars(favoriteIds, limit);
  }

  const favoriteBrands = Array.from(new Set(favorites.map((f) => f.brand)));

  // İndeks dostu ({ status: 1, brand: 1, model: 1, year: 1 }) ultra hızlı sorgu
  const rawCandidates = await Car.find({
    ...PUBLIC_LISTING_FILTER,
    brand: { $in: favoriteBrands },
  })
    .sort({ createdAt: -1 })
    .limit(30)
    .lean();

  let unvisited = rawCandidates
    .filter(isLeanCarDoc)
    .filter((c) => !favoriteIds.includes(String(c._id)));

  if (unvisited.length < limit) {
    const extra = await Car.find(PUBLIC_LISTING_FILTER)
      .sort({ createdAt: -1 })
      .limit(limit + 5)
      .lean();
    for (const doc of extra) {
      if (
        isLeanCarDoc(doc) &&
        !favoriteIds.includes(String(doc._id)) &&
        !unvisited.some((u) => String(u._id) === String(doc._id))
      ) {
        unvisited.push(doc);
        if (unvisited.length >= limit) break;
      }
    }
  }

  const scored = unvisited
    .map((candidate) => {
      let score = 0;
      for (const fav of favorites) {
        if (candidate.brand === fav.brand) score += 3;
        if (candidate.model === fav.model) score += 4;
        const priceDiff = Math.abs(candidate.price - fav.price);
        score += 2 / (1 + priceDiff / Math.max(fav.price, 1));
      }
      return { candidate, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.candidate);

  if (scored.length === 0) {
    return fallbackPopularCars(favoriteIds, limit);
  }

  return toSerializedCars(scored);
}

/**
 * Benzer ilan havuzu: en yeni bu kadar aday sıralanır. Eskiden 40'tı; popüler modellerde emsal penceresinde 120-310 ilan varken
 * sayfa en fazla 12, mobil en fazla 40 gösterebiliyordu (5 Ara 2026). 300 adaylık dar sorgu 100-500 ms sürüyor.
 */
export const SIMILAR_POOL_LIMIT = 300;
/** İlan sayfasında ilk açılışta gösterilen benzer ilan; "Daha fazlasını gör" her basışta bu kadar ekler. */
export const SIMILAR_PAGE_SIZE = 24;

type ScaleSource = Parameters<typeof toScaleCar>[0];
type RankRow = ScaleSource & { _id: unknown; year: number; mileage?: number };
/** Sıralama için gereken alanlar: tam kayıt (açıklama, fotoğraflar) yalnızca gösterilecek sayfa için okunur. */
const RANK_FIELDS = "_id price year mileage damageFlag city model title features.engineSize features.fuelType features.transmission features.horsepower";

export interface SimilarSubject {
  brand: string;
  model: string;
  year?: number;
  mileage?: number;
  vehicleClass?: string;
}

/**
 * Benzer ilanlar: aynı marka ve model ailesi, yakın yıl (en fazla ±3, tercihen ±2) ve yakın kilometre. Fiyat burada emsal seçmez; eskiden
 * başlık eşleşmesi ve düşük ağırlıklı yıl farkı yüzünden 2025 modelin yanına 2001 modeller girebiliyordu. Kurallar lib/comparables.ts'te.
 * Sıralı kimlik listesi döner: asıl benzer araçlar önce (aynı yıl, km, hasar, motor, yakıt ve vites: fiyat skalasının "tam"
 * kademesi), geri kalanlar sonra; her grup kendi içinde yıl ve km yakınlığına göre.
 */
export async function getSimilarCarIds(carId: string, subject: SimilarSubject, subjectDoc?: ScaleSource): Promise<string[]> {
  return (await rankSimilarPool(carId, subject, subjectDoc)).map((doc) => String(doc._id));
}

async function rankSimilarPool(carId: string, subject: SimilarSubject, subjectDoc?: ScaleSource): Promise<RankRow[]> {
  const pool = (await Car.find({
    ...PUBLIC_LISTING_FILTER,
    ...similarQuery(subject),
    _id: { $ne: carId },
  })
    .sort({ createdAt: -1 })
    .limit(SIMILAR_POOL_LIMIT)
    .select(RANK_FIELDS)
    .hint(BRAND_MODEL_INDEX)
    .lean()) as unknown as RankRow[];

  const subjectScale = subjectDoc ? toScaleCar(subjectDoc) : null;
  const subjectPackage = subjectScale ? packageKey(subjectScale) : null;
  const isExact = (doc: RankRow) => Boolean(subjectScale && subjectPackage && matchesTier(SCALE_TIERS[0], subjectScale, subjectPackage, toScaleCar(doc)));
  const exact = pool.filter(isExact);
  const rest = pool.filter((doc) => !isExact(doc));
  const near = { year: subject.year, mileage: subject.mileage };
  return [...rankSimilar(exact, near, SIMILAR_POOL_LIMIT), ...rankSimilar(rest, near, SIMILAR_POOL_LIMIT)];
}

/** Benzer ilanların iki sırası: `ranked` en benzerden (raporun emsallerini seçer), `byPrice` ucuzdan pahalıya (kartlar). */
export interface SimilarLists {
  ranked: string[];
  byPrice: string[];
}

/**
 * Benzer ilan listeleri, tek önbellek anahtarıyla: ilan sayfası (değerleme raporunun emsalleri), kartları veren
 * /api/cars/[id]/similar ve mobilin ilan detayı aynı kaydı okur. Kartlar sayfadan ayrı yüklendiği için ayrı anahtar sıralamayı
 * iki kez yaptırırdı; mobilin ilk sayfası ile devamı da aynı sıradan gelmeli.
 */
export function getSimilarListsCached(carId: string, subject: SimilarSubject, subjectDoc?: ScaleSource): Promise<SimilarLists> {
  return cached(`similar-ids:v4:${carId}|${subject.year ?? ""}|${subject.mileage ?? ""}`, CACHE_TTL.medium, async () => {
    const rows = await rankSimilarPool(carId, subject, subjectDoc);
    return { ranked: rows.map((doc) => String(doc._id)), byPrice: byPriceAscending(rows).map((doc) => String(doc._id)) };
  });
}

/** Değerleme raporunun emsal satırı: raporun okuduğu alanlar. */
export interface ComparableRow {
  _id: string;
  title: string;
  brand: string;
  model: string;
  year: number;
  mileage: number;
  price: number;
  city?: string;
  listingUrl?: string;
}

/** Emsal satırlarını verilen sırayla okur; tam kayıt (açıklama, fotoğraflar, fiyat geçmişi) okunmaz. */
export async function loadComparables(ids: string[]): Promise<ComparableRow[]> {
  if (ids.length === 0) return [];
  const docs = await Car.find({ ...PUBLIC_LISTING_FILTER, _id: { $in: ids } })
    .select("_id title brand model year mileage price city listingUrl")
    .lean<Array<Omit<ComparableRow, "_id" | "title" | "mileage"> & { _id: unknown; title?: string; mileage?: number }>>();
  const byId = new Map(docs.map((doc) => [String(doc._id), { ...doc, _id: String(doc._id), title: doc.title ?? "", mileage: doc.mileage ?? 0 }]));
  return ids.map((id) => byId.get(id)).filter((row): row is ComparableRow => Boolean(row));
}

/** Verilen sıradaki ilanları kart için okur (arada yayından kalkan atlanır). */
export async function loadCarsInOrder(ids: string[]): Promise<CarType[]> {
  if (ids.length === 0) return [];
  const docs = (await Car.find({ ...PUBLIC_LISTING_FILTER, _id: { $in: ids } }).slice("images", 4).lean()) as unknown[];
  const byId = new Map(docs.filter(isLeanCarDoc).map((doc) => [String(doc._id), doc]));
  const ordered = ids.map((id) => byId.get(id)).filter((doc): doc is LeanCarDoc => Boolean(doc));
  // Benzer ilan kartları piyasa ortalamalarını render etmez; gereksiz DB agregasyonunu atla
  return attachMarketToCars(ordered, new Map());
}

export async function getSimilarCars(
  carId: string,
  brand: string,
  model: string,
  _price: number,
  limit = 12,
  _title?: string,
  year?: number,
  mileage?: number,
  _targetPrice?: number,
  vehicleClass?: string,
  subjectDoc?: ScaleSource
): Promise<CarType[]> {
  const ids = await getSimilarCarIds(carId, { brand, model, year, mileage, vehicleClass }, subjectDoc);
  return loadCarsInOrder(ids.slice(0, limit));
}
