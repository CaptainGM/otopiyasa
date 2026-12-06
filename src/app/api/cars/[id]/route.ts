import { revalidateListing } from "@/lib/revalidate-listing";
import { sanitizeListingDescription } from "@/lib/description-safety";
import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { Car } from "@/models/Car";
import { User } from "@/models/User";
import { getMarketMap, segmentKey } from "@/lib/market-price";
import { isLeanCarDoc, serializeCar, serializeCarPublic } from "@/lib/serialize-car";
import { listingCompleteness, showsListingQuality } from "@/lib/listing-completeness";
import { getCurrentUser, requireAdmin } from "@/lib/auth";
import { logAudit } from "@/lib/audit-log";
import { buildPriceBins } from "@/lib/price-bins";
import { getSimilarCarIds, loadCarsInOrder, SIMILAR_PAGE_SIZE } from "@/lib/recommendations";
import { serializeCarListItem } from "@/lib/serialize-car-list-item";
import { enrichArabamCarIfNeeded } from "@/lib/scraper/enrich-arabam";
import { cached, CACHE_TTL } from "@/lib/cache";
import { resolvePlacement } from "@/lib/district-coords";
import { liveFairValue } from "@/lib/market-fair";
import { buildBuyerChecklist } from "@/lib/buyer-checklist";
import { effectiveDamageParts } from "@/lib/damage-effective";
import { buildShareSummary, shareTextWithUrl } from "@/lib/share-summary";
import { carHeadline } from "@/lib/car-headline";
import { appBaseUrl } from "@/lib/app-url";

