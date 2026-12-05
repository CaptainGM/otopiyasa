import { NextResponse } from "next/server";
import { readJson } from "@/lib/http";
import { getCurrentUser } from "@/lib/auth";
import { checkSharedRateLimit } from "@/lib/api-rate-limit";
import { createRadar, deleteRadar, listRadars } from "@/lib/radar-store";

/**
 * ESKİ kayıtlı arama ucu: 1.0.63 ve öncesi mobil sürümler bunu kullanır ({brand, model, maxPrice, targetAvgPrice}).
 * Kayıtlar artık radar olarak tutulur (bkz. /api/radar); yanıt eski alanları (_id, brand, model, maxPrice,
 * targetAvgPrice) da taşır. Eski sürümlerden kurulanlar e-posta + push ile bildirir.
 */
export async function GET() {
  try {
    const auth = await getCurrentUser();
    if (!auth) return NextResponse.json({ subscriptions: [] });
    return NextResponse.json({ subscriptions: await listRadars(auth.userId) });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Abonelikler yüklenemedi." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await getCurrentUser();
    if (!auth) return NextResponse.json({ error: "Giriş yapmalısınız." }, { status: 401 });

    const limited = await checkSharedRateLimit(request, "subscription-create", { limit: 20, windowMs: 60 * 60 * 1000 });
    if (limited) return limited;

    const body = await readJson(request, { flat: true });
    const res = await createRadar(
      auth.userId,
      {
        brand: body.brand,
        model: body.model,
        yearMin: body.yearMin,
        yearMax: body.yearMax,
        maxPrice: body.maxPrice,
        targetAvgPrice: body.targetAvgPrice,
      },
      { legacy: true }
    );
    if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
    return NextResponse.json({ subscription: res.radar });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Abonelik oluşturulamadı." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const auth = await getCurrentUser();
    if (!auth) return NextResponse.json({ error: "Giriş yapmalısınız." }, { status: 401 });

    const { id } = await readJson(request, { flat: true });
    if (typeof id !== "string" || !id) return NextResponse.json({ error: "id zorunludur." }, { status: 400 });
    await deleteRadar(auth.userId, id);
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Abonelik silinemedi." }, { status: 500 });
  }
}
