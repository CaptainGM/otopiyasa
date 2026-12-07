import { cached, CACHE_TTL } from "@/lib/cache";
import { Car } from "@/models/Car";
import { PUBLIC_LISTING_FILTER } from "@/lib/listing-visibility";
import { damageDetail, predictPrice, withPredictionMemo, type Condition, type PricePrediction } from "@/lib/price-prediction";
import { intervalScale } from "@/lib/price-interval";
import { listingVariantKey } from "@/lib/listing-variant";
import { DEAL_MAX_MILEAGE, DEAL_MIN_YEAR, SUSPICIOUS_DISCOUNT } from "@/lib/deals";
import { MIN_MARKET_COMPARABLES } from "@/lib/market-position";
import { parseDamageReport } from "@/lib/damage-report";
import { buildDescDamage, effectivePaintChange, listingCondition } from "@/lib/damage-effective";
import { DESC_DAMAGE_VERSION } from "@/lib/description-damage";
import type { DescDamageRecord } from "@/types";
import { assertsHeavyDamage } from "@/lib/heavy-damage-text";

/**
 * ADİL PİYASA DEĞERİ: her ilan için ilan sayfasındaki fiyat analiziyle AYNI hesap (predictPrice: model yılı, km,
 * hasar/boya, donanım ve en yakın emsaller). Eskiden kartlar ham segment ortalamasını ("aynı marka/model/yıl"),
 * ilan sayfası ise bu düzeltilmiş değeri kullanıyordu: aynı ilan kartta "%12 ucuz", sayfada "piyasa değerinde"
 * görünebiliyordu. Artık kart göstergesi, ilan sayfası, "Haftanın fırsatları" ve ana sayfa panosu tek sayıya bakar.
 *
 * Oracle sunucusundaki daemon saatte bir, adil değeri hiç hesaplanmamış, fiyatı değişmiş ya da 24 saatten eski
 * ilanları yeniden hesaplar. İlan sayfası açılınca da anlık sonuç ilanın üstüne yazılır (bkz. CarDetailBody).
 */

const STALE_MS = 24 * 60 * 60 * 1000;

/**
 * Adil değer hesabının mantık sürümü. Tahmin mantığı değişince (donanım, emsal sayımı, km penceresi...) artırılır: yenileme işi
 * sürümü farklı her ilanı yeniden hesaplar, önce eski mantıkla "emsalsiz" diye temizlenmiş olanları. Aksi halde 24 saat boyunca
 * kartlarda "PİYASA VERİSİ AZ" yazıyordu (13 Ekim 2026: aktif ilanların %24,6'sı; bunların %95'i bugünkü mantıkla hesaplanabiliyordu).
 * Sürüm 3 (14 Ekim 2026): arşiv yaşı, arşiv tarihi olmayan eski kayıtlarda güncelleme tarihi yerine oluşturulma tarihinden sayılır
 * (bkz. archiveAgeDays); bu kayıtların ağırlığı önceden hep tam (1,0) kalıyordu.
 * Sürüm 4 (5 Aralık 2026): ilan kendi adil değerinin eğitiminden, emsallerinden ve emsal sayısından çıkarılır (predictPrice
 * excludeId). Az satırlı pakette regresyon ilanın fiyatını ezberliyor, adil değer fiyata yapışıyordu; canlı sistem artık
 * literatür çalışmasındaki birini-dışarıda-bırak (LOO) ölçümüyle aynı biçimde hesaplıyor.
 * Sürüm 5 (5 Aralık 2026): boya durumu "etkin hasar"dan gelir (bkz. damage-effective.ts): kaynak şeması boşsa ya da satıcı
 * işaretlemeden "Tamamı orjinal" bırakmışsa açıklamadaki "2 boyalı, 1 değişen" gibi beyan kullanılır.
 * Sürüm 6 (6 Aralık 2026): emsal çıpası sürekli (sapma %15–%50 arası kademeli; eskiden %20/%25'te tek adımda atlıyordu), kurumsal
 * kaynakların her tramer kaydında koyduğu işaret ağır hasar sayılmaz (bkz. heavyDamageRecord) ve ilanın kopyası da (aynı yıl, km
 * ±800, fiyat ±%2) kendi adil değerinden çıkarılır. Geriye dönük test: ±%10 isabet %61,9 → %63,4 (rastgele 13.583 ilan), son 14
 * günün ilanlarında %67,0 → %68,7.
 * Sürüm 7 (6 Aralık 2026): tahmin ayarı DEFAULT_TUNING (bkz. price-prediction.ts): hasar dereceli (değişen, boyalı ve lokal boya
 * sayıları ayrı; "3 değişen" ile "1 lokal boya" artık aynı sınıf değil), paket sapması (aynı paketteki ilanların modele göre farkı,
 * az ilanda sıfıra büzülür), motor/vites filtresi kaldırıldı (segmenti bölüyordu; motor ve vites regresyonda), eğitimde en güncel
 * 800 aktif ilan (200 yerine), emsal çıpası yalnız 30 emsalin altında. Geriye dönük test (ilan ve kopyası gizli): ±%10 isabet
 * %62,1 → %69,3 ve %63,7 → %69,0 (iki ayrı rastgele 3.000 ilan), son 14 günün ilanlarında %67,7 → %73,5.
 */
