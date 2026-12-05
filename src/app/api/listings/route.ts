import { NextResponse } from "next/server";
import { loadSegmentCap } from "@/lib/segment-cap-data";
import { segmentCapMessage } from "@/lib/segment-cap";
import { readJson } from "@/lib/http";
import { randomUUID } from "node:crypto";
import { connectDB } from "@/lib/mongodb";
import { Car } from "@/models/Car";
import { computeListingFair } from "@/lib/market-fair";
import { User } from "@/models/User";
import { getCurrentUser } from "@/lib/auth";
import { checkSharedRateLimit } from "@/lib/api-rate-limit";
import { validateListingFields, validateListingImages } from "@/lib/listing-validation";
import { moderateNewListing } from "@/lib/listing-moderation";
import { validateMinOffer } from "@/lib/offers";
import { createNotification } from "@/lib/notify";
import { appBaseUrl } from "@/lib/app-url";
import { isMailerConfigured, sendListingRejectedEmail, sendListingPublishedEmail } from "@/lib/mailer";
import { logAudit } from "@/lib/audit-log";
import { normalizeFuelType } from "@/lib/normalize-fuel";
import { loadSellEstimate } from "@/lib/sell-estimate-data";
import { loadPriceSanity } from "@/lib/price-sanity-data";
import { sanityMessage } from "@/lib/price-sanity";
import {
  damageToFields,
  isElectricFuel,
  parseEngineSize,
  parseListingDamage,
  priceGuard,
  storedDamage,
} from "@/lib/sell-estimate";

export const dynamic = "force-dynamic";

/** Kullanıcının kendi ilanları (moderasyon durumu dahil). */
export async function GET() {
  const authUser = await getCurrentUser();
  if (!authUser) return NextResponse.json({ error: "Giriş yapmalısınız." }, { status: 401 });

  await connectDB();
  const items = await Car.find({ ownerId: authUser.userId })
    .sort({ createdAt: -1 })
    .select(
      "title brand model year price mileage city imageUrl images moderationStatus rejectionReason status viewCount createdAt contactPhone description minOffer damageFlag paintChange features.fuelType features.transmission features.bodyType features.color features.engineSize"
    )
    .lean();

  // Düzenleme formu kayıtlı değerleri geri doldurabilsin diye hasar durumu ve donanım alanları da dönüyor.
  return NextResponse.json({
    items: items.map((c) => ({
      ...c,
      _id: (c._id as { toString(): string }).toString(),
      damage: storedDamage({ damageFlag: c.damageFlag, paintChange: c.paintChange }),
      fuelType: c.features?.fuelType ?? "",
      transmission: c.features?.transmission ?? "",
      bodyType: c.features?.bodyType ?? "",
      color: c.features?.color ?? "",
      engineSize: c.features?.engineSize ?? null,
    })),
  });
}

