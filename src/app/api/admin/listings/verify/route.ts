import { revalidateListing } from "@/lib/revalidate-listing";
import { NextRequest, NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireAdmin } from "@/lib/auth";
import { readJson } from "@/lib/http";
import { connectDB } from "@/lib/mongodb";
import { Car } from "@/models/Car";
import { verifySingleListing } from "@/lib/scraper/verify-listing";
import { archiveListings, markSeenAlive } from "@/lib/scraper/listing-lifecycle";
import { isManualArchive, MANUAL_ARCHIVE_REASON } from "@/lib/archive-reason";
import { logAudit } from "@/lib/audit-log";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdmin();
    if (!admin) {
      return NextResponse.json({ error: "Yetkisiz erişim" }, { status: 401 });
    }

    const body = await readJson(req);
    const { carId, action = "verify", autoArchive = true } = body;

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

    const checkResult = await verifySingleListing(car as any);

    let archived = false;
    if ((checkResult.status === "gone" || checkResult.status === "redirected") && autoArchive) {
      archived = (await archiveListings([car._id], `${car.sourceSite}: ${checkResult.reason}`)) > 0;
      revalidateListing(car._id);
    } else if (checkResult.status === "active") {
      // Canlı teyit updatedAt'i ("son değişiklik") oynatmaz.
      await markSeenAlive([car._id]);
    }

    return NextResponse.json({
      success: true,
      carId,
      ...checkResult,
      archived,
    });
  } catch (error: any) {
    console.error("Listing verify API error:", error);
    return NextResponse.json(
      { error: error?.message || "Sunucu hatası" },
      { status: 500 }
    );
  }
}