export const FAIR_LOGIC_VERSION = 7;

/**
 * Fırsat bandı: adil değerin %10–%40 altı (üst sınır SUSPICIOUS_DISCOUNT, bkz. deals.ts). Adil değer tahmini olduğu için
 * küçük farklar tahmin hatası olabilir; bu yüzden fırsat sayılması için en az DEAL_MIN_COMPARABLES emsal gerekir.
 */
export const DEAL_MIN_FAIR_DISCOUNT = 0.1;
/** Fırsat için en az emsal sayısı (adil değer bu kadar emsalle hesaplanmış olmalı). */
export const DEAL_MIN_COMPARABLES = 12;
/** Bu fiyatın altındaki ilanlar fırsat şeridine girmez (ucuz ilan ağırlıklı çöp ilanlar). */
export const DEAL_MIN_PRICE = 500_000;
/** Fırsat şeridinde gösterilmeyen araç sınıfları: motosiklet ve karavan fiyat kıyasına uygun değil. */
const DEAL_EXCLUDED_CLASSES = new Set(["motosiklet", "karavan"]);


/** İlanın fiyat durumu; değer kaybı sayfasıyla aynı kural (bkz. listingCondition). */
export function conditionOf(car: { damageFlag?: boolean; sourceSite?: string; paintChange?: string; descDamage?: DescDamageRecord | null }): Condition {
  return listingCondition(car);
}

interface DealInput {
  sourceSite?: string;
  /** Paket anahtarı için (bkz. listing-variant.ts). */
  listingUrl?: string | null;
  year: number;
  mileage: number;
  price: number;
  vehicleClass?: string | null;
  damageFlag?: boolean;
  title?: string;
  description?: string;
  paintChange?: string;
  descDamage?: DescDamageRecord | null;
  damageParts?: Array<{ name: string; state: string }> | null;
}

/**
 * "Haftanın fırsatları" ölçütü: adil değerin %10–%40 altında, en az 12 emsal, en az 500 bin TL, 2015 ve sonrası, en fazla
 * 150 bin km, hasar kaydı ve ağır hasar/pert/airbag ifadesi yok, motosiklet ve karavan değil.
 * Toplamda boya + değişen parça sayısı en fazla 4 olabilir (4 veya daha küçük).
 * %40'tan fazla altı fırsat değil uyarıdır (hatalı fiyat ya da kapora dolandırıcılığı).
 */
