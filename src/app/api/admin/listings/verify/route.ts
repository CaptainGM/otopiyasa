import { revalidateListing } from "@/lib/revalidate-listing";
import { NextRequest, NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireAdmin } from "@/lib/auth";
import { readJson } from "@/lib/http";
import { connectDB } from "@/lib/mongodb";
import { Car } from "@/models/Car";
import { VerifyRequest } from "@/models/VerifyRequest";
import { INVENTORY_ONLY_SOURCES } from "@/lib/scraper/verify-listing";
import { agoText, homeWatcherStatus, REQUEST_WAIT_MS, verifyAndApply } from "@/lib/scraper/verify-request";
import { isManualArchive, MANUAL_ARCHIVE_REASON } from "@/lib/archive-reason";
import { logAudit } from "@/lib/audit-log";

export const dynamic = "force-dynamic";

/** Durum sorgusu hiçbir katmanda önbelleğe alınmamalı: CDN eski "bekliyor" cevabını verirse arayüz sonucu hiç görmez. */
const NO_STORE = { "Cache-Control": "private, no-store" };

/** Kuyruğa bırakılan Arabam isteğinin durumu (arayüz 1,5 sn'de bir sorar). */
export async function GET(req: NextRequest) {
  try {
    const admin = await requireAdmin();
    if (!admin) {
      return NextResponse.json({ error: "Yetkisiz erişim" }, { status: 401 });
    }
    const id = req.nextUrl.searchParams.get("requestId") || "";
    if (!Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: "requestId gerekli" }, { status: 400 });
    }
    await connectDB();
    const request = await VerifyRequest.findById(id)
      .select("car status requestedAt result")
      .lean<{ car: Types.ObjectId; status: string; requestedAt: Date; result?: Record<string, unknown> } | null>();
    if (!request) {
      return NextResponse.json({ error: "İstek bulunamadı" }, { status: 404 });
    }
    if (request.status === "done" && request.result) {
      // Bekçi Next dışında çalıştığı için sayfa önbelleğini o yenileyemez; sonucu ilk okuyan burası yeniler.
      if (request.result.archived || request.result.updated) revalidateListing(request.car);
      return NextResponse.json({ success: true, done: true, ...request.result }, { headers: NO_STORE });
    }
    return NextResponse.json({
      success: true,
      done: false,
      status: request.status,
      waitedMs: Date.now() - new Date(request.requestedAt).getTime(),
    }, { headers: NO_STORE });
  } catch (error: any) {
    console.error("Listing verify status error:", error);
    return NextResponse.json({ error: error?.message || "Sunucu hatası" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdmin();
    if (!admin) {
      return NextResponse.json({ error: "Yetkisiz erişim" }, { status: 401 });
    }

    const body = await readJson(req);
    const { carId, action = "verify" } = body;

    if (typeof carId !== "string" || !Types.ObjectId.isValid(carId)) {
      return NextResponse.json({ error: "carId gerekli" }, { status: 400 });
    }

    await connectDB();

    const car = await Car.findById(carId);
    if (!car) {
      return NextResponse.json({ error: "İlan bulunamadı" }, { status: 404 });
    }

    // Manuel Arşive Kaldırma İşlemi
    if (action === "archive") {
      // Arşiv tarihi yalnızca aktif → arşiv geçişinde yazılır; zaten arşivdeki ilanın tarihi yeniden yazılmaz (yaş bu tarihten sayılır).
      // Sebep alanı ilan sayfasında herkese görünür: yöneticinin e-postası buraya değil denetim kaydına yazılır.
      if (car.status !== "removed") {
        car.status = "removed";
        car.removedAt = new Date();
        car.removedReason = MANUAL_ARCHIVE_REASON;
        await car.save();
        await logAudit({ action: "listing_archived", actor: admin.name, targetLabel: car.title, targetId: car._id.toString() });
      }
      revalidateListing(car._id);
      return NextResponse.json({
        success: true,
        status: "gone",
        archived: true,
        message: "İlan başarıyla piyasa arşivine kaldırıldı.",
      });
    }

    // Yanlışlıkla arşivlenen ilanı geri al: yalnızca elle arşivlenenler (kaynakta kalkan ilanı bekçi yönetir).
    if (action === "restore") {
      if (car.status !== "removed" || !isManualArchive(car.removedReason)) {
        return NextResponse.json({ success: false, error: "Yalnızca elle arşive alınan ilan geri alınabilir." }, { status: 400 });
      }
      car.status = "active";
      car.set("removedAt", undefined);
      car.set("removedReason", undefined);
      await car.save();
      await logAudit({ action: "listing_restored", actor: admin.name, targetLabel: car.title, targetId: car._id.toString() });
      revalidateListing(car._id);
      return NextResponse.json({ success: true, status: "active", restored: true, message: "İlan yeniden yayında." });
    }

    const url = car.listingUrl;
    if (!url) {
      return NextResponse.json({
        success: false,
        status: "error",
        message: "İlanın kaynak bağlantı adresi (listingUrl) bulunamadı.",
      });
    }

    if (car.sourceSite && INVENTORY_ONLY_SOURCES.has(car.sourceSite)) {
      // Bu sitelerde her adres (canlı da satılmış da) aynı boş sayfayı döndürüyor; tek sayfaya bakmak hiçbir şey kanıtlamaz.
      const seen = car.lastVerifiedAt ? ` Son envanter teyidi: ${agoText(new Date(car.lastVerifiedAt))}.` : "";
      return NextResponse.json({
        success: true,
        carId,
        status: "inventory",
        archived: false,
        reason: `Bu kaynak tek ilan sayfasıyla doğrulanamıyor; ilan, kaynağın tüm envanteri çekilirken kontrol ediliyor.${seen}`,
      });
    }

    if (car.sourceSite === "arabam") {
      // Arabam ilanı yalnızca Türkiye'deki gerçek tarayıcıdan açılabiliyor: istek evdeki bekçiye bırakılır (bkz. verify-request.ts).
      const watcher = await homeWatcherStatus();
      if (!watcher.alive) {
        // Bekçi açılınca bu ilan sıranın başından kontrol edilir.
        await Car.updateOne({ _id: car._id }, { $set: { verifyPriorityAt: new Date() } }, { timestamps: false });
        const since = watcher.lastHeartbeat ? ` (son sinyal ${agoText(watcher.lastHeartbeat)})` : "";
        return NextResponse.json({
          success: true,
          carId,
          status: "unavailable",
          archived: false,
          reason: `Evdeki doğrulayıcı kapalı${since}. Arabam ilanları yalnızca Türkiye'deki tarayıcıdan açılabiliyor; bilgisayar açılınca bu ilan ilk sırada kontrol edilecek.`,
        });
      }
      if (!watcher.handlesRequests) {
        await Car.updateOne({ _id: car._id }, { $set: { verifyPriorityAt: new Date() } }, { timestamps: false });
        return NextResponse.json({
          success: true,
          carId,
          status: "unavailable",
          archived: false,
          reason:
            "Evdeki doğrulayıcı hızlı kontrolü bilmeyen eski sürümle çalışıyor. İlan bir sonraki partide (birkaç dakika içinde) ilk sırada kontrol edilecek; bekçi yeniden başlayınca kontrol birkaç saniyeye iner.",
        });
      }
      const pending = await VerifyRequest.findOne({
        car: car._id,
        status: { $ne: "done" },
        requestedAt: { $gt: new Date(Date.now() - REQUEST_WAIT_MS) },
      })
        .select("_id")
        .lean<{ _id: Types.ObjectId } | null>();
      const request = pending || (await VerifyRequest.create({ car: car._id }));
      return NextResponse.json({ success: true, carId, status: "queued", queued: true, requestId: String(request._id), waitMs: REQUEST_WAIT_MS });
    }

    const result = await verifyAndApply(car.toObject(), { priority: true });
    if (result.archived || result.updated) revalidateListing(car._id);
    return NextResponse.json({ success: true, carId, ...result });
  } catch (error: any) {
    console.error("Listing verify API error:", error);
    return NextResponse.json(
      { error: error?.message || "Sunucu hatası" },
      { status: 500 }
    );
  }
}