/** Yeni ilan oluştur → moderasyon → yayınla ya da reddet (sebep e-postası). */
export async function POST(request: Request) {
  try {
    const authUser = await getCurrentUser();
    if (!authUser) return NextResponse.json({ error: "Giriş yapmalısınız." }, { status: 401 });

    const limited = await checkSharedRateLimit(request, "create-listing", { limit: 10, windowMs: 60 * 60 * 1000 });
    if (limited) return limited;

    const body = await readJson(request);
    const input = {
      brand: String(body.brand || "").trim(),
      model: String(body.model || "").trim(),
      year: Number(body.year),
      price: Number(body.price),
      mileage: Number(body.mileage),
      city: String(body.city || "").trim(),
      district: String(body.district || "").trim(),
      description: String(body.description || "").trim(),
      contactPhone: String(body.contactPhone || "").trim(),
      // Satıcının kabul ettiği en düşük teklif (boş = sistem varsayılanı).
      minOffer: Math.trunc(Number(body.minOffer) || 0),
      fuelType: normalizeFuelType(String(body.fuelType || "")),
      transmission: String(body.transmission || "Bilinmiyor").trim(),
      bodyType: String(body.bodyType || "Belirtilmemiş").trim(),
      color: String(body.color || "Belirtilmemiş").trim(),
      images: [] as string[],
    };

    const imageCheck = validateListingImages(body.images);
    if (imageCheck.error) return NextResponse.json({ error: imageCheck.error }, { status: 400 });
    input.images = imageCheck.images;

    const fields = validateListingFields(input);
    if (!fields.valid) {
      return NextResponse.json({ error: fields.errors.join(" ") }, { status: 400 });
    }

    const minCheck = validateMinOffer(input.minOffer, input.price);
    if (!minCheck.valid) {
      return NextResponse.json({ error: minCheck.error }, { status: 400 });
    }

    // Segment tavanı: aynı modelin normal fiyat düzeyinin çok üstündeki fiyat (yazım hatası gibi) kabul edilmez.
    const capError = segmentCapMessage(input.price, await loadSegmentCap(input.brand, input.model));
    if (capError) return NextResponse.json({ error: capError }, { status: 400 });

    // Hasar durumu ve motor hacmi isteğe bağlı: eski mobil sürümler göndermez (bilinmiyor). Yeni istemciler zorunlu tutar.
    const damageInput = parseListingDamage(body.damage);
    if (!damageInput.ok) return NextResponse.json({ error: damageInput.error }, { status: 400 });
    const engineInput = parseEngineSize(body.engineSize);
    if (!engineInput.ok) return NextResponse.json({ error: engineInput.error }, { status: 400 });
    const damage = damageInput.value;
    const engineSize = isElectricFuel(input.fuelType) ? null : engineInput.value;

    // Fiyat aralığı: yalnızca güvenilir aralık varken, çok yüksek fiyatı engeller (bkz. sell-estimate.ts).
    const sell = await loadSellEstimate({
      brand: input.brand,
      model: input.model,
      year: input.year,
      mileage: input.mileage,
      fuelType: input.fuelType,
      transmission: input.transmission,
      engineSize,
      damage,
      excludeId: null,
    });
    const priceCheck = priceGuard(input.price, sell.estimate, { damageKnown: sell.damageKnown });
    if (priceCheck.level === "block") return NextResponse.json({ error: priceCheck.message }, { status: 400 });
    // Piyasa denetimi: aile ortalamasının çok altı ya da çok üstü fiyat ilan olarak kabul edilmez (uç değer, yazım hatası).
    const sanityText = sanityMessage(input.price, await loadPriceSanity({ brand: input.brand, model: input.model, year: input.year, price: input.price }));
    if (sanityText) return NextResponse.json({ error: sanityText }, { status: 400 });

    await connectDB();

    const outcome = await moderateNewListing({
      ...input,
      damaged: damage === null ? null : damage === "hasarli",
      skipRelativeFloor: sell.estimate.confident && sell.damageKnown,
    });

    const owner = await User.findById(authUser.userId).select("businessStatus businessName email name").lean<{
      businessStatus?: string; businessName?: string; email: string; name: string;
    }>();
    const businessName = owner?.businessStatus === "approved" ? owner.businessName || "" : "";

    const car = await Car.create({
      title: `${input.brand} ${input.model} ${input.year}`.trim(),
      brand: input.brand,
      model: input.model,
      year: input.year,
      price: input.price,
      mileage: input.mileage,
      city: input.city,
      // İlçe `address` alanına yazılır: harita yerleştirmesi bu alanı okuyor
      // (bkz. lib/district-coords.ts resolvePlacement) → üye ilanları da
      // il merkezine yığılmak yerine gerçek ilçesinde görünür.
      address: input.district ? `${input.district}, ${input.city}` : "",
      description: input.description,
      contactPhone: input.contactPhone,
      minOffer: input.minOffer,
      imageUrl: input.images[0] || "",
      images: input.images,
      ...(damage ? damageToFields(damage) : {}),
      features: {
        fuelType: input.fuelType,
        transmission: input.transmission,
        bodyType: input.bodyType,
        color: input.color,
        ...(engineSize !== null ? { engineSize } : {}),
      },
      source: "user",
      sourceSite: "user",
      // Benzersiz externalId: {sourceSite, externalId} benzersiz-sparse indeksi
      // var; boş bırakılırsa ikinci kullanıcı ilanı çakışır.
      externalId: `user-${randomUUID()}`,
      sellerType: businessName ? "İşletme" : "Sahibinden",
      businessName,
      ownerId: authUser.userId,
      moderationStatus: outcome.status,
      rejectionReason: outcome.status === "rejected" ? outcome.reason : "",
      priceHistory: [{ price: input.price }],
    });

    // Adil değer yeni ilanda hemen hesaplanır (kart "veri az" demesin); en fazla 4 sn beklenir, yavaşsa saatlik tur tamamlar.
    await Promise.race([computeListingFair(car._id).catch(() => false), new Promise((resolve) => setTimeout(() => resolve(false), 4000))]);

    // Yayınlandıysa da haber ver — kullanıcı ilanın gerçekten yayına
    // girdiğini görmek istiyor (önceden yalnızca RED durumunda mail gidiyordu).
    if (outcome.status === "approved") {
      await logAudit({ action: "listing_approved", targetLabel: car.title, targetId: car._id.toString() });
      await createNotification({
        userId: authUser.userId,
        type: "listing",
        push: true,
        title: "İlanın yayınlandı",
        body: car.title,
        link: `/cars/${car._id.toString()}`,
      });
      if (owner?.email && isMailerConfigured()) {
        sendListingPublishedEmail(owner.email, {
          title: car.title,
          url: `${appBaseUrl()}/cars/${car._id.toString()}`,
        }).catch((e) => console.warn("sendListingPublishedEmail failed:", e));
      }
    }

    // Reddedildiyse kullanıcıyı bilgilendir (bildirim + e-posta)
    if (outcome.status === "rejected") {
      await logAudit({ action: "listing_rejected", targetLabel: car.title, targetId: car._id.toString(), reason: outcome.reason });
      await createNotification({
        userId: authUser.userId,
        type: "listing",
        push: true,
        title: "İlanın yayınlanamadı",
        body: outcome.reason,
        link: "/profile",
      });
      if (owner?.email && isMailerConfigured()) {
        sendListingRejectedEmail(owner.email, { title: car.title, reason: outcome.reason }).catch(
          (e) => console.warn("sendListingRejectedEmail failed:", e)
        );
      }
    }

    return NextResponse.json({
      id: car._id.toString(),
      status: outcome.status,
      reason: outcome.reason,
      message:
        outcome.status === "approved"
          ? "İlanın yayınlandı."
          : `İlanın yayınlanamadı: ${outcome.reason}`,
    });
  } catch (error) {
    console.error("POST /api/listings error:", error);
    return NextResponse.json({ error: "İlan oluşturulamadı." }, { status: 500 });
  }
}
