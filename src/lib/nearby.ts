import { Car } from "@/models/Car";
import { cached, CACHE_TTL } from "@/lib/cache";
import { snapshotCached } from "@/lib/snapshot-cache";
import { PUBLIC_LISTING_FILTER } from "@/lib/listing-visibility";
import { buildClusters, clusterKeyFor, distanceKm, prettyDistrict, type ClusterInput, type MapCluster } from "@/lib/map-clusters";
import { LIST_IMAGE_LIMIT } from "@/lib/serialize-car";

export const DEFAULT_CLUSTERS_SNAPSHOT = "map:default_clusters:v3";

/**
 * Haritanın varsayılan kümeleri; harita ve "yakınımdaki ilanlar" aynı önbelleği paylaşır. VM motoru hesaplayıp yazar
 * (lib/snapshot-jobs.ts), site okur; kayıt yoksa ya da 2 saatten eskiyse kendisi hesaplar.
 */
export function getDefaultMapClusters() {
  return snapshotCached(DEFAULT_CLUSTERS_SNAPSHOT, CACHE_TTL.long, computeDefaultMapClusters, { maxAgeMs: 2 * 60 * 60 * 1000 });
}

export async function computeDefaultMapClusters() {
  const rows = await Car.aggregate<{
    _id: { city?: string; address?: string };
    count: number;
    minPrice: number;
  }>([
    { $match: PUBLIC_LISTING_FILTER },
    {
      $group: {
        _id: { city: "$city", address: "$address" },
        count: { $sum: 1 },
        minPrice: { $min: "$price" },
      },
    },
  ]);
  const input: ClusterInput[] = rows.map((r) => ({
    city: r._id.city || "",
    address: r._id.address,
    price: r.minPrice || 0,
    count: r.count,
  }));
  return buildClusters(input);
}

export interface NearbyCluster {
  cluster: MapCluster;
  distanceKm: number;
}

/**
 * Konuma en yakın kümeleri seçer: istenen ilan sayısına ulaşana kadar yakından uzağa.
 * Eskiden her istekte tüm aktif ilanlar (~28 bin) çekilip tek tek konumlandırılıyordu (~2 sn).
 */
export function pickNearestClusters(
  clusters: MapCluster[],
  point: { lat: number; lng: number },
  wanted: number,
  maxClusters = 8
): NearbyCluster[] {
  const sorted = clusters
    .map((cluster) => ({ cluster, distanceKm: distanceKm(point, cluster) }))
    .sort((a, b) => a.distanceKm - b.distanceKm);
  const picked: NearbyCluster[] = [];
  let total = 0;
  for (const item of sorted) {
    if (picked.length >= maxClusters || (total >= wanted && picked.length > 0)) break;
    picked.push(item);
    total += item.cluster.count;
  }
  return picked;
}

export interface NearbyItem {
  _id: string;
  title: string;
  year: number;
  city: string;
  district: string;
  price: number;
  mileage: number;
  imageUrl: string;
  images: string[];
  distanceKm: number;
  approximate: boolean;
}

/**
 * En yakın ilanlar. Aynı ilçedeki ilanların mesafesi eşit olduğundan (konum ilçe merkezinden
 * hesaplanıyor) eşitlikte en yeni ilanlar öne alınır; eskiden sıra rastgele kalıyor, başa
 * 30 yıllık araçlar düşebiliyordu.
 */
