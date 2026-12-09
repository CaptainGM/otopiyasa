import { Car } from "@/models/Car";
import { connectDB } from "@/lib/mongodb";
import { CACHE_TTL } from "@/lib/cache";
import { PUBLIC_LISTING_FILTER } from "@/lib/listing-visibility";
import { normalizeCity } from "@/lib/normalize-city";
import { snapshotCached } from "@/lib/snapshot-cache";

export const CITY_OPTIONS_SNAPSHOT = "home:cities:v3";

/** Yayındaki ilanların şehirleri (normalize, Türkçe sıralı): ana sayfa ve radar süzgeçleri. */
export async function computeCityOptions(): Promise<string[]> {
  await connectDB();
  const cities = (await Car.distinct("city", PUBLIC_LISTING_FILTER)) as string[];
  return [...new Set(cities.filter((c) => c && c !== "Turkiye").map(normalizeCity))].sort((a, b) => a.localeCompare(b, "tr"));
}

/** VM motoru yazar (lib/snapshot-jobs.ts), site okur; kayıt yoksa ya da 3 saatten eskiyse site hesaplar. */
export function getCityOptions(): Promise<string[]> {
  return snapshotCached(CITY_OPTIONS_SNAPSHOT, CACHE_TTL.long, computeCityOptions, { maxAgeMs: 3 * 60 * 60 * 1000 });
}