export function isDealCandidate(car: DealInput, disc: number, fairN: number): boolean {
  if (fairN < DEAL_MIN_COMPARABLES) return false;
  // Göstergeyle aynı yuvarlama (bkz. market-position.ts): %39,6 göstergede "%40 → şüpheli ucuz" görünür, fırsat sayılmaz.
  const pct = Math.round(disc * 100);
  if (pct < Math.round(DEAL_MIN_FAIR_DISCOUNT * 100) || pct >= Math.round(SUSPICIOUS_DISCOUNT * 100)) return false;
  if (car.year < DEAL_MIN_YEAR || car.mileage > DEAL_MAX_MILEAGE || car.damageFlag || car.price < DEAL_MIN_PRICE) return false;
  if (car.vehicleClass && DEAL_EXCLUDED_CLASSES.has(car.vehicleClass)) return false;

  // Hasar / boya kuralı: Toplamda boya + değişen parça sayısı 4'ü geçemez (4 veya daha küçük olmalı).
  const paintChange = effectivePaintChange(car).paintChange;
  if (paintChange) {
    const report = parseDamageReport(paintChange);
    if (report.level === "heavy") return false;
    const totalAffected = (report.changed || 0) + (report.painted || 0) + (report.localPainted || 0);
    if (totalAffected > 4) return false;
  }
  if (Array.isArray(car.damageParts) && car.damageParts.length > 0) {
    const affectedPartsCount = car.damageParts.filter((p) =>
      p && (p.state === "Değişmiş" || p.state === "Boyanmış" || p.state === "Lokal Boyanmış")
    ).length;
    if (affectedPartsCount > 4) return false;
  }

  // Ağır hasar/pert/çekme belgesi beyanı; "ağır hasar kaydı yoktur" gibi olumsuz cümleler sayılmaz (bkz. heavy-damage-text.ts).
  return !assertsHeavyDamage(`${car.title ?? ""}. ${car.description ?? ""}. ${car.paintChange ?? ""}`);
}

/** Bir ilanın adil değer alanları ($set için). Emsal yetersizse null. */
/** Fırsat sıralamasında tam ağırlık için emsal sayısı: bundan az emsalli indirim, emsal sayısı oranında tartılır. */
export const DEAL_FULL_WEIGHT_COMPARABLES = 30;

/**
 * Fırsat sıralama puanı: indirim × min(1, emsal / 30). Çok emsalle hesaplanan indirim öne geçer; az emsalli ya da
 * uç bir indirim (tahmin hatası ya da çöp ilan olabilir) geriye düşer.
 */
export function dealScore(disc: number, fairN: number): number {
  return disc * Math.min(1, fairN / DEAL_FULL_WEIGHT_COMPARABLES);
}

export function fairFields(car: DealInput, predictedPrice: number, sampleSize: number, at = new Date()) {
  if (!predictedPrice || predictedPrice <= 0 || sampleSize < MIN_MARKET_COMPARABLES) return null;
  const fair = Math.round(predictedPrice);
  const disc = Math.round(((fair - car.price) / fair) * 1000) / 1000;
  return {
    "market.fair": fair,
    "market.fairN": sampleSize,
    "market.disc": disc,
    "market.deal": isDealCandidate(car, disc, sampleSize),
    "market.dealScore": dealScore(disc, sampleSize),
    "market.fp": car.price,
    "market.fairAt": at,
    "market.fairV": FAIR_LOGIC_VERSION,
  };
}

/**
 * fairFields + olası fiyat aralığının ölçeği (market.fs; bkz. price-interval.ts). İlan sayfası kayıtlı adil değeri okur, tahmini
 * yeniden kurmaz: aralığın genişliği (emsal sayısı ve benzer ilanların fiyat tutarlılığı) bu yüzden adil değerle birlikte saklanır.
 */
export function predictionFairFields(car: DealInput, prediction: PricePrediction, at = new Date()) {
  const fields = fairFields(car, prediction.predictedPrice, prediction.sampleSize, at);
  if (!fields) return null;
  const fs = intervalScale(prediction, car.year);
  return fs ? { ...fields, "market.fs": fs } : fields;
}