export async function findNearbyListings(point: { lat: number; lng: number }, limit: number): Promise<NearbyItem[]> {
  const { clusters } = await getDefaultMapClusters();
  const picked = pickNearestClusters(clusters, point, limit);
  if (picked.length === 0) return [];

  const byKey = new Map(picked.map((p) => [p.cluster.key, p]));
  const cities = [...new Set(picked.map((p) => p.cluster.city))];

  // 1. adım: ilanların ilçe kümesi şehir başına önbellekten (konumdan bağımsız, bkz. cityPlacements); en yakın kümeler,
  // eşitlikte en yeni ilanlar.
  const hits: Array<{ id: string; hit: (typeof picked)[number]; created: number }> = [];
  for (const city of cities) {
    const pl = await cityPlacements(city);
    for (let i = 0; i < pl.ids.length; i++) {
      const hit = pl.keyIdx[i] >= 0 ? byKey.get(pl.keyTable[pl.keyIdx[i]]) : undefined;
      if (hit) hits.push({ id: pl.ids[i], hit, created: pl.created[i] });
    }
  }
  const ranked = hits.sort((a, b) => a.hit.distanceKm - b.hit.distanceKm || b.created - a.created).slice(0, limit);

  // 2. adım: yalnızca gösterilecek ilanların ayrıntısı. Yerleşim önbellekten geldiği için arada satılan/kaldırılan ilan
  // burada süzülür (eskiden yerleşim yenilenene kadar listede kalıyordu).
  const docs = (await Car.find({ ...PUBLIC_LISTING_FILTER, _id: { $in: ranked.map((r) => r.id) } })
    .select("title year city price mileage imageUrl images")
    .slice("images", LIST_IMAGE_LIMIT)
    .lean()) as unknown as Array<{ _id: unknown; title: string; year: number; city: string; price: number; mileage: number; imageUrl: string; images?: string[] }>;
  const docById = new Map(docs.map((d) => [String(d._id), d]));

  return ranked
    .map((r) => {
      const d = docById.get(String(r.id));
      if (!d) return null;
      const c = r.hit.cluster;
      return {
        _id: String(d._id),
        title: d.title,
        year: d.year,
        city: d.city,
        district: c.district ? prettyDistrict(c.district) : "",
        price: d.price,
        mileage: d.mileage,
        imageUrl: d.imageUrl,
        images: d.images || [],
        distanceKm: Math.round(r.hit.distanceKm * 10) / 10,
        approximate: c.level === "province",
      };
    })
    .filter((x): x is NearbyItem => x !== null);
}

/**
 * Mobil "yakınımdaki ilanlar": verilen yarıçap içindeki TÜM ilanlar, sayfa sayfa ve isteğe bağlı
 * araç sınıfı ile sıralama filtresiyle. Eski sürüm en yakın N ilanı alıyordu; kullanıcı yarıçapın
 * dışındaki ilanlara da düşüyordu ve listenin sonu yoktu.
 */
export const NEARBY_SORTS = ["distance", "priceAsc", "priceDesc"] as const;
export type NearbySort = (typeof NEARBY_SORTS)[number];
export const NEARBY_VEHICLE_CLASSES = ["otomobil", "suv-pickup", "minivan-panelvan", "ticari"] as const;
export type NearbyVehicleClass = (typeof NEARBY_VEHICLE_CLASSES)[number];

/** Yarıçap içindeki bir ilanın sıralamada kullanılan özeti. Gövde (başlık, fotoğraf) yalnızca gösterilen sayfa için okunur. */
export interface NearbyCandidate {
  id: string;
  distanceKm: number;
  approximate: boolean;
  district: string;
  price: number;
  created: number;
}

/** Saf sıralama: mesafe ya da fiyat; eşitlikte en yeni ilan öne (aynı kural eski sürümde de vardı). */
export function rankNearbyCandidates(candidates: NearbyCandidate[], sort: NearbySort): NearbyCandidate[] {
  const byDistance = (a: NearbyCandidate, b: NearbyCandidate) => a.distanceKm - b.distanceKm || b.created - a.created;
  if (sort === "priceAsc") return [...candidates].sort((a, b) => a.price - b.price || byDistance(a, b));
  if (sort === "priceDesc") return [...candidates].sort((a, b) => b.price - a.price || byDistance(a, b));
  return [...candidates].sort(byDistance);
}

/** Sayfa dilimi (sayfa numarası 1'den başlar). */
export function pageSlice<T>(items: T[], page: number, pageSize: number): { items: T[]; total: number; hasMore: boolean } {
  const start = (page - 1) * pageSize;
  return { items: items.slice(start, start + pageSize), total: items.length, hasMore: start + pageSize < items.length };
}

