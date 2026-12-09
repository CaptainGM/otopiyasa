import { Car } from "@/models/Car";
import { isNonCarBrand, normalizeBrand } from "@/lib/normalize-brand";
import { cached, CACHE_TTL } from "@/lib/cache";
import { VEHICLE_CLASSES } from "@/lib/vehicle-scope";
import { snapshotCached } from "@/lib/snapshot-cache";
import { connectDB } from "@/lib/mongodb";
import { PUBLIC_LISTING_FILTER } from "@/lib/listing-visibility";
import { modelFamilies } from "@/lib/model-family";

export interface BrandModelOptions {
  brands: string[];
  /** Donanımıyla tam model adları (ilan verme formu, model analizi). */
  brandModels: Record<string, string[]>;
  /** Filtreler için model aileleri: "Juke", "JUKE" ve "Juke 1.0 DIG-T Platinum" tek "Juke" (bkz. model-family.ts). */
  brandFamilies: Record<string, string[]>;
}

/** Kayıt adı (bellek önbelleği anahtarıyla aynı); hesap değişince sürüm artırılır. */
export function brandModelsSnapshotName(vehicleClass?: string | null): string {
  return `filters:brandModels:v6:${vehicleClass || "all"}`;
}

/**
 * Web'deki marka+model filtresi ve mobil `/api/filters/brand-models` uç noktası ortak kaynağı kullansın diye çıkarıldı.
 * Hesap VM motorunda yapılır (lib/snapshot-jobs.ts): Render'da arka plan yenilemesi 3,1 sn sürüp olay döngüsünü 2,7 sn
 * kilitliyordu (9 Ara 2026 canlı ölçüm). Site kaydı okur; kayıt yoksa ya da 3 saatten eskiyse kendisi hesaplar.
 */
export function getBrandModelOptions(vehicleClass?: string | null): Promise<BrandModelOptions> {
  // Adresten gelen bilinmeyen araç tipi için kayıt yazılmaz (rastgele adlarla veritabanı şişmesin); eskisi gibi bellekte hesaplanır.
  if (vehicleClass && !VEHICLE_CLASSES.some((c) => c.value === vehicleClass)) {
    return cached(brandModelsSnapshotName(vehicleClass), CACHE_TTL.long, () => computeBrandModelOptions(vehicleClass));
  }
  return snapshotCached(brandModelsSnapshotName(vehicleClass), CACHE_TTL.long, () => computeBrandModelOptions(vehicleClass), {
    maxAgeMs: 3 * 60 * 60 * 1000,
  });
}

export async function computeBrandModelOptions(vehicleClass?: string | null): Promise<BrandModelOptions> {
  const classFilter = vehicleClass
    ? { vehicleClass: vehicleClass === "otomobil" ? { $in: ["otomobil", null] } : vehicleClass }
    : {};
  await connectDB();
  const rows = await Car.aggregate<{ _id: string; models: string[] }>([
    { $match: { ...PUBLIC_LISTING_FILTER, ...classFilter, model: { $exists: true, $ne: "" } } },
    { $group: { _id: "$brand", models: { $addToSet: "$model" } } },
  ]);
  const brandModels: Record<string, string[]> = {};
  for (const row of rows) {
    if (!row._id || isNonCarBrand(row._id)) continue;
    const brand = normalizeBrand(row._id);
    if (!brandModels[brand]) {
      brandModels[brand] = [];
    }
    for (const m of row.models) {
      if (m && !brandModels[brand].includes(m)) {
        brandModels[brand].push(m);
      }
    }
  }
  for (const b of Object.keys(brandModels)) {
    brandModels[b].sort((a, b) => a.localeCompare(b, "tr"));
  }
  const brands = Object.keys(brandModels).sort((a, b) => a.localeCompare(b, "tr"));
  const brandFamilies = Object.fromEntries(brands.map((b) => [b, modelFamilies(brandModels[b], b)]));
  return { brands, brandModels, brandFamilies };
}
