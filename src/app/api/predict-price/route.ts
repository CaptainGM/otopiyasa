import { NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { predictPrice } from "@/lib/price-prediction";
import { parseFormPredictInput } from "@/lib/predict-form-input";
import { checkSharedRateLimit } from "@/lib/api-rate-limit";
import { accuracyInputLevel, predictionAccuracy } from "@/lib/prediction-accuracy";
import { buildBuyerChecklist, formChecklistInput } from "@/lib/buyer-checklist";
import { familyDepreciationEffects } from "@/lib/family-depreciation";
import { priceRange, priceRangeFactors } from "@/lib/price-interval";
import { byPriceAscending } from "@/lib/comparables";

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
    // Vites, yakıt, paket ve parça şeması beyaz listeden geçer (bkz. predict-form-input.ts); şemada parça varsa durum en az "boyalı".
    const form = parseFormPredictInput(body);
    const condition = form.condition;

    if (!brand || !model || !Number.isFinite(year) || !Number.isFinite(mileage)) {
      return NextResponse.json(
        { error: "brand, model, year ve mileage zorunludur." },
        { status: 400 }
      );
    }

    const inputLevel = accuracyInputLevel({ partsMarked: Boolean(form.damageParts), variant: Boolean(form.variant) });

    await connectDB();
    const [result, familyEffects] = await Promise.all([
      predictPrice(brand, model, year, mileage, condition, title, {
        vehicleClass,
        features: form.features,
        variant: form.variant,
        damage: form.damage,
      }),
      familyDepreciationEffects(brand, model).catch(() => null),
    ]);

    // Ekranlardaki güven bilgisi geriye dönük testte ölçülen isabetten gelir (emsal sayısına göre); uydurma skor yok.
    // Rapordaki "satıcıya / eksperde sorulacaklar" formdaki beyana göre (yıl, km, durum, işaretlenen parçalar, vites, yakıt).
    // Yıllık değer kaybı Değer Kaybı sayfası ve ilan sayfasındaki raporla aynı ilan kümesinden (ailenin yayındaki ilanları); o
    // hesap yapılamazsa tahminin kendi eğitim örneğinden.
    // Olası fiyat aralığı geriye dönük testte ölçüldü (bkz. price-interval.ts): emsal sayısı ve benzer ilanların fiyat tutarlılığına
    // göre daralır/genişler; formdaki bilgi düzeyi (temel/şema/paket) ayrı ölçüldü. lowerBound/upperBound %80 aralıktır (mobil
    // uygulama bu iki alanı "Adil Emsal Aralığı" olarak gösteriyor); eskiden eğitim kalıntısından ölçülmemiş ±1 sapmaydı.
    const range = priceRange(result.predictedPrice, priceRangeFactors(result, year, inputLevel));
    return NextResponse.json({
      ...result,
      // Emsaller tahminde en yakından seçilir; ekranda (web ve mobil) ucuzdan pahalıya gösterilir.
      comparables: byPriceAscending(result.comparables),
      lowerBound: range?.low80,
      upperBound: range?.high80,
      range,
      annualDepreciationPct: familyEffects?.typicalAnnualLossPct ?? result.annualDepreciationPct,
      accuracy: predictionAccuracy(result.sampleSize, result.method, inputLevel),
      // Şema ve paket girilseydi bu kademede ölçülen isabet (formda "doldurursan" ipucu için); zaten girildiyse null.
      accuracyFull: inputLevel === "paket" ? null : predictionAccuracy(result.sampleSize, result.method, "paket"),
      checklist: buildBuyerChecklist(
        formChecklistInput({ year, mileage, condition, damageParts: form.damageParts, paintSummary: form.paintSummary, features: form.features }),
        { context: "form" }
      ),
    });
  } catch (error) {
    console.error("POST /api/predict-price error:", error);
    return NextResponse.json(
      { error: "Fiyat tahmini yapılamadı." },
      { status: 500 }
    );
  }
}
