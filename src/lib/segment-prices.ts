import { Car } from "@/models/Car";
import { PUBLIC_LISTING_FILTER } from "@/lib/listing-visibility";
import { cached, CACHE_TTL } from "@/lib/cache";

export interface SegmentPrices {
  label: string;
  prices: number[];
}

/**
 * İlan sayfasındaki fiyat dağılımı için segment fiyatları: önce marka+model, 5'ten az ilan varsa yalnız marka.
 * Web ilan sayfası ve mobilin kullandığı /api/cars/[id] aynı işlevi ve aynı önbellek kaydını kullanır.
 *
 * Herkese açık süzgeç şart: histogram ham en küçük/en büyük fiyatla dilimlenir (bkz. price-bins.ts), tek bir yazım
 * hatalı fiyat bütün çubukları tek dilime toplar. Mobil uç eskiden yalnız `status: "active"` ile sorguluyordu; gizlenen
 * aykırı ilanlar 15 segmente giriyor, Peugeot 208'de aralığı 4,2 kattan 2.119 kata, Ford Focus'ta 7,3 kattan 193 kata
 * çıkarıyordu (9 Ara 2026). Web tipsiz ilanda tip süzgeci uygulamıyordu, mobil otomobil sayıyordu; ikisi de artık
 * otomobil sayar.
 */
export function loadSegmentPrices(brand: string, model: string, vehicleClass?: string): Promise<SegmentPrices> {
  // Araç tipi alanı eklenmeden önceki ilanlar otomobildir: tipsiz ilan otomobil sayılır, otomobil süzgeci boş tipi de kapsar.
  const cls = vehicleClass || "otomobil";
  const classFilter = { vehicleClass: cls === "otomobil" ? { $in: ["otomobil", null] } : cls };
  return cached(`segment:v2:${brand}|${model}|${cls}`, CACHE_TTL.long, async () => {
    const byModel = (await Car.find({ ...PUBLIC_LISTING_FILTER, brand, model, ...classFilter }, { price: 1 }).limit(200).lean()).map(
      (doc) => doc.price as number
    );
    if (byModel.length >= 5) return { label: `${brand} ${model}`, prices: byModel };
    const byBrand = (await Car.find({ ...PUBLIC_LISTING_FILTER, brand, ...classFilter }, { price: 1 }).limit(200).lean()).map(
      (doc) => doc.price as number
    );
    return { label: brand, prices: byBrand };
  });
}