type FairCandidate = DealInput & {
  _id: unknown;
  brand: string;
  model: string;
  vehicleClass?: string;
  market?: { fairAt?: Date; fp?: number } | null;
  features?: { engineSize?: number | null; horsepower?: number | null; transmission?: string | null; fuelType?: string | null } | null;
};

/**
 * Adil değeri eksik, eski (24 saat) ya da fiyatı değişmiş ilanları hesaplar. `limit` bir turda en çok kaç ilan
 * hesaplanacağı (veritabanı yükü saate yayılsın). Marka marka ilerler: aynı markanın sorguları paylaşılır, bellek
 * her markadan sonra boşalır.
 */
const LISTING_FAIR_SELECT =
  "brand model year mileage price vehicleClass sourceSite listingUrl damageFlag paintChange descDamage.summary damageParts title description features";

/** Tahmine giden ilan bilgisi: paket (motor + donanım) ve hasar derecesi (değişen/boyalı/lokal sayıları; etkin hasardan). */
function listingPredictExtras(car: DealInput) {
  return {
    variant: listingVariantKey(car),
    damage: damageDetail(effectivePaintChange(car).paintChange),
  };
}

type ListingFairDoc = DealInput & {
  brand?: string;
  model?: string;
  vehicleClass?: string;
  features?: NonNullable<Parameters<typeof predictPrice>[6]>["features"];
};

/**
 * Tek bir yeni ilanın adil değerini hemen hesaplar: saatlik tur gelene kadar kart "veri az" demesin (emsal varsa). Hesap saatlik
 * turla aynıdır (predictPrice + fairFields); sonuç aynı alanlara yazılır. Döndürülen değer: adil değer kaydedildi mi.
 */
export async function computeListingFair(carId: unknown): Promise<boolean> {
  const [car] = (await Car.find({ _id: carId }).select(LISTING_FAIR_SELECT).lean()) as unknown as ListingFairDoc[];
  if (!car || !car.brand || !car.model || !car.year) return false;
  const prediction = await predictPrice(car.brand, car.model, car.year, car.mileage, conditionOf(car), car.title ?? "", {
    modelFromDb: true,
    vehicleClass: car.vehicleClass || "otomobil",
    features: car.features ?? undefined,
    excludeId: String(carId),
    selfPrice: car.price,
    ...listingPredictExtras(car),
  });
  const fields = predictionFairFields(car, prediction);
  if (fields) {
    await Car.updateOne({ _id: carId }, { $set: fields }, { timestamps: false });
    return true;
  }
  await Car.updateOne(
    { _id: carId },
    {
      $set: { "market.fairAt": new Date(), "market.fp": car.price, "market.deal": false, "market.fairV": FAIR_LOGIC_VERSION },
      $unset: { "market.fair": 1, "market.fairN": 1, "market.disc": 1 },
    },
    { timestamps: false }
  );
  return false;
}

/**
 * Açıklama özeti eksik ya da ayrıştırıcı sürümü eskiyse yenisi (değilse null). Özeti kayıt anında Car modelinin kancaları
 * yazar; ama kancasız eski kodla çalışan bir süreç (yeniden başlatılmamış bekçi gibi) ilan eklerse ya da DESC_DAMAGE_VERSION
 * artarsa bir sonraki saatlik tur bunu tamamlar (aday sorgusu özeti eksik/eski yayındaki ilanları da seçer).
 */
export function staleDescDamage(car: { description?: string; descDamage?: DescDamageRecord | null }): DescDamageRecord | null {
  // Boşluktan ibaret açıklamaya da kayıt yazılır (özetsiz): yoksa aday sorgusu onu her saat yeniden seçerdi.
  if (typeof car.description !== "string" || !car.description) return null;
  if (car.descDamage?.v === DESC_DAMAGE_VERSION) return null;
  return buildDescDamage(car.description);
}

