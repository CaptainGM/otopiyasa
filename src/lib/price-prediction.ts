import { Car } from "@/models/Car";
import { cached } from "@/lib/cache";
import { derivePainted, effectivePaintChange, heavyDamageRecord } from "@/lib/damage-effective";
import { parseDamageReport } from "@/lib/damage-report";
import { listingVariantKey } from "@/lib/listing-variant";
import { fitLinear } from "@/lib/linear-fit";
import { modelEffects } from "@/lib/depreciation";
import { PUBLIC_LISTING_FILTER } from "@/lib/listing-visibility";
import { normalizeTransmission } from "@/lib/vehicle-attrs";
import { normalizeFuelType } from "@/lib/normalize-fuel";
import { turkishSearchRegex, levenshtein, extractVehicleTokens, calculateTitleMatchScore } from "@/lib/utils";
import { modelFamilyRegex } from "@/lib/model-family";
import { MAX_COMPARABLE_YEAR_GAP, similarQuery } from "@/lib/comparables";
import { BRAND_MODEL_INDEX } from "@/lib/query-hints";

export { derivePainted, fitLinear };

export type Condition = "clean" | "painted" | "damaged";

/**
 * Toplu hesaplama belleği: market-snapshot her ilanın adil değerini aynı predictPrice ile hesaplar (kartlar, ilan
 * sayfası ve fırsatlar tek sayıyı göstersin diye). Aynı marka/model için eğitim ve emsal sorguları ilan başına
 * tekrar atılmasın diye withPredictionMemo içinde sonuçlar geçici olarak paylaşılır. Dizler salt okunur kullanılır.
 */
let queryMemo: Map<string, Promise<unknown>> | null = null;

/**
 * Toplu hesap dışında (tahmin formu, satış tahmini, ilan sayfası) aynı sorgular 10 dk sunucu önbelleğinden paylaşılır: formda
 * km ya da yıl değiştirip yeniden tahmin edince aynı modelin 800 eğitim satırı her seferinde yeniden okunuyordu (canlıda ikinci
 * tahmin bile 0,5-0,9 sn). Diziler burada da salt okunur kullanılır; 10 dk'lık gecikme tahmini etkilemez.
 */
const SINGLE_REQUEST_CACHE_MS = 10 * 60 * 1000;

function memo<T>(key: string, fn: () => Promise<T>): Promise<T> {
  if (!queryMemo) return cached(`predict:${key}`, SINGLE_REQUEST_CACHE_MS, fn, SINGLE_REQUEST_CACHE_MS);
  const hit = queryMemo.get(key);
  if (hit) return hit as Promise<T>;
  const pending = fn();
  queryMemo.set(key, pending);
  return pending;
}

export async function withPredictionMemo<T>(fn: () => Promise<T>): Promise<T> {
  queryMemo = new Map();
  try {
    return await fn();
  } finally {
    queryMemo = null;
  }
}

export interface ComparableCar {
  _id: string;
  title: string;
  brand: string;
  model: string;
  year: number;
  mileage: number;
  price: number;
}

export interface PricePrediction {
  predictedPrice: number;
  
  method: "segment" | "brand+model" | "brand" | "global" | "average";
  sampleSize: number;
  /** Daha geniş regresyon havuzu (marka/genel); emsal sayısı değildir. */
  trainingSampleSize?: number;
  r2: number | null;
 
  outliersRemoved?: number;
  
  segmentSize?: number;
  /** Tahmini besleyen arşiv ilanı sayısı (düşük ağırlıkla; emsal sayısına girmez). */
  archivedUsed?: number;
  /** Tahminin dayandığı emsal kümesi: aynı donanım ("paket") ya da model geneli ("model"). */
  basis?: "paket" | "model";
 
  comparableRange?: { min: number; max: number };
  
  comparables: ComparableCar[];
  
  matchedModel?: string;
  
  lowerBound?: number;
 
  upperBound?: number;
  
  annualDepreciationPct?: number;
  
  coeffs?: number[];
 
  medians?: FeatureMedians;
  
  logStd?: number;
  /** Paket sapması (log ölçeği) ve onu besleyen aynı paketteki satır sayısı; uygulanmadıysa yok. */
  variantShift?: number;
  variantSamples?: number;
  /** Hedef yıla yakın eğitim satırlarının modele göre dağınıklığı (fiyat aralığı için; bkz. localResidualStats). */
  local?: LocalResidualStats;
}

/** Hedefin model yılına yakın eğitim satırlarında log(fiyat) − model tahmini kalıntılarının özeti. */
export interface LocalResidualStats {
  /** Kalıntıların medyan mutlak değeri (log ölçeği; 0,05 ≈ %5). */
  medAbs: number;
  /** Ağırlıklı kalıntı ortalaması (yerel sapma; modelin bu yılda sistematik olarak altta/üstte kalması). */
  bias: number;
  /** Kullanılan satır sayısı ve yıl penceresi (±1, az satırda ±2). */
  rows: number;
  gap: number;
}

export interface TrainingRow {
  year: number;
  mileage: number;
  price: number;
  damaged: number;
  painted: number;
  
  engineSize: number | null;
 
  horsepower: number | null;
  /** 1/0; vites ya da yakıt kaynakta bilinmiyorsa null (segmentin bilinen oranıyla doldurulur). */
  automatic: number | null;
  diesel: number | null;
  /** Eğitimdeki payı: aktif ilan 1; arşivdeki (satılmış/kaldırılmış) ilan yaşına göre 0–0,5. Yoksa 1. */
  weight?: number;
  /** Arşivden gelen satır: emsal sayısına ve kullanıcıya gösterilen sayılara girmez. */
  archived?: boolean;
  /** Aktif ilanın kimliği: ilanın kendi adil değeri hesaplanırken kendisi eğitimden çıkarılır (bkz. predictPrice excludeId). */
  id?: string;
  /** İlanın paketi (motor + donanım; bkz. listing-variant.ts). Bilinmiyorsa null. */
  variant?: string | null;
  /** Hasar derecesi (bkz. DamageDetail); verilmezse ikili "painted" kullanılır. */
  changedParts?: number;
  paintedParts?: number;
  localParts?: number;
  /** Boya/değişen bilgisi hiç yok (kaynak da açıklama da sessiz): 1. */
  paintUnknown?: number;
  /** Arşiv satırının yaşı (gün); piyasa kayması düzeltmesi için. */
  ageDays?: number;
}

/** Etkin boya/değişen özetinden parça sayıları. Adet yazmayan "boyalı var" beyanında sayılar 0, painted bayrağı 1 kalır. */
export interface DamageDetail {
  changedParts: number;
  paintedParts: number;
  localParts: number;
  paintUnknown: number;
}

export function damageDetail(paintChange: string | null | undefined): DamageDetail {
  const r = parseDamageReport(paintChange);
  return {
    changedParts: r.changed,
    paintedParts: r.painted,
    localParts: r.localPainted,
    paintUnknown: r.unknown ? 1 : 0,
  };
}