/** Fiyat dağılımı için segment fiyatları: önce marka+model, az ise yalnız marka (web detay sayfasıyla aynı mantık). */
async function loadSegmentPrices(brand: string, model: string, vehicleClass?: string): Promise<{ label: string; prices: number[] }> {
  const classFilter = vehicleClass ? { vehicleClass: vehicleClass === "otomobil" ? { $in: ["otomobil", null] } : vehicleClass } : {};
  return cached(`segment-prices:${brand}:${model}:${vehicleClass || "all"}`, CACHE_TTL.long, async () => {
    const mm = (await Car.find({ brand, model, ...classFilter, status: "active" }, { price: 1 }).limit(200).lean()).map((doc) => doc.price as number);
    if (mm.length >= 5) return { label: `${brand} ${model}`, prices: mm };
    const b = (await Car.find({ brand, ...classFilter, status: "active" }, { price: 1 }).limit(200).lean()).map((doc) => doc.price as number);
    return { label: brand, prices: b };
  });
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await connectDB();
    const { id } = await context.params;
    // Geçersiz ObjectId mongoose'da CastError fırlatır → 500 yerine düzgün 404.
    if (!Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: "Araç bulunamadı." }, { status: 404 });
    }
    const carDoc = await Car.findById(id).lean();

    if (!isLeanCarDoc(carDoc)) {
      return NextResponse.json({ error: "Araç bulunamadı." }, { status: 404 });
    }

    // Arabam ilanıysa ve henüz tüm fotoğrafları / açıklaması çekilmemişse anında zenginleştir
    void enrichArabamCarIfNeeded(carDoc).catch(() => {});

    /**
     * Moderasyondan geçmemiş üye ilanı herkese açık DEĞİL.
     *
     * Detay SAYFASI bu kontrolü yapıyordu (app/cars/[id]/page.tsx) ama bu API
     * yapmıyordu; yani kimliği bilen/deneyen biri bekleyen ya da REDDEDİLMİŞ bir
     * ilanı — `contactPhone` (kişisel telefon) ve `rejectionReason` dahil —
     * doğrudan uç noktadan okuyabiliyordu. Kural artık iki yerde de aynı.
     */
    const viewer = await getCurrentUser();
    const ownerId = (carDoc as { ownerId?: { toString(): string } }).ownerId;
    const canSeePrivateFields =
      !!viewer && (!!ownerId && ownerId.toString() === viewer.userId || viewer.role === "admin");

    const status = (carDoc as { moderationStatus?: string }).moderationStatus;
    if (status === "pending" || status === "rejected") {
      if (!canSeePrivateFields) {
        return NextResponse.json({ error: "Araç bulunamadı." }, { status: 404 });
      }
    }

    // Kaldırılmış veya satılmış ilan kontrolü:
    // Normal kullanıcılar göremez (404), yalnızca admin yönetim yetkisi olan görebilir
    const isInactive = carDoc.status === "removed" || carDoc.status === "sold";
    if (isInactive && viewer?.role !== "admin") {
      return NextResponse.json({ error: "Araç bulunamadı." }, { status: 404 });
    }

    const [marketMap, favoriteCount, segment, similarCars, live] = await Promise.all([
      getMarketMap([{ brand: carDoc.brand, model: carDoc.model, year: carDoc.year, vehicleClass: carDoc.vehicleClass }]),
      cached(`car-fav-count:${carDoc._id}`, CACHE_TTL.short, () => User.countDocuments({ favorites: carDoc._id })),
      cached(`segment:${carDoc.brand}|${carDoc.model}`, CACHE_TTL.medium, () =>
        loadSegmentPrices(carDoc.brand, carDoc.model, carDoc.vehicleClass || "otomobil")
      ),
      // Benzer ilanlar: web ilan sayfası ve /api/cars/:id/similar ile aynı sıra (aynı ilan belgesiyle); ilk sayfa burada,
      // kalanı uygulamanın "Daha fazlasını gör" düğmesiyle sayfa sayfa. Toplam sayı başlıkta ve düğmede gösterilir.
      cached(`similar:v2:${carDoc._id}|${carDoc.year}|${carDoc.mileage}|${carDoc.price}`, CACHE_TTL.medium, async () => {
        const ids = await getSimilarCarIds(
          carDoc._id.toString(),
          { brand: carDoc.brand, model: carDoc.model, year: carDoc.year, mileage: carDoc.mileage, vehicleClass: carDoc.vehicleClass },
          carDoc
        );
        return { total: ids.length, cars: await loadCarsInOrder(ids.slice(0, SIMILAR_PAGE_SIZE)) };
      }),
      // Web ilan sayfasıyla aynı adil değer (mobildeki gösterge ve fiyat analizi kartı bunu kullanır).
      liveFairValue(carDoc).catch(() => null),
    ]);
    const market = marketMap.get(
      segmentKey(carDoc.brand, carDoc.model, carDoc.year, carDoc.vehicleClass)
    );
    // Public detail requests must not reveal a seller's phone, owner id,
    // moderation metadata, or private minimum offer threshold.
    const car = canSeePrivateFields
      ? serializeCar(carDoc, market)
      : serializeCarPublic(carDoc, market);

    // Only the declared city/address is mapped; vehicle coordinates are not collected or exposed.
    const mapPlacement = resolvePlacement(car.city || "", car.address, 0, car.description);

    return NextResponse.json(
      {
        ...car,
      mapPoint: mapPlacement ? { lat: mapPlacement.lat, lng: mapPlacement.lng, level: mapPlacement.level } : null,
      // İlan kalitesi yalnızca yayındaki ve güvenilir çekilen ilanın detayında (liste yanıtlarında yok): arşivde fotoğraf kısaltılır.
      quality:
        showsListingQuality(carDoc)
          ? listingCompleteness({
              title: carDoc.title,
              vehicleClass: carDoc.vehicleClass,
              images: carDoc.images,
              description: carDoc.description,
              paintChange: carDoc.paintChange,
              damageParts: carDoc.damageParts,
              damageFlag: carDoc.damageFlag,
              features: carDoc.features,
            })
          : null,
      favoriteCount,
      fairPrice: live?.fields?.["market.fair"] ?? null,
      fairSample: live?.fields?.["market.fairN"] ?? null,
      fairMethod: live?.prediction.method ?? null,
      // Hasar şemasının parça listesi (web ilan sayfasıyla aynı): kaynak şeması boşsa (eski kayıtlar) açıklamadan okunan parçalar.
      damagePartsView: effectiveDamageParts(carDoc),
      // Satıcıya / eksperde sorulacaklar (web ilan sayfasıyla aynı kurallar); yalnızca yayındaki ilanda.
      checklist:
        carDoc.status === "active" || !carDoc.status
          ? buildBuyerChecklist({
              year: carDoc.year,
              mileage: carDoc.mileage,
              price: carDoc.price,
              sourceSite: carDoc.sourceSite,
              sellerType: carDoc.sellerType,
              damageFlag: carDoc.damageFlag,
              paintChange: carDoc.paintChange,
              damageParts: carDoc.damageParts,
              descDamage: carDoc.descDamage,
              description: carDoc.description,
              features: carDoc.features,
              fair: live?.fields?.["market.fair"] ?? null,
              fairN: live?.fields?.["market.fairN"] ?? null,
            })
          : [],
      // Paylaşım özeti (web paylaş düğmesiyle aynı metin, bağlantı dahil): uygulama WhatsApp'a başlık + bağlantı yerine bunu gönderir.
      shareText: shareTextWithUrl(
        buildShareSummary({
          title: `${carDoc.year} ${carHeadline(carDoc)}`,
          price: carDoc.price,
          mileage: carDoc.mileage,
          city: carDoc.address?.trim() || carDoc.city,
          sourceSite: carDoc.sourceSite,
          damageFlag: carDoc.damageFlag,
          paintChange: carDoc.paintChange,
          descDamage: carDoc.descDamage,
          features: carDoc.features,
          fair: live?.fields?.["market.fair"] ?? null,
          fairN: live?.fields?.["market.fairN"] ?? null,
        }),
        `${appBaseUrl()}/cars/${carDoc._id}`
      ),
      priceBins: buildPriceBins(segment.prices, car.price),
      segmentLabel: segment.label,
      similarTotal: similarCars.total,
      similarCars: similarCars.cars.map((s) => ({
        ...serializeCarListItem(s),
        brand: s.brand,
        model: s.model,
        description: sanitizeListingDescription(s.description),
      })),
    });
  } catch (error) {
    console.error("GET /api/cars/[id] error:", error);
    return NextResponse.json(
      { error: "Araç detayı yüklenirken bir hata oluştu." },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireAdmin();
    if (!admin) {
      return NextResponse.json({ error: "Yetkiniz yok." }, { status: 403 });
    }

    await connectDB();
    const { id } = await context.params;
    const deleted = await Car.findByIdAndDelete(id);
    revalidateListing(id);
    if (!deleted) {
      return NextResponse.json({ error: "Araç bulunamadı." }, { status: 404 });
    }

    await logAudit({ action: "car_deleted", actor: admin.name, targetLabel: deleted.title, targetId: id });

    const { invalidateCache } = await import("@/lib/cache");
    invalidateCache("home:deals");

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("DELETE /api/cars/[id] error:", error);
    return NextResponse.json(
      { error: "Araç silinirken bir hata oluştu." },
      { status: 500 }
    );
  }
}
