import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { getCurrentUser } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { Car } from "@/models/Car";
import { Subscription } from "@/models/Subscription";
import { RadarHit } from "@/models/RadarHit";
import { PUBLIC_LISTING_FILTER } from "@/lib/listing-visibility";
import { isLeanCarDoc, LIST_IMAGE_LIMIT, serializeCarPublicForList } from "@/lib/serialize-car";

export const dynamic = "force-dynamic";

const LIMIT = 40;

/** Radarın yakaladığı ilanlar (en yeni önce). Yayından kalkan ilanlar listede yer almaz, sayısı ayrıca döner. */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getCurrentUser();
    if (!auth) return NextResponse.json({ error: "Giriş yapmalısınız." }, { status: 401 });
    const { id } = await context.params;
    if (!Types.ObjectId.isValid(id)) return NextResponse.json({ error: "Geçersiz radar." }, { status: 400 });

    await connectDB();
    const owns = await Subscription.exists({ _id: id, user: auth.userId });
    if (!owns) return NextResponse.json({ error: "Radar bulunamadı." }, { status: 404 });

    const hits = await RadarHit.find({ sub: id })
      .sort({ createdAt: -1 })
      .limit(LIMIT)
      .select("car kind price oldPrice createdAt")
      .lean<Array<{ car: Types.ObjectId; kind?: string; price?: number; oldPrice?: number; createdAt?: Date }>>();
    const docs = ((await Car.find({ _id: { $in: hits.map((h) => h.car) }, ...PUBLIC_LISTING_FILTER })
      .slice("images", LIST_IMAGE_LIMIT)
      .lean()) as unknown[]).filter(isLeanCarDoc);
    const cars = new Map(docs.map((d) => [String(d._id), serializeCarPublicForList(d)]));

    const items = hits
      .filter((h) => cars.has(String(h.car)))
      .map((h) => ({
        kind: h.kind === "price" ? "price" : "new",
        price: h.price ?? null,
        oldPrice: h.oldPrice ?? null,
        at: h.createdAt ? new Date(h.createdAt).toISOString() : null,
        car: cars.get(String(h.car)),
      }));
    return NextResponse.json({ items, removed: hits.length - items.length });
  } catch (error) {
    console.error("GET /api/radar/[id]/hits:", error);
    return NextResponse.json({ error: "Eşleşmeler yüklenemedi." }, { status: 500 });
  }
}