export async function refreshFairValues(
  limit = 8000
): Promise<{ scanned: number; updated: number; cleared: number; failed: number; descFilled: number; ms: number }> {
  const started = Date.now();
  const staleBefore = new Date(Date.now() - STALE_MS);
  const select =
    "brand model year mileage price vehicleClass sourceSite listingUrl damageFlag paintChange descDamage.summary descDamage.v title description market.fairAt market.fp features.engineSize features.horsepower features.transmission features.fuelType";
  // Sıralama yok: Atlas sıralamayı bellekte (32 MB) yapıyor, açıklamalarla birlikte 27 bin ilan sığmıyordu.
  // Sıra önemsiz: bu turda kalanlar bir sonraki saatte seçilir; yalnızca emsalsiz diye temizlenmiş olanlar öne alınır.
  // Önce eski mantıkla "emsalsiz" diye temizlenmiş ilanlar: kartlarda "PİYASA VERİSİ AZ" yazanlar bunlardır (bkz. FAIR_LOGIC_VERSION).
  const clearedOld = await Car.find({
    ...PUBLIC_LISTING_FILTER,
    price: { $gt: 0 },
    "market.fairAt": { $exists: true },
    "market.fair": { $exists: false },
    "market.fairV": { $ne: FAIR_LOGIC_VERSION },
  })
    .select(select)
    .limit(limit)
    .lean<FairCandidate[]>();
  const others =
    clearedOld.length >= limit
      ? []
      : await Car.find({
          ...PUBLIC_LISTING_FILTER,
          price: { $gt: 0 },
          _id: { $nin: clearedOld.map((car) => car._id) },
          $or: [
            { "market.fairAt": { $exists: false } },
            { "market.fairAt": { $lt: staleBefore } },
            { "market.fairV": { $ne: FAIR_LOGIC_VERSION } },
            { $expr: { $ne: ["$market.fp", "$price"] } },
            // Açıklama özeti eksik/eski: adil değeri kayıt anında hesaplanmış olsa da bu turda özet tamamlanıp yeniden hesaplanır.
            // Ek maliyet yok: $expr yüzünden sorgu zaten tüm yayındaki ilanları geziyor.
            { description: { $type: "string", $ne: "" }, "descDamage.v": { $ne: DESC_DAMAGE_VERSION } },
          ],
        })
          .select(select)
          .limit(limit - clearedOld.length)
          .lean<FairCandidate[]>();
  const candidates = [...clearedOld, ...others];

  const byBrand = new Map<string, FairCandidate[]>();
  for (const car of candidates) {
    const list = byBrand.get(car.brand);
    if (list) list.push(car);
    else byBrand.set(car.brand, [car]);
  }

  let updated = 0;
  let cleared = 0;
  let failed = 0;
  let descFilled = 0;
  let ops: Parameters<typeof Car.bulkWrite>[0] = [];
  const flush = async () => {
    if (ops.length === 0) return;
    await Car.bulkWrite(ops, { ordered: false });
    ops = [];
  };

  for (const cars of byBrand.values()) {
    await withPredictionMemo(async () => {
      for (const car of cars) {
        if (!car.brand || !car.model || !car.year) continue;
        // Özet eksik/eskiyse önce o yazılır; tahmin de güncel özetle yapılır (etkin hasar → durum).
        const descDamage = staleDescDamage(car);
        if (descDamage) {
          car.descDamage = descDamage;
          ops.push({ updateOne: { filter: { _id: car._id }, update: { $set: { descDamage } }, timestamps: false } });
          descFilled++;
        }
        let fields: ReturnType<typeof predictionFairFields> = null;
        try {
          const prediction = await predictPrice(car.brand, car.model, car.year, car.mileage, conditionOf(car), car.title, {
            modelFromDb: true,
            vehicleClass: car.vehicleClass || "otomobil",
            features: car.features ?? undefined,
            excludeId: String(car._id),
            selfPrice: car.price,
            ...listingPredictExtras(car),
          });
          fields = predictionFairFields(car, prediction);
        } catch {
          // Geçici hata (bağlantı, zaman aşımı) "emsalsiz" demek değildir: ilana dokunulmaz, bir sonraki turda yeniden denenir.
          // Eskiden burada da "emsalsiz" yazılıyor ve ilan 24 saat boyunca kartta "PİYASA VERİSİ AZ" gösteriyordu.
          failed++;
          continue;
        }
        if (fields) {
          ops.push({ updateOne: { filter: { _id: car._id }, update: { $set: fields }, timestamps: false } });
          updated++;
        } else {
          // Hesaplanamadı: eski değer kalmasın, bir sonraki turda tekrar denenmesin diye tarih yazılır.
          ops.push({
            updateOne: {
              filter: { _id: car._id },
              update: {
                $set: { "market.fairAt": new Date(), "market.fp": car.price, "market.deal": false, "market.fairV": FAIR_LOGIC_VERSION },
                $unset: { "market.fair": 1, "market.fairN": 1, "market.disc": 1 },
              },
              timestamps: false,
            },
          });
          cleared++;
        }
        if (ops.length >= 500) await flush();
      }
    });
  }
  await flush();
  return { scanned: candidates.length, updated, cleared, failed, descFilled, ms: Date.now() - started };
}