/** Bir şehrin yayındaki ilanları sütun düzeninde: kimlik, ilçe kümesi, fiyat, eklenme zamanı, araç sınıfı. */
export interface CityPlacements {
  ids: string[];
  keyTable: string[];
  /** keyTable sırası; ilçe kümesi bulunamayan ilan için -1. */
  keyIdx: number[];
  price: number[];
  created: number[];
  classTable: string[];
  classIdx: number[];
}

/**
 * Şehirdeki ilanların hangi ilçe kümesine düştüğü konumdan bağımsızdır: şehir başına bir kez hesaplanır, bütün
 * kullanıcılar paylaşır. Eskiden her yeni konumda (110 m hücre) yarıçaptaki şehirlerin bütün ilanları adresleriyle
 * yeniden taranıyordu; İstanbul'da (~12 bin ilan) "yakınımdaki ilanlar" 4-10 sn sürüyordu (8 Ara 2026 ölçümü).
 * 15 dk sonra bayat sayılır, 24 saat boyunca anında dönülüp arka planda yenilenir (6 saatti: gece boyu kimse bakmayınca
 * sabah ilk açılış İstanbul'da 7,6 sn sürdü, 9 Ara 2026). Sütun düzeni bellekte İstanbul için ~1,5 MB (nesne dizisinin yarısı kadar).
 * Hesap Render'da da işlemci istiyordu (her ilan için adres → ilçe eşlemesi); büyük şehirleri artık VM motoru yazar.
 */
function cityPlacements(city: string): Promise<CityPlacements> {
  // VM motoru en çok ilanı olan şehirleri yazar (lib/snapshot-jobs.ts); diğer şehirler ilk istekte burada hesaplanıp yazılır.
  return snapshotCached(cityPlacementsSnapshotName(city), CACHE_TTL.long, () => computeCityPlacements(city), {
    maxAgeMs: 3 * 60 * 60 * 1000,
    staleMs: 24 * 60 * 60 * 1000,
  });
}

export function cityPlacementsSnapshotName(city: string): string {
  return `nearby:city:v1:${city}`;
}

export async function computeCityPlacements(city: string): Promise<CityPlacements> {
  const out: CityPlacements = { ids: [], keyTable: [], keyIdx: [], price: [], created: [], classTable: [], classIdx: [] };
  const keyPos = new Map<string, number>();
  const classPos = new Map<string, number>();
  const cursor = Car.find({ ...PUBLIC_LISTING_FILTER, city }, { address: 1, createdAt: 1, price: 1, vehicleClass: 1 })
    .lean<{ _id: unknown; address?: string; price: number; createdAt?: Date; vehicleClass?: string }>()
    .cursor({ batchSize: 1000 });
  try {
    for await (const car of cursor) {
      const key = clusterKeyFor({ city, address: car.address, price: 0 })?.key;
      let k = -1;
      if (key) {
        k = keyPos.get(key) ?? -1;
        if (k < 0) {
          k = out.keyTable.push(key) - 1;
          keyPos.set(key, k);
        }
      }
      const cls = car.vehicleClass ?? "";
      let c = classPos.get(cls);
      if (c === undefined) {
        c = out.classTable.push(cls) - 1;
        classPos.set(cls, c);
      }
      out.ids.push(String(car._id));
      out.keyIdx.push(k);
      out.price.push(car.price);
      out.created.push(car.createdAt ? new Date(car.createdAt).getTime() : 0);
      out.classIdx.push(c);
    }
  } finally {
    await cursor.close();
  }
  return out;
}

/**
 * Yarıçap içindeki ilan adayları. Koordinat yaklaşık olduğundan (ilçe merkezi) 110 m'lik hücreye
 * yuvarlanır; aynı hücredeki kullanıcılar aynı listeyi paylaşır ve sonsuz kaydırmada her sayfada
 * sorgu tekrarlanmaz.
 */
