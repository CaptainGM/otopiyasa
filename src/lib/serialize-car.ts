import { Car } from "@/types";
import { MarketSegmentStats, segmentKey } from "@/lib/market-price";
import { enrichFeatures } from "@/lib/derive-specs";
import { withPendingLabels } from "@/lib/scraper/feature-merge";
import { displayTransmission } from "@/lib/transmission-label";
import { isPlausibleListingPrice } from "@/lib/price-plausibility";
import { sanitizeListingDescription } from "@/lib/description-safety";

/** Ekranda "Yarı Otomatik" ile "Otomatik" ayrı gösterilmez (bkz. transmission-label.ts). */
function withDisplayTransmission<T extends { transmission?: string }>(features: T): T {
  return features.transmission ? { ...features, transmission: displayTransmission(features.transmission) as string } : features;
}

export type LeanCarDoc = {
  _id: { toString(): string };
  title: string;
  brand: string;
  model: string;
  year: number;
  vehicleClass?: string;
  price: number;
  mileage: number;
  city: string;
  address?: string;
  description: string;
  imageUrl: string;
  images?: string[];
  damageFlag?: boolean;
  features: Car["features"];
  source: string;
  sourceSite?: Car["sourceSite"];
  listingUrl?: string;
  externalId?: string;
  listingDate?: string;
  sellerType?: string;
  paintChange?: string;
  descDamage?: { v?: number; summary?: string; tramer?: number } | null;
  ownerId?: { toString(): string } | null;
  moderationStatus?: "approved" | "pending" | "rejected";
  rejectionReason?: string;
  status?: "active" | "sold" | "removed";
  lastVerifiedAt?: Date;
  removedAt?: Date;
  removedReason?: string;
  viewCount?: number;
  contactPhone?: string;
  minOffer?: number;
  damageParts?: { name: string; state: string }[];
  businessName?: string;
  priceHistory?: Array<{ price: number; recordedAt: Date | string }>;
  verifiedFeatures?: string[];
  featuresVerifiedAt?: Date;
  /** Saatlik piyasa anlık görüntüsü (bkz. lib/market-snapshot.ts). */
  market?: { avg?: number; count?: number; scope?: string; fair?: number; fairN?: number; outlier?: boolean } | null;
  createdAt?: Date;
  updatedAt?: Date;
};

const toIso = (value?: Date | string) => (value ? new Date(value).toISOString() : undefined);

/**
 * Tam serializasyon — owner/admin bağlamında (kendi ilanlarım, admin paneli)
 * tüm alanları döndürür. PUBLIC endpoint'lerde kullanılmamalı.
 */
export function serializeCar(
  doc: LeanCarDoc,
  market?: MarketSegmentStats
): Car {
  // Anlık hesap verilmediyse (liste sayfaları) ilanın üstündeki saatlik anlık görüntü kullanılır.
  const stored = !market && doc.market?.avg ? doc.market : undefined;
  const marketAvgPrice = market ? market.avgPrice : stored?.avg;
  const marketListingCount = market ? market.listingCount : stored?.count;
  const priceVsMarket =
    marketAvgPrice !== undefined ? doc.price - marketAvgPrice : undefined;

  return {
    _id: doc._id.toString(),
    title: doc.title,
    brand: doc.brand,
    model: doc.model,
    year: doc.year,
    vehicleClass: doc.vehicleClass || "otomobil",
    price: doc.price,
    mileage: doc.mileage,
    city: doc.city,
    address: doc.address || "",
    description: doc.description,
    imageUrl: doc.imageUrl,
    images: doc.images || [],
    damageFlag: doc.damageFlag || false,
  
    features: withDisplayTransmission(withPendingLabels(enrichFeatures(doc.features, doc.title, doc.description), doc)),
    source: doc.source,
    sourceSite: doc.sourceSite || "demo",
    listingUrl: doc.listingUrl || "",
    externalId: doc.externalId || "",
    listingDate: doc.listingDate || "",
    sellerType: doc.sellerType || "",
    paintChange: doc.paintChange || "",
    // Kanıt cümleleri sayfaya gönderilmez (sadeleştirilmiş metindir, iletişim bilgisi içerebilir); özet ve tramer yeter.
    descDamage: doc.descDamage?.summary || doc.descDamage?.tramer !== undefined ? { summary: doc.descDamage?.summary, tramer: doc.descDamage?.tramer } : undefined,
    damageParts: doc.damageParts || [],
    ownerId: doc.ownerId ? doc.ownerId.toString() : undefined,
    moderationStatus: doc.moderationStatus,
    rejectionReason: doc.rejectionReason || "",
    status: doc.status || "active",
    lastVerifiedAt: toIso(doc.lastVerifiedAt),
    removedAt: toIso(doc.removedAt),
    removedReason: doc.removedReason || "",
    viewCount: doc.viewCount || 0,
    contactPhone: doc.contactPhone || "",
    minOffer: doc.minOffer || 0,
    businessName: doc.businessName || "",
    fairPrice: doc.market?.fair,
    fairSample: doc.market?.fairN,
    marketAvgPrice,
    marketListingCount,
    marketScope: market?.scope ?? (stored?.scope === "family" ? "family" : stored ? "model" : undefined),
    marketFamilyLabel: market?.familyLabel,
    // Saatlik piyasa turu yeni ilanı henüz işlemediyse (üç saat içinde) kart "veri az" demez: hesaplanıyor der.
    marketPending: doc.market?.fair === undefined && !!doc.createdAt && Date.now() - new Date(doc.createdAt).getTime() < 3 * 3600e3,
    priceVsMarket,
    createdAt: doc.createdAt?.toISOString?.() || "",
    updatedAt: doc.updatedAt?.toISOString?.() || "",
    // Ayrıştırma hatasıyla kaydedilmiş fiyatlar (aralık dışı) arayüze hiç gitmez.
    priceHistory: (doc.priceHistory || []).filter((point) => isPlausibleListingPrice(point.price, (doc as { vehicleClass?: string | null }).vehicleClass)).map((point) => ({
      price: point.price,
      recordedAt:
        point.recordedAt instanceof Date
          ? point.recordedAt.toISOString()
          : String(point.recordedAt),
    })),
  };
}