/** "Haftanın fırsatları": adil değerin en çok altında olan fırsat ilanlar ve toplam fırsat sayısı (en yüksek indirim oranı ilk sırada). */
export async function findDealListings(limit: number, skip = 0) {
  const filter = { ...PUBLIC_LISTING_FILTER, "market.deal": true };
  const [docs, total] = await Promise.all([
    Car.find(filter)
      .sort({ "market.disc": -1, "market.dealScore": -1, _id: 1 })
      .skip(skip)
      .limit(limit)
      .slice("images", 2)
      .lean(),
    cached("count:deals", CACHE_TTL.long, () => Car.countDocuments(filter)),
  ]);
  return { docs, total };
}

interface LiveFairInput extends DealInput {
  _id: unknown;
  brand: string;
  model: string;
  vehicleClass?: string;
  status?: string;
  market?: { fair?: number; fp?: number; fairN?: number; disc?: number; deal?: boolean; fairAt?: Date | string | null; fs?: number } | null;
  features?: { engineSize?: number | null; horsepower?: number | null; transmission?: string | null; fuelType?: string | null } | null;
}

/**
 * İlan sayfası (web ve mobil API) için anlık adil değer: fiyat analizi kartıyla aynı predictPrice sonucu. Kayıtlı
 * değerden farklıysa ilanın üstüne yazılır; listelerdeki kart da aynı sayıyı göstersin (beklemeden, hata yutulur).
 */
