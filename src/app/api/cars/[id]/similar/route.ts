import { NextRequest, NextResponse } from "next/server";
import { Types } from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { Car } from "@/models/Car";
import { getSimilarListsCached, loadCarsInOrder, SIMILAR_PAGE_SIZE } from "@/lib/recommendations";
import { serializeCarListItem } from "@/lib/serialize-car-list-item";
import type { DescDamageRecord } from "@/types";

/**
 * İlan sayfasının benzer ilan kartları: ilk sayfa bölüm ekrana yaklaşınca, devamı "Daha fazlasını gör" ile buradan gelir.
 * Kartlar ucuzdan pahalıya (byPrice); liste ilan sayfası ve mobil ilan detayıyla aynı önbellek kaydından okunur
 * (getSimilarListsCached, 5 dk); cevap 10 dk CDN'de tutulur.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    if (!Types.ObjectId.isValid(id)) return NextResponse.json({ items: [], total: 0 }, { status: 404 });
    const params = request.nextUrl.searchParams;
    const offset = Math.max(0, Math.min(Number(params.get("offset")) || 0, 1000));
    const limit = Math.max(1, Math.min(Number(params.get("limit")) || SIMILAR_PAGE_SIZE, 48));

    await connectDB();
    const car = await Car.findById(id)
      // Sıralamanın okuduğu alanların hepsi (hasar sınıfı dahil): ilan sayfasıyla aynı önbellek kaydını paylaşıyor, hangisi önce
      // hesaplarsa sıra aynı çıkmalı.
      .select("brand model year mileage vehicleClass price damageFlag city title features sourceSite listingUrl paintChange descDamage")
      .lean<{
        brand: string;
        model: string;
        year: number;
        mileage?: number;
        vehicleClass?: string;
        price: number;
        damageFlag?: boolean;
        city?: string;
        title?: string;
        features?: { engineSize?: number; fuelType?: string; transmission?: string; horsepower?: number };
        sourceSite?: string;
        listingUrl?: string;
        paintChange?: string;
        descDamage?: DescDamageRecord;
      } | null>();
    if (!car) return NextResponse.json({ items: [], total: 0 }, { status: 404 });

    const { byPrice: ids } = await getSimilarListsCached(
      id,
      { brand: car.brand, model: car.model, year: car.year, mileage: car.mileage, vehicleClass: car.vehicleClass },
      car
    );
    const items = (await loadCarsInOrder(ids.slice(offset, offset + limit))).map(serializeCarListItem);
    return NextResponse.json(
      { items, total: ids.length, nextOffset: offset + limit < ids.length ? offset + limit : null },
      { headers: { "Cache-Control": "public, s-maxage=600, stale-while-revalidate=600" } }
    );
  } catch (error) {
    console.error("GET /api/cars/[id]/similar error:", error);
    return NextResponse.json({ items: [], total: 0, error: "Benzer ilanlar yüklenemedi." }, { status: 500 });
  }
}
