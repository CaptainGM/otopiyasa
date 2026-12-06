import { NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { predictPrice, Condition } from "@/lib/price-prediction";
import { checkSharedRateLimit } from "@/lib/api-rate-limit";
import { predictionAccuracy } from "@/lib/prediction-accuracy";
import { buildBuyerChecklist, formChecklistInput } from "@/lib/buyer-checklist";
import { familyDepreciationEffects } from "@/lib/family-depreciation";

export async function POST(request: Request) {
  try {
    // DB üzerinde regresyon çalıştıran uç nokta — diğer veri uçlarıyla tutarlı
    // olsun ve tekrarlı çağrılarla Atlas'a gereksiz yük binmesin diye sınırlı.
    const limited = await checkSharedRateLimit(request, "predict-price", { limit: 60, windowMs: 10 * 60 * 1000 });
    if (limited) return limited;

    const body = await request.json().catch(() => ({}));
    const brand = typeof body.brand === "string" ? body.brand.trim() : "";
    const model = typeof body.model === "string" ? body.model.trim() : "";
    const year = Number(body.year);
    const mileage = Number(body.mileage);
    const title = typeof body.title === "string" ? body.title.trim() : undefined;
    const vehicleClass = typeof body.vehicleClass === "string" ? body.vehicleClass : undefined;
    const condition: Condition =
      body.condition === "damaged" || body.condition === "painted"
        ? body.condition
        : "clean";

    if (!brand || !model || !Number.isFinite(year) || !Number.isFinite(mileage)) {
      return NextResponse.json(
        { error: "brand, model, year ve mileage zorunludur." },
        { status: 400 }
      );
    }

    await connectDB();
    const [result, familyEffects] = await Promise.all([
      predictPrice(brand, model, year, mileage, condition, title, { vehicleClass }),
      familyDepreciationEffects(brand, model).catch(() => null),
    ]);

    // Ekranlardaki güven bilgisi geriye dönük testte ölçülen isabetten gelir (emsal sayısına göre); uydurma skor yok.
    // Rapordaki "satıcıya / eksperde sorulacaklar" formdaki beyana göre (yıl, km, durum).
    // Yıllık değer kaybı Değer Kaybı sayfası ve ilan sayfasındaki raporla aynı ilan kümesinden (ailenin yayındaki ilanları); o
    // hesap yapılamazsa tahminin kendi eğitim örneğinden.
    return NextResponse.json({
      ...result,
      annualDepreciationPct: familyEffects?.typicalAnnualLossPct ?? result.annualDepreciationPct,
      accuracy: predictionAccuracy(result.sampleSize, result.method),
      checklist: buildBuyerChecklist(formChecklistInput({ year, mileage, condition }), { context: "form" }),
    });
  } catch (error) {
    console.error("POST /api/predict-price error:", error);
    return NextResponse.json(
      { error: "Fiyat tahmini yapılamadı." },
      { status: 500 }
    );
  }
}