export async function liveFairValue(car: LiveFairInput) {
  // 1. Araçta zaten hesaplanmış ve veritabanına yazılmış adil değer (market.fair) varsa
  // doğrudan onu kullan; her sayfa açılışında 60 bin kaydı tarayarak regresyon çalıştırma (0ms yanıt)!
  if (car.market?.fair && car.market.fair > 0) {
    const fairPrice = car.market.fair;
    const sampleSize = car.market.fairN ?? 10;
    return {
      prediction: {
        predictedPrice: fairPrice,
        method: "segment",
        sampleSize,
        r2: null,
        confidence: sampleSize >= 10 ? "high" : "medium",
        comparables: [],
        factors: [],
      } as unknown as import("./price-prediction").PricePrediction,
      fields: {
        "market.fair": fairPrice,
        "market.fairN": sampleSize,
        "market.disc": car.market.disc ?? 0,
        "market.fp": car.market.fp ?? car.price,
        ...(car.market.fs ? { "market.fs": car.market.fs } : {}),
      },
    };
  }

  // Daha önce hesaplanmış ve yeterli emsal bulunamamışsa (market.fairAt kayıtlı)
  // her sayfa açılışında 60 bin kaydı tarayarak 10-15 saniye bekletme (0ms yanıt)!
  if (car.market?.fairAt && !car.market.fair) {
    return {
      prediction: {
        predictedPrice: car.price,
        method: "insufficient_data",
        sampleSize: 0,
        r2: null,
        confidence: "low",
        comparables: [],
        factors: [],
      } as unknown as import("./price-prediction").PricePrediction,
      fields: null,
    };
  }

  const { cached, CACHE_TTL } = await import("@/lib/cache");
  const condition = conditionOf(car);
  const extras = listingPredictExtras(car);
  const dmg = extras.damage;
  let prediction: import("./price-prediction").PricePrediction;
  try {
    prediction = await cached(
      // İlan kendi tahmininden çıkarıldığı için sonuç ilana özeldir: anahtar ilan kimliğini içerir.
      `predict:${String(car._id)}|${car.price}|${car.brand}|${car.model}|${car.year}|${Math.round(car.mileage / 20000)}|${condition}|${(car.title ?? "").slice(0, 30)}|${car.features?.engineSize ?? ""}|${car.features?.horsepower ?? ""}|${car.features?.transmission ?? ""}|${car.features?.fuelType ?? ""}|${extras.variant ?? ""}|${dmg.changedParts}.${dmg.paintedParts}.${dmg.localParts}.${dmg.paintUnknown}`,
      CACHE_TTL.medium,
      () =>
        Promise.race([
          predictPrice(car.brand, car.model, car.year, car.mileage, condition, car.title, {
            vehicleClass: car.vehicleClass || "otomobil",
            features: car.features ?? undefined,
            excludeId: String(car._id),
            selfPrice: car.price,
            ...extras,
          }),
          new Promise<import("./price-prediction").PricePrediction>((_, reject) =>
            setTimeout(() => reject(new Error("predict timeout")), 1500)
          ),
        ])
    );
  } catch {
    prediction = {
      predictedPrice: car.price,
      method: "insufficient_data",
      sampleSize: 0,
      r2: null,
      confidence: "low",
      comparables: [],
      factors: [],
    } as unknown as import("./price-prediction").PricePrediction;
  }
  const fields = prediction.sampleSize >= MIN_MARKET_COMPARABLES
    ? predictionFairFields(car, prediction)
    : null;
  if (fields && car.status === "active" && (car.market?.fair !== fields["market.fair"] || car.market?.fp !== car.price)) {
    void Car.updateOne({ _id: car._id }, { $set: fields }, { timestamps: false }).catch(() => {});
  }
  return { prediction, fields };
}

/**
 * Fırsat bayrağını kayıtlı adil değerden yeniden değerlendirir (tahmin yeniden hesaplanmaz, hızlı). Fırsat ölçütü
 * değişince eski bayraklar kalmasın diye daemon her saat çalıştırır.
 */
export async function recomputeDealFlags(): Promise<{ scanned: number; changed: number }> {
  const cursor = Car.find({ ...PUBLIC_LISTING_FILTER, "market.fair": { $gt: 0 } })
    .select("year mileage price vehicleClass damageFlag title description paintChange descDamage.summary damageParts market.disc market.fairN market.deal")
    .lean<Array<DealInput & { _id: unknown; market?: { disc?: number; fairN?: number; deal?: boolean } }>>()
    .cursor({ batchSize: 1000 });
  let scanned = 0;
  let changed = 0;
  let ops: Parameters<typeof Car.bulkWrite>[0] = [];
  for await (const car of cursor) {
    scanned++;
    const deal = isDealCandidate(car, car.market?.disc ?? 0, car.market?.fairN ?? 0);
    if (deal === (car.market?.deal ?? false)) continue;
    ops.push({ updateOne: { filter: { _id: car._id }, update: { $set: { "market.deal": deal } }, timestamps: false } });
    changed++;
    if (ops.length >= 500) {
      await Car.bulkWrite(ops, { ordered: false });
      ops = [];
    }
  }
  if (ops.length) await Car.bulkWrite(ops, { ordered: false });
  return { scanned, changed };
}
