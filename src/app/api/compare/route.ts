import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { Car } from "@/models/Car";
import { getMarketMap, segmentKey } from "@/lib/market-price";
import { isLeanCarDoc, serializeCarPublic } from "@/lib/serialize-car";
import { PUBLIC_LISTING_FILTER } from "@/lib/listing-visibility";
import { evaluateListingsEquipment } from "@/lib/package-equipment";
import { resolveTechnicalSpecs } from "@/lib/catalog/specs-catalog";
import { loadPriceScale } from "@/lib/price-scale-data";

export async function GET(request: Request) {
  try {
    await connectDB();
    const url = new URL(request.url);
    const idsParam = url.searchParams.get("ids");
    if (!idsParam) {
      return NextResponse.json({ error: "ids query param required (comma separated)" }, { status: 400 });
    }

    // Geçersiz kimlik Mongo CastError (500) yerine yok sayılır; en fazla 6 ilan karşılaştırılır.
    const ids = idsParam
      .split(",")
      .map((s) => s.trim())
      .filter((s) => Types.ObjectId.isValid(s))
      .slice(0, 6);
    // Tek araç da döner: karşılaştırma ekranı eklenen aracın özelliklerini gösterip yanına bir araç daha ekletir.
    if (ids.length < 1) {
      return NextResponse.json({ error: "En az bir araç kimliği gerekli." }, { status: 400 });
    }

    // GÜVENLİK: Yalnızca aktif ve onaylı ilanları karşılaştırma için döndür.
    const cars = await Car.find({ _id: { $in: ids }, ...PUBLIC_LISTING_FILTER }).lean();
    const docs = (cars as unknown[]).filter(isLeanCarDoc);

    const excludedListingIds = docs.map((car) => new Types.ObjectId(car._id.toString()));
    const [marketMap, equipmentList, scales] = await Promise.all([
      getMarketMap(
        docs.map((c) => ({ brand: c.brand, model: c.model, year: c.year, vehicleClass: c.vehicleClass })),
        excludedListingIds
      ),
      // Donanım: ilanın metni, aynı paketteki ilanların payı ve kurallar (bkz. lib/package-equipment.ts).
      evaluateListingsEquipment(
        docs.map((d) => ({
          brand: d.brand,
          model: d.model,
          year: d.year,
          vehicleClass: d.vehicleClass,
          title: d.title,
          description: d.description,
          features: d.features,
          sourceSite: d.sourceSite,
          listingUrl: d.listingUrl,
        }))
      ),
      // Benzer ilanların medyanı: ilan sayfasındaki emsal medyanıyla aynı kademeler (paket, yıl, km, hasar durumu, donanım).
      Promise.all(docs.map((d) => loadPriceScale(d._id.toString(), d).catch(() => null))),
    ]);
    const serialized = docs.map((d, i) => {
      const publicCar = serializeCarPublic(d, marketMap.get(segmentKey(d.brand, d.model, d.year, d.vehicleClass)));
      const technicalSpecs = resolveTechnicalSpecs({
        brand: d.brand,
        model: d.model,
        year: d.year,
        vehicleClass: d.vehicleClass,
        title: d.title,
        sourceSite: d.sourceSite,
        features: d.features,
      });
      const equipmentCategories = equipmentList[i];
      const scale = scales[i];
      const tier = scale?.tiers.find((t) => t.key === scale.chosen) ?? null;
      const similarPrice = tier && tier.median != null ? { median: tier.median, n: tier.n, label: tier.label, key: tier.key } : null;

      return {
        ...publicCar,
        technicalSpecs,
        equipmentCategories,
        similarPrice,
      };
    });

    // Sonuçları kullanıcının verdiği ID sırasına göre diz (sütun sırası sabit kalsın)
    const items = ids
      .map((id) => serialized.find((c) => c._id === id))
      .filter((c): c is NonNullable<typeof c> => Boolean(c));

    return NextResponse.json({ items });
  } catch (error) {
    console.error("GET /api/compare error:", error);
    return NextResponse.json({ error: "Karşılaştırma yapılamadı." }, { status: 500 });
  }
}