/**
 * Tahmin ayarları (geriye dönük testte denenir; canlı sistem DEFAULT_TUNING ile çalışır).
 *  - packageFilter: aynı motor/vites/yakıttaki emsaller yeterliyse yalnızca onlarla eğit.
 *  - variantK: paket sapması (aynı paketteki ilanların modele göre ortalama farkı) için büzülme sabiti; null kapalı.
 *  - damage: "binary" boyalı 0/1; "graded" değişen/boyalı/lokal sayıları ve bilgisi olmayan ilan ayrı.
 *  - archiveDriftPerMonth: arşiv fiyatı aylık bu oranla bugüne taşınır (0 kapalı).
 *  - activeLimit: aile katmanında eğitime alınan en güncel aktif ilan sayısı.
 *  - anchorMaxSamples: emsal çıpası yalnızca emsal sayısı bunun altındaysa uygulanır (null: her zaman).
 *  - gradedMinRows: dereceli hasar 4 sütun ekler; bundan az satırlı eğitimde ikili hasar sütunlarıyla kurulur.
 *
 * Seçim (6 Ara 2026, scratch/backtest-h.ts; ilan ve kopyası gizlenerek, canlı predictFromTiers ile). ±%10 içinde, eski ayar → yeni:
 * rastgele 3.000 ilan (iki ayrı tohum) %62,1 → %69,3 ve %63,7 → %69,0; son 14 günde eklenen 2.516 ilan (yalnız öncesindeki veriyle)
 * %67,7 → %73,5. Medyan hata %7,1 → %5,9. Adım adım (1. tohum): dereceli hasar +1,6; paket sapması (k=3-4) +2,0-2,7; ikisi birlikte
 * +4,7; motor/vites filtresini kaldırmak +1,7 (filtre segmenti bölüp küçük örneklemle eğitiyordu; motor ve vites zaten regresyonda);
 * 200 → 800 aktif ilan +0,7 (çok ilanlı modellerde 200 satır tüm yıllara dağılıyor, hedef yıla 20 satır kalıyordu); çıpa yalnız
 * 30 emsalin altında +1,3 (30+ emsalde regresyon emsal ortasından isabetli: 71,9 → 73,6). Dereceli hasar 4 sütun eklediği için
 * 30 satırdan küçük eğitimde ikili hasarla kurulur (8-13 satırlı segment hiç kurulamıyordu; 3-11 emsal kademesinde 2. tohumda
 * %41,9 → %45,3, diğerlerinde fark yok). Arşiv fiyat kayması (aylık %1) ve emsal listesinde aynı paket önceliği kazanç getirmedi,
 * alınmadı.
 */
export interface PredictTuning {
  packageFilter: boolean;
  variantK: number | null;
  damage: "binary" | "graded";
  archiveDriftPerMonth: number;
  activeLimit: number;
  anchorMaxSamples: number | null;
  gradedMinRows: number;
  /** Dereceli hasarda adetsiz "boyalı" satırına segmentin ortalama adedi verilir. */
  fillPaintCounts: boolean;
}

export const DEFAULT_TUNING: PredictTuning = {
  packageFilter: false,
  variantK: 3,
  damage: "graded",
  archiveDriftPerMonth: 0,
  activeLimit: 800,
  anchorMaxSamples: 30,
  gradedMinRows: 30,
  fillPaintCounts: true,
};

/** Değişiklikten önceki ayar (geriye dönük testte karşılaştırma için). */
export const LEGACY_TUNING: PredictTuning = {
  packageFilter: true,
  variantK: null,
  damage: "binary",
  archiveDriftPerMonth: 0,
  activeLimit: 200,
  anchorMaxSamples: null,
  gradedMinRows: 0,
  fillPaintCounts: false,
};


const CURRENT_YEAR = new Date().getFullYear();


export function carAge(year: number): number {
  return Math.max(0, CURRENT_YEAR - year);
}

export interface FeatureInput {
  year: number;
  mileage: number;
  damaged: number;
  painted: number;
  engineSize?: number | null;
  horsepower?: number | null;
  automatic?: number | null;
  diesel?: number | null;
  variant?: string | null;
  changedParts?: number;
  paintedParts?: number;
  localParts?: number;
  paintUnknown?: number;
}