/**
 * GÜVENLİK: Public endpoint'ler için hassas alanları sıyırılmış serializasyon.
 *
 * Gizlenen alanlar:
 *  - contactPhone  → yalnızca owner/admin veya kabul edilmiş teklifte görünür
 *  - ownerId       → yalnızca owner/admin
 *  - moderationStatus → yalnızca owner/admin
 *  - rejectionReason  → yalnızca owner
 *  - minOffer      → yalnızca owner (alıcının minimum teklifi bilmesi istenmiyor)
 */
/** Herkese açık yanıttan özel alanları çıkarır. */
function withoutPrivateFields(car: Car): Car {
  return {
    ...car,
    contactPhone: "",
    ownerId: undefined,
    moderationStatus: undefined,
    rejectionReason: "",
    minOffer: 0,
    removedReason: "",
  };
}

export function serializeCarPublic(
  doc: LeanCarDoc,
  market?: MarketSegmentStats
): Car {
  const car = serializeCar(doc, market);
  // Açıklamadaki IBAN maskelenir, küfür yıldızlanır (bkz. description-safety.ts); veritabanı metni değişmez.
  return { ...withoutPrivateFields(car), description: sanitizeListingDescription(car.description) };
}


export const LIST_IMAGE_LIMIT = 8;

/**
 * Liste görünümü için hafifletilmiş serializasyon (description çıkarılır,
 * görseller sınırlandırılır). Owner/admin bağlamı.
 */
export function serializeCarForList(
  doc: LeanCarDoc,
  market?: MarketSegmentStats
): Car {
  const car = serializeCar(doc, market);
  return {
    ...car,
    description: "",
    images: (car.images || []).slice(0, LIST_IMAGE_LIMIT),
  };
}

/**
 * Liste görünümü için hafifletilmiş + hassas alanları sıyırılmış serializasyon.
 * PUBLIC endpoint'ler (ana sayfa, arama, harita) için.
 */
export function serializeCarPublicForList(
  doc: LeanCarDoc,
  market?: MarketSegmentStats
): Car {
  const car = withoutPrivateFields(serializeCar(doc, market));
  return {
    ...car,
    description: "",
    images: (car.images || []).slice(0, LIST_IMAGE_LIMIT),
  };
}

export function attachMarketToCars(
  docs: LeanCarDoc[],
  marketMap: Map<string, MarketSegmentStats>,

  options: { forList?: boolean; publicView?: boolean } = {}
) {
  const { forList = true, publicView = true } = options;
  return docs.map((doc) => {
    const market = marketMap.get(segmentKey(doc.brand, doc.model, doc.year, doc.vehicleClass));
    if (publicView) {
      return forList ? serializeCarPublicForList(doc, market) : serializeCarPublic(doc, market);
    }
    return forList ? serializeCarForList(doc, market) : serializeCar(doc, market);
  });
}

export function isLeanCarDoc(value: unknown): value is LeanCarDoc {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    "_id" in value &&
    "title" in value
  );
}