function nearbyCandidates(point: { lat: number; lng: number }, radiusKm: number, vehicleClass?: NearbyVehicleClass) {
  const key = `nearby:pool:v2:${point.lat.toFixed(3)}:${point.lng.toFixed(3)}:${radiusKm}:${vehicleClass ?? "all"}`;
  return cached(key, CACHE_TTL.short, async (): Promise<NearbyPool> => {
    const { clusters } = await getDefaultMapClusters();
    const inRadius = clusters
      .map((cluster) => ({ cluster, distanceKm: distanceKm(point, cluster) }))
      .filter((item) => item.distanceKm <= radiusKm);
    if (inRadius.length === 0) return { candidates: [], withoutDistrict: 0 };

    const byKey = new Map(inRadius.map((p) => [p.cluster.key, p]));
    const cities = [...new Set(inRadius.map((p) => p.cluster.city))];
    const pool: NearbyPool = { candidates: [], withoutDistrict: 0 };
    for (const city of cities) {
      const pl = await cityPlacements(city);
      for (let i = 0; i < pl.ids.length; i++) {
        if (vehicleClass && pl.classTable[pl.classIdx[i]] !== vehicleClass) continue;
        const hit = pl.keyIdx[i] >= 0 ? byKey.get(pl.keyTable[pl.keyIdx[i]]) : undefined;
        if (!hit) continue;
        // İlçesi bilinmeyen ilanın "mesafesi" il merkezine göredir. Bu bir yakınlık bilgisi değil; 10 km sonucuna
        // alınırsa İstanbul'un tamamı merkezde "0 km" görünür. Bu yüzden sayılır ama listelenmez.
        if (hit.cluster.level === "province") {
          pool.withoutDistrict += 1;
          continue;
        }
        pool.candidates.push({
          id: pl.ids[i],
          distanceKm: hit.distanceKm,
          approximate: false,
          district: hit.cluster.district ? prettyDistrict(hit.cluster.district) : "",
          price: pl.price[i],
          created: pl.created[i],
        });
      }
    }
    return pool;
  });
}

/** Yarıçap havuzu: mesafesi güvenilir ilanlar ve mesafesi hesaplanamayan (ilçesiz) ilan sayısı. */
interface NearbyPool {
  candidates: NearbyCandidate[];
  withoutDistrict: number;
}

export interface NearbyPageOptions {
  radiusKm: number;
  page: number;
  pageSize: number;
  sort: NearbySort;
  vehicleClass?: NearbyVehicleClass;
}

export async function findNearbyPage(
  point: { lat: number; lng: number },
  options: NearbyPageOptions
): Promise<{ items: NearbyItem[]; total: number; hasMore: boolean; withoutDistrict: number }> {
  const pool = await nearbyCandidates(point, options.radiusKm, options.vehicleClass);
  const slice = pageSlice(rankNearbyCandidates(pool.candidates, options.sort), options.page, options.pageSize);
  if (slice.items.length === 0) return { items: [], total: slice.total, hasMore: false, withoutDistrict: pool.withoutDistrict };

  // Havuz önbellekten geliyor: arada satılan/kaldırılan ilan sayfada gösterilmez.
  const docs = (await Car.find({ ...PUBLIC_LISTING_FILTER, _id: { $in: slice.items.map((c) => c.id) } })
    .select("title year city price mileage imageUrl images")
    .slice("images", LIST_IMAGE_LIMIT)
    .lean()) as unknown as Array<{ _id: unknown; title: string; year: number; city: string; price: number; mileage: number; imageUrl: string; images?: string[] }>;
  const docById = new Map(docs.map((d) => [String(d._id), d]));

  const items = slice.items.flatMap((c): NearbyItem[] => {
    const d = docById.get(c.id);
    if (!d) return [];
    return [
      {
        _id: String(d._id),
        title: d.title,
        year: d.year,
        city: d.city,
        district: c.district,
        price: d.price,
        mileage: d.mileage,
        imageUrl: d.imageUrl,
        images: d.images || [],
        distanceKm: Math.round(c.distanceKm * 10) / 10,
        approximate: c.approximate,
      },
    ];
  });
  return { items, total: slice.total, hasMore: slice.hasMore, withoutDistrict: pool.withoutDistrict };
}
