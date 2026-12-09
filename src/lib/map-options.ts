import { Car } from "@/models/Car";
import { connectDB } from "@/lib/mongodb";
import { CACHE_TTL } from "@/lib/cache";
import { PUBLIC_LISTING_FILTER } from "@/lib/listing-visibility";
import { isNonCarBrand, normalizeBrand } from "@/lib/normalize-brand";
import { normalizeCity } from "@/lib/normalize-city";
import { snapshotCached } from "@/lib/snapshot-cache";
import { isVehicleClass, type VehicleClass } from "@/lib/vehicle-scope";

export interface MapOptions {
  brands: string[];
  cities: string[];
  fuels: string[];
}

export function mapOptionsSnapshotName(vehicleClass?: VehicleClass | null): string {
  return `map:options:v2:${vehicleClass || "all"}`;
}

/** Harita süzgeçlerinin marka/şehir/yakıt seçenekleri (araç tipine göre). Üç distinct + Türkçe sıralama: canlıda soğuk ~4,4 sn. */
export async function computeMapOptions(vehicleClass?: VehicleClass | null): Promise<MapOptions> {
  await connectDB();
  const classFilter = vehicleClass ? { vehicleClass: vehicleClass === "otomobil" ? { $in: ["otomobil", null] } : vehicleClass } : {};
  const [brands, cities, fuels] = await Promise.all([
    Car.distinct("brand", { ...PUBLIC_LISTING_FILTER, ...classFilter }),
    Car.distinct("city", { ...PUBLIC_LISTING_FILTER, ...classFilter }),
    Car.distinct("features.fuelType", { ...PUBLIC_LISTING_FILTER, ...classFilter }),
  ]);
  const sortTr = (list: unknown[]) =>
    (list as string[]).filter((v) => v && v !== "Bilinmiyor" && v !== "Türkiye").sort((a, b) => a.localeCompare(b, "tr"));
  return {
    brands: [...new Set((brands as string[]).filter((brand) => !isNonCarBrand(brand)).map(normalizeBrand))].sort((a, b) =>
      a.localeCompare(b, "tr")
    ),
    cities: [...new Set((cities as string[]).filter((city) => city && city !== "Türkiye").map(normalizeCity))].sort((a, b) =>
      a.localeCompare(b, "tr")
    ),
    fuels: sortTr(fuels),
  };
}

/** VM motorunun yazdığı kayıttan okunur (lib/snapshot-jobs.ts); bilinmeyen araç tipi "tümü" sayılır (süzgeç de öyle davranır). */
export function getMapOptions(requestedClass?: string | null): Promise<MapOptions> {
  const vehicleClass = isVehicleClass(requestedClass) ? requestedClass : null;
  return snapshotCached(mapOptionsSnapshotName(vehicleClass), CACHE_TTL.long, () => computeMapOptions(vehicleClass), {
    maxAgeMs: 3 * 60 * 60 * 1000,
  });
}