export interface FeatureMedians {
  engineSize: number;
  horsepower: number;
  /** Vitesi/yakıtı bilinen satırlarda otomatik ve dizel oranı (0-1). */
  automatic: number;
  diesel: number;
  /** Adedi bilinen boyalı/değişenli satırlarda ortalama değişen, boyalı ve lokal boyalı adedi (adetsiz "boyalı" beyanı için). */
  changedParts?: number;
  paintedParts?: number;
  localParts?: number;
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function featureMedians(rows: TrainingRow[]): FeatureMedians {
  return {
    engineSize: median(
      rows.map((r) => r.engineSize).filter((v): v is number => !!v && v > 0)
    ),
    horsepower: median(
      rows.map((r) => r.horsepower).filter((v): v is number => !!v && v > 0)
    ),
    automatic: knownShare(rows.map((r) => r.automatic)),
    diesel: knownShare(rows.map((r) => r.diesel)),
    ...meanPaintCounts(rows),
  };
}

/** Adedi bilinen boyalı/değişenli satırların ortalama parça adetleri (sınırlanmış; bkz. toFeatures). */
function meanPaintCounts(rows: TrainingRow[]): Pick<FeatureMedians, "changedParts" | "paintedParts" | "localParts"> {
  let n = 0;
  let changed = 0;
  let painted = 0;
  let local = 0;
  for (const r of rows) {
    const c = Math.min(r.changedParts ?? 0, 6);
    const p = Math.min(r.paintedParts ?? 0, 10);
    const l = Math.min(r.localParts ?? 0, 6);
    if (c + p + l === 0) continue;
    n++;
    changed += c;
    painted += p;
    local += l;
  }
  return n ? { changedParts: changed / n, paintedParts: painted / n, localParts: local / n } : { changedParts: 0, paintedParts: 0, localParts: 0 };
}

/** Bilinen (null olmayan) 1/0 değerlerin ortalaması; hiç bilinen yoksa 0. */
function knownShare(values: Array<number | null | undefined>): number {
  const known = values.filter((v): v is number => v === 0 || v === 1);
  return known.length ? known.reduce((a, b) => a + b, 0) / known.length : 0;
}


function toFeatures(r: FeatureInput, medians: FeatureMedians, tuning: PredictTuning = DEFAULT_TUNING): number[] {
  const age = carAge(r.year);
  const engine = r.engineSize && r.engineSize > 0 ? r.engineSize : medians.engineSize;
  const hp = r.horsepower && r.horsepower > 0 ? r.horsepower : medians.horsepower;
  const base = [
    1,
    age,
    age * age,
    r.mileage / 1000,
    r.damaged,
    r.painted,
    engine,
    hp / 100,
    // Bilinmeyen vites/yakıt "manuel/benzinli" sayılmaz; segmentteki bilinen oranla doldurulur.
    r.automatic ?? medians.automatic,
    r.diesel ?? medians.diesel,
  ];
  if (tuning.damage !== "graded") return base;
  // Hasar derecesi: aynı "boyalı" sınıfında 1 lokal boya ile 3 değişen parça ayrışır. Uç adetler sınırlanır (yazım hatası, tamamı boyalı).
  // Boyalı ama adedi bilinmiyorsa (adetsiz "boyalı var" beyanı, formda şema doldurulmadan "Boyalı / Değişen" seçimi) segmentteki
  // adetli boyalı ilanların ortalama adedi kullanılır; yoksa adetsiz satır "0 parça boyalı" gibi fiyatlanıp yüksek kalıyordu.
  const counted = (r.changedParts ?? 0) + (r.paintedParts ?? 0) + (r.localParts ?? 0) > 0;
  const fill = tuning.fillPaintCounts && r.painted === 1 && !counted;
  return [
    ...base,
    fill ? medians.changedParts ?? 0 : Math.min(r.changedParts ?? 0, 6),
    fill ? medians.paintedParts ?? 0 : Math.min(r.paintedParts ?? 0, 10),
    fill ? medians.localParts ?? 0 : Math.min(r.localParts ?? 0, 6),
    r.paintUnknown ?? 0,
  ];
}

/** İkili hasar düzenindeki öznitelik sayısı (toFeatures "base"). */
const BINARY_FEATURE_COUNT = 10;

/** Katsayı dizisinin uzunluğu modelin hangi öznitelik düzeniyle kurulduğunu söyler (küçük segment ikili hasarla kurulabilir). */
function tuningForCoeffs(coeffs: number[], tuning: PredictTuning): PredictTuning {
  return tuning.damage === "graded" && coeffs.length === BINARY_FEATURE_COUNT ? { ...tuning, damage: "binary" } : tuning;
}

interface TrainingDoc {
  _id?: { toString(): string };
  sourceSite?: string;
  listingUrl?: string;
  title?: string;
  year: number;
  mileage: number;
  price: number;
  city?: string | null;
  damageFlag?: boolean;
  paintChange?: string;
  descDamage?: { summary?: string } | null;
  features?: {
    engineSize?: number;
    horsepower?: number;
    transmission?: string;
    fuelType?: string;
  };
}

/**
 * Eğitim verisi: onay bekleyen ve reddedilen (denetimden geçmemiş) üye ilanları hiçbir zaman kullanılmaz.
 * Arşivdeki (satılmış/kaldırılmış) ilanlar yalnızca istatistik içindir ve kullanıcıya gösterilmez.
 */
const UNMODERATED_EXCLUDED = { moderationStatus: { $nin: ["pending", "rejected"] } } as const;
/** Fiyatı ya da kilometresi yazım hatası gibi görünen kayıtlar (bkz. price-plausibility.ts) eğitim verisine ve emsale girmez. */
const NOT_SUSPECT = { priceSuspect: { $ne: true }, mileageSuspect: { $ne: true }, segmentSuspect: { $ne: true } } as const;

/** Aynı ilanın birden fazla kez yayınlanması (yıl, km, fiyat, şehir) eğitimde ve emsalde tek sayılır: emsal sayısı ve ortalama şişmez. */
export function uniqueListings<T extends { year: number; mileage: number; price: number; city?: string | null }>(docs: T[]): T[] {
  const seen = new Set<string>();
  return docs.filter((doc) => {
    const key = `${doc.year}|${doc.mileage}|${doc.price}|${doc.city ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Aynı aracın başka bir ilanı mı (kopya): aynı model yılı, km farkı en çok 800, fiyat farkı en çok %2. Fiyatlanan ilanın kopyası
 * kendi adil değerine girerse değer ilanın fiyatına yapışır (bkz. predictPrice selfPrice).
 */
export function isTwinListing(
  target: { year: number; mileage: number; price: number },
  row: { year: number; mileage: number; price: number }
): boolean {
  return row.year === target.year && Math.abs(row.mileage - target.mileage) <= 800 && Math.abs(row.price - target.price) <= 0.02 * target.price;
}

/** İlanın donanımı (motor, yakıt, vites, beygir): aynı paketteki emsaller tahmini öne çıkarır. */
export interface PackageFeatures {
  engineSize?: number | null;
  horsepower?: number | null;
  transmission?: string | null;
  fuelType?: string | null;
}

/** Aynı donanımda en az bu kadar (ağırlıklı) emsal yoksa tahmin model genelinden yapılır. */
export const MIN_PACKAGE_TRAINING = 12;

function packageInputOf(features?: PackageFeatures): Pick<FeatureInput, "engineSize" | "horsepower" | "automatic" | "diesel"> {
  const electric = (features?.fuelType || "").toLocaleLowerCase("tr-TR").startsWith("elektrik");
  const engine = electric ? 0 : features?.engineSize && features.engineSize >= 0.5 ? features.engineSize : null;
  return {
    engineSize: engine,
    horsepower: features?.horsepower && features.horsepower > 0 ? features.horsepower : null,
    automatic: gearIndicator(features?.transmission ?? undefined),
    diesel: dieselIndicator(features?.fuelType ?? undefined),
  };
}

/** Eğitim satırı ilanın donanımıyla aynı mı; bilinen alanlar karşılaştırılır, bilinmeyen alan eşleşmeyi bozmaz. */
export function rowMatchesPackage(row: TrainingRow, input: FeatureInput): boolean {
  const same = (a?: number | null, b?: number | null) => a == null || b == null || a === b;
  if (input.engineSize != null && row.engineSize != null && Math.abs(input.engineSize - row.engineSize) > 0.1) return false;
  if (!same(input.automatic, row.automatic) || !same(input.diesel, row.diesel)) return false;
  if (input.horsepower != null && row.horsepower != null) {
    const allowed = Math.max(input.horsepower, row.horsepower) * 0.1;
    if (Math.abs(input.horsepower - row.horsepower) > allowed) return false;
  }
  return true;
}

/** İlanın donanım bilgisi var mı (motor, vites ya da yakıttan en az biri). */
function hasPackage(input: FeatureInput): boolean {
  return input.engineSize != null || input.automatic != null || input.diesel != null;
}

function gearIndicator(raw?: string): number | null {
  const gear = normalizeTransmission(raw);
  return gear === null ? null : gear === "Manuel" ? 0 : 1;
}

function dieselIndicator(raw?: string): number | null {
  const fuel = normalizeFuelType(raw);
  return fuel === "Bilinmiyor" ? null : fuel === "Dizel" ? 1 : 0;
}

/** Marka + durum filtresi varken planlayıcı updatedAt indeksini seçip nadir markada tüm koleksiyonu tarıyordu (2 sn); marka+model indeksi süzmeyi anahtarlarda yapar. */
const BRAND_INDEX_HINT = BRAND_MODEL_INDEX;

/** Eğitim satırına girecek alanlar (aktif ve arşiv aynı). */
const TRAINING_SELECT = "year mileage price city sourceSite listingUrl title damageFlag paintChange descDamage.summary features";

/** Kayıttan eğitim satırının ortak alanları: durum, hasar derecesi, donanım, paket. */
function trainingRowOf(d: TrainingDoc): TrainingRow {
  const paint = effectivePaintChange(d).paintChange;
  return {
    year: d.year,
    mileage: d.mileage,
    price: d.price,
    // Ağır hasar kaydı; kurumsal kaynakların her tramer kaydında koyduğu işaret sayılmaz (bkz. heavyDamageRecord).
    damaged: heavyDamageRecord(d) ? 1 : 0,
    painted: derivePainted(paint),
    ...damageDetail(paint),
    engineSize: d.features?.engineSize ?? null,
    horsepower: d.features?.horsepower ?? null,
    automatic: gearIndicator(d.features?.transmission),
    diesel: dieselIndicator(d.features?.fuelType),
    variant: listingVariantKey(d),
  };
}

async function loadTrainingRows(
  filter: Record<string, unknown>,
  limit: number
): Promise<TrainingRow[]> {
  const query = Car.find({ ...filter, ...UNMODERATED_EXCLUDED, ...NOT_SUSPECT })
    .sort({ updatedAt: -1 })
    .select(TRAINING_SELECT)
    .limit(limit);
  // Marka düz metin olduğunda da (model katmanı) ipucu verilir: plan ara ara güncelleme indeksine kayıyordu (Megane 0,67 → 0,15 sn).
  if (filter.status !== undefined && filter.brand !== undefined) query.hint(BRAND_INDEX_HINT);
  const docs = uniqueListings(await query.lean<TrainingDoc[]>());
  return docs
    .filter((d) => d.price > 0 && d.year > 1900 && d.mileage >= 0)
    .map((d) => ({ ...trainingRowOf(d), id: d._id ? d._id.toString() : undefined }));
}


/**
 * ARŞİV İLANLARI (satılmış/kaldırılmış) tahmini besler, yaşlandıkça etkisi azalır. Kullanıcının takvimi: arşive girişten sonraki ilk 30
 * gün ağırlık 1,0; sonraki her 30 günde 0,1 azalır (2. ay 0,9 ... 6. ay 0,5); 180 günden eskisi hiç etkilemez (eski fiyatlar bugünün
 * piyasasını bozmasın; "6 ayda ahım şahım zam gelmez" varsayımı). Sıfır km araçlar arşivden alınmaz (liste fiyatı zamlarla değişir).
 * Arşiv satırları kullanıcıya emsal olarak gösterilmez ve emsal sayısına girmez.
 *
 * Dayanak (8 Eki 2026, 2.200 aktif ilanı tek tek gizleyip tahmin ettirerek, iki ayrı rastgele örnek): bu takvimle medyan hata %8,9 → %8,2
 * ve ±%10 içinde %54 → %58; 3–7 ilanlı modellerde ±%10 içinde %43 → %51, 8–29 ilanlı modellerde %55 → %60. Eski davranışta marka ve genel
 * katmanlar arşivi yaşa bakmadan tam ağırlıkla karıştırıyordu ve kazanç sağlamıyordu. Arşiv tarihi (removedAt) 30 Eylül'den önce
 * yazılmadığı için eski kayıtların yaşı oluşturulma tarihinden sayılır (bkz. archiveAgeDays); önceden güncelleme tarihi kullanıldığı için
 * tüm arşiv yeni görünüyordu.
 */
export const ARCHIVE_MAX_AGE_DAYS = 180;
export const ARCHIVE_MIN_KM = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const ARCHIVE_MONTH_DAYS = 30;
const ARCHIVE_MONTHLY_DROP = 0.1;

export function archiveWeight(ageDays: number, maxAgeDays = ARCHIVE_MAX_AGE_DAYS): number {
  if (!Number.isFinite(ageDays) || ageDays < 0 || ageDays >= maxAgeDays) return 0;
  const months = Math.floor(ageDays / ARCHIVE_MONTH_DAYS);
  return Math.max(0, Math.round((1 - ARCHIVE_MONTHLY_DROP * months) * 100) / 100);
}

/**
 * Arşiv yaşı (gün). Arşive alınma tarihi (removedAt) varsa o kullanılır. 30 Eylül'den önce arşivlenen eski kayıtlarda bu alan yok ve
 * arşiv anı bilinmiyor: yaş, ilanın oluşturulma tarihinden (createdAt) sayılır. Arşiv anı oluşturulmadan sonradır; bu yüzden tarihsiz
 * kayıt gerçekte olduğundan eski sayılır ve ağırlığı hep düşük kalır (yaşı olduğundan genç göstermez).
 */
export function archiveAgeDays(doc: { removedAt?: Date | null; createdAt?: Date | null }, now = Date.now()): number {
  const when = doc.removedAt ?? doc.createdAt;
  if (!when) return Infinity;
  return (now - new Date(when).getTime()) / DAY_MS;
}

type ArchivedDoc = TrainingDoc & { removedAt?: Date; createdAt?: Date };

async function loadArchivedRows(identity: Record<string, unknown>, limit: number, now = Date.now()): Promise<TrainingRow[]> {
  const since = new Date(now - ARCHIVE_MAX_AGE_DAYS * DAY_MS);
  const query = Car.find({
    ...identity,
    ...UNMODERATED_EXCLUDED,
    ...NOT_SUSPECT,
    status: "removed",
    price: { $gt: 0 },
    mileage: { $gte: ARCHIVE_MIN_KM },
    // Arşive girme tarihi: removedAt (yeni kayıtlarda); eski kayıtlarda yoksa oluşturulma tarihi (bkz. archiveAgeDays).
    $and: [{ $or: [{ removedAt: { $gte: since } }, { removedAt: { $exists: false }, createdAt: { $gte: since } }] }],
  })
    // Sıralama yaşın kullandığı tarihle aynı: önce arşiv tarihi olanlar (yeniden eskiye), sonra tarihsizler (oluşturulmaya göre).
    .sort({ removedAt: -1, createdAt: -1 })
    .select(`${TRAINING_SELECT} removedAt createdAt`)
    .limit(limit);
  // Marka filtresi varken planlayıcı updatedAt sıralama indeksini seçip nadir markada (3 kayıt) 28 bin arşiv kaydını tek tek
  // tarıyordu (2,4 sn); marka+model indeksi regex'i anahtarlar üzerinde süzer.
  if (identity.brand !== undefined) query.hint(BRAND_INDEX_HINT);
  const docs = uniqueListings(await query.lean<ArchivedDoc[]>());
  const rows: TrainingRow[] = [];
  for (const d of docs) {
    if (!(d.price > 0) || !(d.year > 1900) || !(d.mileage >= ARCHIVE_MIN_KM)) continue;
    const ageDays = archiveAgeDays(d, now);
    const weight = archiveWeight(ageDays);
    if (weight <= 0) continue;
    rows.push({ ...trainingRowOf(d), weight, archived: true, ageDays });
  }
  return rows;
}

/** Arşiv fiyatını aylık piyasa kaymasıyla bugüne taşır (ayar kapalıysa satırlar aynen döner). */
export function withArchiveDrift(rows: TrainingRow[], perMonth: number): TrainingRow[] {
  if (!perMonth) return rows;
  return rows.map((r) =>
    r.archived && r.ageDays !== undefined && Number.isFinite(r.ageDays)
      ? { ...r, price: r.price * Math.exp(perMonth * (r.ageDays / 30)) }
      : r
  );
}

/** Bir katmanın eğitim satırları: önce aktif ilanlar (tam ağırlık), ardından yaşa göre azalan ağırlıkla arşiv ilanları. */
async function loadTier(
  identity: Record<string, unknown>,
  activeLimit: number,
  archiveLimit: number,
  /** Aktif ilan sayısı bunu geçtiyse arşiv sorgulanmaz: geriye dönük testte (2.200 ilan) çok ilanlı modellerde kazanç <1 puandı. */
  skipArchiveAbove = Number.POSITIVE_INFINITY,
  /** Arşiv için daha dar bir eşleşme (başlık regex'i arşivde pahalı bir tarama olduğundan atlanır). */
  archiveIdentity: Record<string, unknown> = identity
): Promise<TrainingRow[]> {
  const active = await loadTrainingRows({ ...identity, status: "active" }, activeLimit);
  if (active.length >= skipArchiveAbove) return active;
  return [...active, ...(await loadArchivedRows(archiveIdentity, archiveLimit))];
}

/** Segmentte (marka + model) bu kadar aktif ilan varsa arşiv gerekmez. */
const SEGMENT_SKIP_ARCHIVE_ABOVE = 60;

/** Ağırlıkların toplamı: arşiv satırları aktiften az saydığı için örneklem büyüklüğü ölçüsü olarak satır sayısından doğrudur. */
export function effectiveSampleSize(rows: TrainingRow[]): number {
  return rows.reduce((sum, r) => sum + (r.weight ?? 1), 0);
}

async function loadComparables(
  brand: string,
  model: string,
  year: number,
  mileage: number,
  limit = 5,
  title?: string,
  vehicleClass?: string,
  excludeId?: string,
  isTwin?: (row: { year: number; mileage: number; price: number }) => boolean
): Promise<ComparableCar[]> {
  const classFilter = vehicleClass ? { vehicleClass: vehicleClass === "otomobil" ? { $in: ["otomobil", null] } : vehicleClass } : {};
  const shared = await memo(`cmp:${brand}|${model}|${vehicleClass || "all"}`, () => fetchComparableDocs(brand, model, classFilter));
  // Paylaşılan (önbellekteki) dizi değiştirilmez; ilan ve kopyası kendi emsali olmaz.
  const docs = excludeId || isTwin ? shared.filter((d) => d._id.toString() !== excludeId && !isTwin?.(d)) : shared;
  if (docs.length === 0) return [];
  return rankComparables(docs, brand, model, year, mileage, limit, title);
}

type ComparableDoc = { _id: { toString(): string }; title: string; brand: string; model: string; year: number; mileage: number; price: number };

async function fetchComparableDocs(brand: string, model: string, classFilter: Record<string, unknown> = {}): Promise<ComparableDoc[]> {
  // 1. Önce indeksli doğrudan eşleşme (5ms - Atlas M0 dostu)
  // Kullanıcıya gösterilen benzer ilanlar: yalnızca herkese açık (aktif + onaylı) olanlar.
  let docs = await Car.find({
    brand,
    model: modelFamilyRegex(model, brand),
    ...classFilter,
    ...PUBLIC_LISTING_FILTER,
  })
    .sort({ createdAt: -1 })
    .select("title brand model year mileage price city")
    .limit(100)
    .hint(BRAND_INDEX_HINT)
    .lean<{ _id: { toString(): string }; title: string; brand: string; model: string; year: number; mileage: number; price: number; city?: string | null }[]>();

  // Yeterli emsal bulunamazsa regex ile genişlet
  if (docs.length < 5) {
    docs = await Car.find({
      brand: { $regex: turkishSearchRegex(brand), $options: "i" },
      ...classFilter,
      ...PUBLIC_LISTING_FILTER,
      $or: [
        { model: { $regex: turkishSearchRegex(model), $options: "i" } },
        { title: { $regex: turkishSearchRegex(model), $options: "i" } },
      ],
    })
      .sort({ createdAt: -1 })
      .select("title brand model year mileage price city")
      .limit(100)
      .hint(BRAND_INDEX_HINT)
      .lean<{ _id: { toString(): string }; title: string; brand: string; model: string; year: number; mileage: number; price: number; city?: string | null }[]>();
  }

  return uniqueListings(docs);
}

function rankComparables(
  docs: ComparableDoc[],
  brand: string,
  model: string,
  year: number,
  mileage: number,
  limit: number,
  title?: string
): ComparableCar[] {
  // %100 Jenerik alt-model, paket ve donanım ayrıştırması (tüm marka/modeller için evrensel)
  const targetTokens = extractVehicleTokens(title || "", brand, model);

  const scored = docs.map((d) => {
    const matchScore = calculateTitleMatchScore(targetTokens, d.title || "");
    // Eşleşen her özgün alt-model/paket belirteci (örn: "320i", "110", "comfortline", "amg") mesafeyi kısaltır
    const tokenBonus = matchScore * 50000;

    const yearDiff = Math.abs(d.year - year);
    const yearPenalty = yearDiff * 30000;
    const kmPenalty = Math.abs(d.mileage - mileage) / 10;

    return {
      _id: d._id.toString(),
      title: d.title,
      brand: d.brand,
      model: d.model,
      year: d.year,
      mileage: d.mileage,
      price: d.price,
      _dist: yearPenalty + kmPenalty - tokenBonus,
    };
  }).sort((a, b) => a._dist - b._dist);

  // En yakın adaylar içindeki aşırı uç fiyatları (örn: 36.5M) yerel olarak ele
  const topSlice = scored.slice(0, Math.min(12, scored.length));
  const slicePrices = topSlice.map((c) => c.price).filter((p) => p > 0);
  const med = median(slicePrices);
  const inliers = med > 0
    ? topSlice.filter((c) => c.price >= med * 0.4 && c.price <= med * 2.2)
    : topSlice;

  const result = inliers.length >= 2 ? inliers : topSlice;
  return result.slice(0, limit).map(({ _dist, ...rest }) => rest);
}

const MIN_SAMPLE_FOR_REGRESSION = 8;

function conditionFlags(condition: Condition): { damaged: number; painted: number } {
  if (condition === "damaged") return { damaged: 1, painted: 1 };
  if (condition === "painted") return { damaged: 0, painted: 1 };
  return { damaged: 0, painted: 0 };
}


/**
 * Modelin pratikte yıllık değer kaybı (%): Değer Kaybı sayfasındaki "Pratikte yıllık" ile aynı tanım ve aynı hesap (yaşın etkisi +
 * yılda ~15 bin km; bkz. depreciation.ts modelEffects). Eskiden burada yalnızca yaşa bakan ayrı bir regresyon vardı: aynı model için
 * fiyat tahmini sayfası ve Değer Kaybı sayfası farklı oran gösteriyordu (6 Ara 2026, Corolla: %5,7 / %4,4 / %6,1). Örnek
 * yetersizse (15 ilandan az) ya da sonuç tutarsızsa null.
 *
 * Buradaki satırlar eğitim örneğidir (ailenin en son güncellenen 200 ilanı); Değer Kaybı sayfası ailenin tüm yayındaki ilanlarını
 * kullanır. Fiyat tahmini ucu bu yüzden sayfanın oranını gönderir (family-depreciation.ts) ve bu değeri yalnızca o hesap
 * yapılamazsa kullanır (125 ailede fark medyan 0, %90'lık 0,2 puan; en büyüğü Egea'da %6,2 / %5,4).
 */
export function annualDepreciation(rows: TrainingRow[]): number | null {
  return modelEffects(
    rows.map((r) => ({
      year: r.year,
      mileage: r.mileage,
      price: r.price,
      condition: r.damaged ? ("damaged" as const) : r.painted ? ("painted" as const) : ("clean" as const),
    }))
  ).typicalAnnualLossPct;
}

const norm = (s: string) => s.toLocaleLowerCase("tr-TR").trim();



export async function resolveModel(brand: string, model: string, vehicleClass?: string): Promise<string> {
  return memo(`resolve:${brand}|${model}|${vehicleClass || "all"}`, () => resolveModelUncached(brand, model, vehicleClass));
}

async function resolveModelUncached(brand: string, model: string, vehicleClass?: string): Promise<string> {
  const input = model.trim();
  if (!input) return model;
  const classFilter = vehicleClass ? { vehicleClass: vehicleClass === "otomobil" ? { $in: ["otomobil", null] } : vehicleClass } : {};

  // Formdan gelen ad çoğunlukla veritabanındakiyle birebir aynı: düz eşleşme indeks aralığını daraltır (~2 ms). Büyük/küçük harf
  // duyarsız regex marka/model indeksinin tamamını geziyor (~165 ms), yalnızca birebir eşleşme yoksa denenir.
  if (await Car.exists({ brand, model: input, ...classFilter })) return input;
  const exists = await Car.exists({
    brand: { $regex: `^${turkishSearchRegex(brand)}$`, $options: "i" },
    model: { $regex: `^${turkishSearchRegex(input)}$`, $options: "i" },
    ...classFilter,
  });
  if (exists) return input;

  const models = (await Car.distinct("model", {
    brand: { $regex: turkishSearchRegex(brand), $options: "i" },
    ...classFilter,
  })) as string[];
  if (models.length === 0) return input;

  const target = norm(input);
  if (models.some((m) => norm(m) === target)) return input;

  let best: string | null = null;
  let bestDist = Infinity;
  for (const m of models) {
    const d = levenshtein(target, norm(m));
    if (d < bestDist) {
      bestDist = d;
      best = m;
    }
  }

  const threshold = Math.max(2, Math.floor(target.length * 0.34));
  return best && bestDist <= threshold ? best : input;
}

export async function predictPrice(
  brand: string,
  model: string,
  year: number,
  mileage: number,
  condition: Condition = "clean",
  title?: string,
  /**
   * Model adı veritabanından geliyorsa (toplu adil değer hesabı) yazım düzeltme sorgusu atlanır.
   * excludeId: fiyatlanan ilan veritabanındaysa kendisi eğitimden, emsallerden ve emsal sayısından çıkarılır. Eskiden ilan
   * kendi tahminine giriyordu: az satırlı pakette regresyon ilanın fiyatını ezberliyor, adil değer fiyata yapışıyordu
   * (5 Ara 2026: fiyata %0,1'den yakın adil değerlerin yoğunluğu komşu dilimlerin 1,5 katı; böyle 60 ilandan 22'si ilan
   * hariç tutulunca %2'den fazla kaydı). "12 emsal" de ilanın kendisi dahil 11 başka araç olabiliyordu.
   * selfPrice: ilanın fiyatı verilirse aynı aracın başka ilanı da (kopya: aynı model yılı, km farkı ≤800, fiyat farkı ≤%2; başka
   * sitede ya da yeniden yayınlanmış) çıkarılır; yoksa adil değer yine ilanın kendi fiyatına yapışıyordu. Geriye dönük test zaten
   * böyle ölçüyordu; canlı hesap artık ölçülenle aynı (6 Ara 2026: ilanların %6,4'ünün ailesinde kopyası var).
   */
  options: {
    modelFromDb?: boolean;
    vehicleClass?: string;
    features?: PackageFeatures;
    excludeId?: string;
    selfPrice?: number;
    /** İlanın paketi (bkz. listing-variant.ts); formda kullanıcının seçtiği paket. */
    variant?: string | null;
    /** Hasar derecesi (etkin boya/değişen özetinden ya da formdaki parça şemasından). */
    damage?: Partial<DamageDetail>;
    tuning?: PredictTuning;
  } = {}
): Promise<PricePrediction> {
  const { excludeId, selfPrice } = options;
  const tuning = options.tuning ?? DEFAULT_TUNING;
  const isTwin =
    selfPrice && selfPrice > 0
      ? (r: { year: number; mileage: number; price: number }) => isTwinListing({ year, mileage, price: selfPrice }, r)
      : undefined;
  // Önbellekteki diziler paylaşılır, değiştirilmez: filtre her ilan için yeni dizi üretir.
  const withoutSelf = (rows: TrainingRow[]) =>
    excludeId || isTwin ? rows.filter((r) => (!excludeId || r.id !== excludeId) && !isTwin?.(r)) : rows;
  const resolvedModel = options.modelFromDb ? model : await resolveModel(brand, model, options.vehicleClass);
  const matchedModel = norm(resolvedModel) !== norm(model) ? resolvedModel : undefined;
  const vehicleClassFilter = options.vehicleClass
    ? { vehicleClass: options.vehicleClass === "otomobil" ? { $in: ["otomobil", null] } : options.vehicleClass }
    : {};

  const { damaged, painted } = conditionFlags(condition);
  const input: FeatureInput = {
    year,
    mileage,
    damaged,
    painted,
    ...packageInputOf(options.features),
    variant: options.variant ?? null,
    changedParts: options.damage?.changedParts ?? 0,
    paintedParts: options.damage?.paintedParts ?? 0,
    localParts: options.damage?.localParts ?? 0,
    paintUnknown: options.damage?.paintUnknown ?? 0,
  };

  // 1. Önce doğrudan indeksli segment sorgusu (~5ms): aktif ilanlar + yaşa göre ağırlıklı arşiv.
  // Model ailesi (SCALA / Scala 1.0 TSI / Scala Style aynı segment): birebir ad eşleşmesi yazım farkı yüzünden segmenti 2 ilana düşürüyordu.
  let segmentRows = withoutSelf(await memo(`seg:${brand}|${resolvedModel}|${options.vehicleClass || "all"}|${tuning.activeLimit}`, () => loadTier({ brand, model: modelFamilyRegex(resolvedModel, brand), ...vehicleClassFilter }, tuning.activeLimit, 100, SEGMENT_SKIP_ARCHIVE_ABOVE)));
  // Gösterilen emsal sayısı benzer ilanlarla AYNI kuraldan gelir (aile, yıl ±3, kilometre penceresi). Eskiden yalnızca aynı yıl sayılıyordu:
  // kartta "3 emsal" yazarken benzer ilan listesi 12 ilan gösteriyordu.

  // Yeterli örnek yoksa geniş regex sorgusuyla destekle
  if (effectiveSampleSize(segmentRows) < MIN_SAMPLE_FOR_REGRESSION) {
    segmentRows = withoutSelf(await memo(`segrx:${brand}|${resolvedModel}|${options.vehicleClass || "all"}|${tuning.activeLimit}`, () =>
      loadTier(
        {
          brand: { $regex: turkishSearchRegex(brand), $options: "i" },
          ...vehicleClassFilter,
          $or: [
            { model: { $regex: turkishSearchRegex(resolvedModel), $options: "i" } },
            { title: { $regex: turkishSearchRegex(resolvedModel), $options: "i" } },
          ],
        },
        tuning.activeLimit,
        100,
        SEGMENT_SKIP_ARCHIVE_ABOVE,
        { brand: { $regex: turkishSearchRegex(brand), $options: "i" }, model: { $regex: turkishSearchRegex(resolvedModel), $options: "i" }, ...vehicleClassFilter }
      )
    ));
  }

  // Gösterilen emsal sayısı: aynı model ailesinden aktif ilanlar, yıl ±3 (km penceresi yok: km regresyonda ayrıca hesaba girer).
  // Eskiden km penceresiyle sayılıyordu; yüksek km'li ilanda pencere daralıp "PİYASA VERİSİ AZ" yazdırıyordu.
  const activeSegmentCount = segmentRows.filter((r) => !r.archived && Math.abs(r.year - year) <= MAX_COMPARABLE_YEAR_GAP).length;
  const comparables = await loadComparables(brand, resolvedModel, year, mileage, 5, title, options.vehicleClass, excludeId, isTwin);
  const finalPrediction = await predictFromTiers(
    {
      segment: segmentRows,
      brand: async () => withoutSelf(await memo(`brand:${brand}|${options.vehicleClass || "all"}`, () => loadTier({ brand: { $regex: turkishSearchRegex(brand), $options: "i" }, ...vehicleClassFilter }, 500, 250))),
      global: async () => withoutSelf(await memo(`global:${options.vehicleClass || "all"}`, () => loadTier(vehicleClassFilter, 1000, 300))),
    },
    input,
    comparables,
    matchedModel,
    activeSegmentCount,
    tuning
  );

  return anchorToClosePeers(finalPrediction, comparables, year, mileage, condition, tuning);
}

export interface PredictionTiers {
  /** Marka + model satırları (aktif + ağırlıklı arşiv). */
  segment: TrainingRow[];
  /** Marka geneli; yalnızca segment yetmezse çağrılır. */
  brand: () => Promise<TrainingRow[]>;
  /** Tüm piyasa; yalnızca marka da yetmezse çağrılır. */
  global: () => Promise<TrainingRow[]>;
}

/**
 * Katmanlı tahmin (segment → marka → genel), veritabanından bağımsız: yükleme dışarıdadır. Aynı fonksiyonu geriye dönük test de
 * (bellekteki satırlarla) kullanır, böylece ölçülen doğruluk canlı sistemin doğruluğudur.
 */
export async function predictFromTiers(
  tiers: PredictionTiers,
  input: FeatureInput,
  comparables: ComparableCar[],
  matchedModel?: string,
  activeSegmentCount?: number,
  tuning: PredictTuning = DEFAULT_TUNING
): Promise<PricePrediction> {
  const segmentRows = withArchiveDrift(tiers.segment, tuning.archiveDriftPerMonth);
  const activeSegment = segmentRows.filter((r) => !r.archived);
  const comparableSegmentSize = activeSegmentCount ?? activeSegment.length;
  const comparableRange =
    comparables.length > 0
      ? {
          min: Math.min(...comparables.map((c) => c.price)),
          max: Math.max(...comparables.map((c) => c.price)),
        }
      : undefined;

  // Gösterilen sayılar (emsal sayısı, yıllık değer kaybı) yalnızca aktif ilanlardan gelir.
  const annualDepreciationPct = annualDepreciation(activeSegment) ?? undefined;
  const extra = {
    matchedModel,
    annualDepreciationPct,
    segmentSize: comparableSegmentSize,
    comparableRange,
  };

  // İlanın kendi donanımı varsa onu kullanır; yoksa segmentin medyan donanımı (eskiden her zaman medyan kullanılıyordu).
  const withSegmentSpecs = (rows: TrainingRow[]): FeatureInput => {
    const m = featureMedians(rows);
    return {
      ...input,
      engineSize: input.engineSize ?? m.engineSize,
      horsepower: input.horsepower ?? m.horsepower,
      automatic: input.automatic ?? (m.automatic >= 0.5 ? 1 : 0),
      diesel: input.diesel ?? (m.diesel >= 0.5 ? 1 : 0),
    };
  };

  // Aynı donanımdaki emsaller yeterliyse tahmin yalnızca onlarla yapılır: farklı motor, vites ya da yakıttaki ilanlar karışmaz.
  const packageRows = tuning.packageFilter && hasPackage(input) ? segmentRows.filter((r) => rowMatchesPackage(r, input)) : [];
  const packageUsable = packageRows.length > 0 && effectiveSampleSize(packageRows) >= MIN_PACKAGE_TRAINING;
  const trainRows = packageUsable ? packageRows : segmentRows;
  const basis: "paket" | "model" = packageUsable ? "paket" : "model";

  // sampleSize kullanıcıya gösterilen aynı marka/model/yıl emsal sayısıdır. Daha geniş marka/genel
  // regresyon havuzu yalnızca trainingSampleSize alanında tutulur.
  const publish = (prediction: PricePrediction, basis: "paket" | "model" = "model", local?: LocalResidualStats | null): PricePrediction => ({
    ...prediction,
    ...extra,
    sampleSize: comparableSegmentSize,
    trainingSampleSize: prediction.sampleSize,
    basis,
    ...(local ? { local } : {}),
  });
  const localOf = (prediction: PricePrediction, rows: TrainingRow[], base = 0) =>
    prediction.coeffs && prediction.medians ? localResidualStats(rows, input, prediction.coeffs, prediction.medians, tuning, base) : null;
  // Paket sapması: aynı paketteki (motor + donanım) ilanlar modelin tahmininden ortalama ne kadar farklı; az ilanda sıfıra büzülür.
  const shiftByVariant = (prediction: PricePrediction, rows: TrainingRow[], base = 0): PricePrediction => {
    if (tuning.variantK === null || !input.variant || !prediction.coeffs || !prediction.medians) return prediction;
    const { offset, samples } = variantOffset(rows, input.variant, prediction.coeffs, prediction.medians, tuning.variantK, tuning, base);
    if (!offset) return prediction;
    const shifted = prediction.predictedPrice * Math.exp(offset);
    const factor = Math.exp(prediction.logStd ?? 0);
    return {
      ...prediction,
      predictedPrice: Math.round(shifted),
      lowerBound: Math.round(shifted / factor),
      upperBound: Math.round(shifted * factor),
      variantShift: offset,
      variantSamples: samples,
    };
  };
  const attempt = tryPredict(trainRows, withSegmentSpecs(trainRows), "segment", comparables, tuning);
  if (attempt) return publish(shiftByVariant(attempt, trainRows), basis, localOf(attempt, trainRows));

  const brandRows = withArchiveDrift(await tiers.brand(), tuning.archiveDriftPerMonth);
  const brandAttempt = tryPredict(
    brandRows,
    withSegmentSpecs(segmentRows.length > 0 ? segmentRows : brandRows),
    "brand",
    comparables,
    tuning
  );
  if (brandAttempt) {
    const { prediction, offset } = applyModelOffset(brandAttempt, segmentRows, tuning);
    return publish(shiftByVariant(prediction, segmentRows, offset), "model", localOf(brandAttempt, segmentRows, offset));
  }

  const globalRows = withArchiveDrift(await tiers.global(), tuning.archiveDriftPerMonth);
  const globalAttempt = tryPredict(
    globalRows,
    withSegmentSpecs(segmentRows.length > 0 ? segmentRows : globalRows),
    "global",
    comparables,
    tuning
  );
  if (globalAttempt) {
    const { prediction, offset } = applyModelOffset(globalAttempt, segmentRows, tuning);
    return publish(shiftByVariant(prediction, segmentRows, offset), "model", localOf(globalAttempt, segmentRows, offset));
  }

  const activeGlobal = globalRows.filter((r) => !r.archived);
  const pool = activeGlobal.length > 0 ? activeGlobal : globalRows;
  const fallbackAvg = pool.length > 0 ? pool.reduce((sum, r) => sum + r.price, 0) / pool.length : 0;
  return {
    predictedPrice: Math.round(fallbackAvg),
    method: "average",
    sampleSize: comparableSegmentSize,
    trainingSampleSize: pool.length,
    r2: null,
    comparables,
    ...extra,
  };
}

/**
 * Emsal çıpası: regresyon yakın emsallerin (±1, yetmezse ±2 model yılı) orta fiyatından çok saparsa (küçük örneklemde ya da uç
 * yaşta eğrinin kopması; ör. regresyon 5,8 milyon derken emsaller 13,5 milyon) tahmin, emsal ortasından km ve duruma göre
 * düzeltilmiş hedefe doğru çekilir.
 *
 * Çekiş SÜREKLİDİR: sapma (log oranı) %15'e kadar dokunulmaz, %15'ten %50'ye doğrusal artar, %50 ve üstünde tamamen emsal hedefi
 * kullanılır. Eskiden %20 altında/%25 üstünde tek adımda emsal hedefine atlıyordu: emsal kümesi az değişince adil değer ±%20
 * sıçrıyor, fırsatlar gelip gidiyordu. Geriye dönük test (6 Ara 2026, scratch/backtest-g.ts; ilan ve kopyası gizlenerek): rastgele
 * 13.583 ilanda ±%10 içinde %61,9 → %63,3 (medyan hata %7,3 → %6,9); son 14 günde eklenen 2.110 ilanda, yalnız öncesindeki veriyle
 * eğitilerek %67,0 → %68,7. Hiçbir emsal kademesi anlamlı kötüleşmedi; hasar kayıtlı ilanlarda %45,0 → %47,7.
 */
export const ANCHOR_INNER_RATIO = 1.15;
export const ANCHOR_OUTER_RATIO = 1.5;

export function anchorToClosePeers(
  prediction: PricePrediction,
  comparables: ComparableCar[],
  year: number,
  mileage: number,
  condition: Condition,
  tuning: PredictTuning = DEFAULT_TUNING
): PricePrediction {
  if (comparables.length < 2) return prediction;
  if (tuning.anchorMaxSamples !== null && prediction.sampleSize >= tuning.anchorMaxSamples) return prediction;

  // Hedef yıla çok yakın (±1 yıl) emsalleri filtrele
  let closePeers = comparables.filter((c) => Math.abs(c.year - year) <= 1 && c.price > 0);
  if (closePeers.length < 2) {
    closePeers = comparables.filter((c) => Math.abs(c.year - year) <= 2 && c.price > 0);
  }
  if (closePeers.length < 2) return prediction;

  const peerMedian = median(closePeers.map((c) => c.price));
  if (peerMedian <= 0) return prediction;

  const currentPred = prediction.predictedPrice;
  const deviation = currentPred > 0 ? Math.abs(Math.log(currentPred / peerMedian)) : Infinity;
  const pull = Math.max(0, Math.min(1, (deviation - Math.log(ANCHOR_INNER_RATIO)) / (Math.log(ANCHOR_OUTER_RATIO) - Math.log(ANCHOR_INNER_RATIO))));
  if (pull === 0) return prediction;

  // Emsal hedefi: emsal ortası, km ve duruma göre düzeltilmiş.
  const medMileage = median(closePeers.map((c) => c.mileage));
  const kmAdjustment = Math.max(-0.15, Math.min(0.15, -((mileage - medMileage) / 10000) * 0.012));
  const condAdjustment = condition === "damaged" ? -0.15 : condition === "painted" ? -0.05 : 0;
  const target = peerMedian * (1 + kmAdjustment + condAdjustment);

  const adjusted = Math.round(currentPred > 0 ? Math.exp((1 - pull) * Math.log(currentPred) + pull * Math.log(target)) : target);
  const factor = Math.exp(prediction.logStd ?? 0.12);
  return {
    ...prediction,
    predictedPrice: adjusted,
    lowerBound: Math.round(adjusted / factor),
    upperBound: Math.round(adjusted * factor),
  };
}


function applyModelOffset(
  prediction: PricePrediction,
  segmentRows: TrainingRow[],
  tuning: PredictTuning = DEFAULT_TUNING
): { prediction: PricePrediction; offset: number } {
  if (segmentRows.length === 0 || !prediction.coeffs || !prediction.medians) {
    return { prediction, offset: 0 };
  }
  const offset = modelOffset(segmentRows, prediction.coeffs, prediction.medians, tuning);
  if (!Number.isFinite(offset) || offset === 0) return { prediction, offset: 0 };

  const shifted = prediction.predictedPrice * Math.exp(offset);
  const factor = Math.exp(prediction.logStd ?? 0);
  return {
    prediction: {
      ...prediction,
      predictedPrice: Math.round(shifted),
      method: prediction.method === "brand" ? "brand+model" : prediction.method,
      lowerBound: Math.round(shifted / factor),
      upperBound: Math.round(shifted * factor),
    },
    offset,
  };
}

/** Yerel dağınıklık için en az satır: ±1 yılda bundan az satır varsa pencere ±2 yıla genişler; orada da 3'ten azsa hesaplanmaz. */
const LOCAL_MIN_ROWS = 6;

/**
 * Hedef yıla yakın (±1, az satırda ±2 model yılı) eğitim satırlarında log(fiyat) − model tahmini kalıntılarının medyan mutlak değeri
 * ve ağırlıklı ortalaması. Nokta tahmini değiştirmez; fiyat aralığının genişliğini besler (bkz. price-interval.ts): aynı yaştaki
 * ilanların fiyatı modelin çevresinde sıkı toplanıyorsa aralık dar, dağınıksa geniş. base: marka/genel modelde model sapması.
 */
export function localResidualStats(
  rows: TrainingRow[],
  input: FeatureInput,
  coeffs: number[],
  medians: FeatureMedians,
  tuning: PredictTuning = DEFAULT_TUNING,
  base = 0
): LocalResidualStats | null {
  const featureTuning = tuningForCoeffs(coeffs, tuning);
  for (const gap of [1, 2]) {
    const near = rows.filter((r) => r.price > 0 && Math.abs(r.year - input.year) <= gap);
    if (near.length < LOCAL_MIN_ROWS && gap === 1) continue;
    if (near.length < 3) return null;
    const res: number[] = [];
    let sum = 0;
    let wSum = 0;
    for (const r of near) {
      const x = toFeatures(r, medians, featureTuning);
      let pred = base;
      for (let a = 0; a < x.length; a++) pred += coeffs[a] * x[a];
      const v = Math.log(r.price) - pred;
      const w = r.weight ?? 1;
      res.push(Math.abs(v));
      sum += w * v;
      wSum += w;
    }
    return { medAbs: median(res), bias: wSum > 0 ? sum / wSum : 0, rows: near.length, gap };
  }
  return null;
}

/** Paket sapmasında tek ilanın etkisi bu kadarla sınırlanır (log ölçeğinde ±%40 civarı): yazım hatalı fiyat paketi sürüklemesin. */
const VARIANT_RESIDUAL_CAP = 0.35;

/**
 * Aynı paketteki (bkz. listing-variant.ts) eğitim satırlarının, modelin tahminine göre ağırlıklı ortalama log-farkı; ilan sayısı az
 * ise sıfıra büzülür (n / (n + k)). base: marka/genel modelde ayrıca uygulanan model sapması.
 */
export function variantOffset(
  rows: TrainingRow[],
  variant: string,
  coeffs: number[],
  medians: FeatureMedians,
  k: number,
  tuning: PredictTuning = DEFAULT_TUNING,
  base = 0
): { offset: number; samples: number } {
  let sum = 0;
  let wSum = 0;
  let samples = 0;
  const featureTuning = tuningForCoeffs(coeffs, tuning);
  for (const row of rows) {
    if (row.variant !== variant) continue;
    const w = row.weight ?? 1;
    const x = toFeatures(row, medians, featureTuning);
    let pred = base;
    for (let a = 0; a < x.length; a++) pred += coeffs[a] * x[a];
    const residual = Math.max(-VARIANT_RESIDUAL_CAP, Math.min(VARIANT_RESIDUAL_CAP, Math.log(row.price) - pred));
    sum += w * residual;
    wSum += w;
    samples++;
  }
  if (wSum <= 0) return { offset: 0, samples: 0 };
  return { offset: (sum / wSum) * (wSum / (wSum + k)), samples };
}


const RIDGE_LAMBDA = 1e-3;


const OUTLIER_SIGMA = 2.5;


function dropOutliers(
  rows: TrainingRow[],
  X: number[][],
  yLog: number[],
  coeffs: number[]
): { rows: TrainingRow[]; X: number[][]; yLog: number[]; removed: number } {
  const residuals = yLog.map((y, i) => {
    let pred = 0;
    for (let a = 0; a < X[i].length; a++) pred += coeffs[a] * X[i][a];
    return y - pred;
  });
  const std = Math.sqrt(
    residuals.reduce((s, r) => s + r * r, 0) / Math.max(1, residuals.length)
  );
  if (!(std > 0)) return { rows, X, yLog, removed: 0 };

  const maxDrop = Math.floor(rows.length * 0.2);
  const keep = residuals
    .map((r, i) => ({ i, abs: Math.abs(r) }))
    .sort((a, b) => b.abs - a.abs)
    .slice(0, maxDrop)
    .filter((c) => c.abs > OUTLIER_SIGMA * std)
    .map((c) => c.i);
  const drop = new Set(keep);
  if (drop.size === 0 || rows.length - drop.size < MIN_SAMPLE_FOR_REGRESSION) {
    return { rows, X, yLog, removed: 0 };
  }

  const idx = rows.map((_, i) => i).filter((i) => !drop.has(i));
  return {
    rows: idx.map((i) => rows[i]),
    X: idx.map((i) => X[i]),
    yLog: idx.map((i) => yLog[i]),
    removed: drop.size,
  };
}

export function tryPredict(
  rows: TrainingRow[],
  input: FeatureInput,
  method: PricePrediction["method"],
  comparables: ComparableCar[],
  tuning: PredictTuning = DEFAULT_TUNING
): PricePrediction | null {
  if (rows.length < MIN_SAMPLE_FOR_REGRESSION || effectiveSampleSize(rows) < MIN_SAMPLE_FOR_REGRESSION) return null;

  const medians = featureMedians(rows);
  const fitTuning: PredictTuning = tuning.damage === "graded" && rows.length < tuning.gradedMinRows ? { ...tuning, damage: "binary" } : tuning;
  let X = rows.map((r) => toFeatures(r, medians, fitTuning));

  let yLog = rows.map((r) => Math.log(r.price));
  let trainRows = rows;
  let w = rows.map((r) => r.weight ?? 1);

  const firstFit = fitLinear(X, yLog, RIDGE_LAMBDA, w);
  if (!firstFit) return null;

  const cleaned = dropOutliers(trainRows, X, yLog, firstFit.coeffs);
  const outliersRemoved = cleaned.removed;
  let fit = firstFit;
  if (outliersRemoved > 0) {
    const cleanedW = cleaned.rows.map((r) => r.weight ?? 1);
    const refit = fitLinear(cleaned.X, cleaned.yLog, RIDGE_LAMBDA, cleanedW);
    if (refit) {
      fit = refit;
      trainRows = cleaned.rows;
      X = cleaned.X;
      yLog = cleaned.yLog;
      w = cleanedW;
    }
  }

  const point = toFeatures(input, medians, fitTuning);
  let predictedLog = 0;
  for (let a = 0; a < point.length; a++) predictedLog += fit.coeffs[a] * point[a];
  const predicted = Math.exp(predictedLog);
  if (!Number.isFinite(predicted) || predicted <= 0) return null;

  const prices = trainRows.map((r) => r.price);
  const wSum = w.reduce((s, v) => s + v, 0);
  const meanPrice = wSum > 0 ? prices.reduce((s, v, i) => s + w[i] * v, 0) / wSum : 0;
  let ssRes = 0;
  let ssTot = 0;
  let sumLogResSq = 0;
  for (let i = 0; i < trainRows.length; i++) {
    let pLog = 0;
    for (let a = 0; a < X[i].length; a++) pLog += fit.coeffs[a] * X[i][a];
    const pred = Math.exp(pLog);
    ssRes += w[i] * (prices[i] - pred) ** 2;
    ssTot += w[i] * (prices[i] - meanPrice) ** 2;
    sumLogResSq += w[i] * (yLog[i] - pLog) ** 2;
  }
  const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 0;

  const dof = Math.max(1, wSum - point.length);
  const logStd = Math.sqrt(sumLogResSq / dof);
  const factor = Math.exp(logStd);
  const archivedUsed = trainRows.filter((r) => r.archived).length;

  return {
    predictedPrice: Math.round(predicted),
    method,
    // Kullanıcıya gösterilen örneklem yalnızca aktif ilanlardır; arşiv ayrıca archivedUsed'da.
    sampleSize: trainRows.length - archivedUsed,
    ...(archivedUsed > 0 ? { archivedUsed } : {}),
    outliersRemoved,
    r2: Math.max(0, Math.min(1, r2)),
    comparables,
    lowerBound: Math.round(predicted / factor),
    upperBound: Math.round(predicted * factor),
    coeffs: fit.coeffs,
    medians,
    logStd,
  };
}


const POOLING_K = 3;

export function modelOffset(
  segmentRows: TrainingRow[],
  coeffs: number[],
  medians: FeatureMedians,
  tuning: PredictTuning = DEFAULT_TUNING
): number {
  if (segmentRows.length === 0) return 0;
  let sum = 0;
  let wSum = 0;
  const featureTuning = tuningForCoeffs(coeffs, tuning);
  for (const row of segmentRows) {
    const w = row.weight ?? 1;
    const x = toFeatures(row, medians, featureTuning);
    let pred = 0;
    for (let a = 0; a < x.length; a++) pred += coeffs[a] * x[a];
    sum += w * (Math.log(row.price) - pred);
    wSum += w;
  }
  if (wSum <= 0) return 0;
  const meanResidual = sum / wSum;
  const shrink = wSum / (wSum + POOLING_K);
  return meanResidual * shrink;
}
