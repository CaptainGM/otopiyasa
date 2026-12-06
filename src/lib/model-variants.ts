/**
 * Tahmin formundaki "Paket" seçimi: bir model ailesinin yayındaki ilanlarında görülen paketler (motor + donanım; bkz.
 * listing-variant.ts). Seçilen paketin anahtarı tahmine gider; tahmin aynı paketteki ilanların modele göre ortalama farkını
 * (paket sapması, az ilanda sıfıra büzülür) ekler.
 *
 * Paket anahtarı kaynağa özgüdür (her site paketi kendi adıyla yazar): aynı görünen ada sahip anahtarlardan en çok ilanı olan
 * seçilir; adet o anahtarın ilan sayısıdır (tahmindeki paket sapması da yalnız o anahtardaki ilanlardan gelir).
 */
import { listingVariantKey, variantLabel, type VariantSource } from "@/lib/listing-variant";

export interface VariantOption {
  key: string;
  label: string;
  /** Bu anahtarla yayındaki ilan sayısı (model yılı ±2). */
  count: number;
}

/** Listede gösterilecek en az ilan sayısı: tek ilanlık paketin sapması zaten neredeyse sıfıra büzülür. */
export const VARIANT_MIN_LISTINGS = 2;
const MAX_OPTIONS = 40;

export function groupVariants(docs: VariantSource[], brand: string, model: string, max = MAX_OPTIONS): VariantOption[] {
  const byKey = new Map<string, number>();
  for (const d of docs) {
    const key = listingVariantKey(d);
    if (key) byKey.set(key, (byKey.get(key) ?? 0) + 1);
  }
  const byLabel = new Map<string, { key: string; count: number }>();
  for (const [key, count] of byKey) {
    const label = variantLabel(key, brand, model);
    if (!label) continue;
    const current = byLabel.get(label);
    if (!current || count > current.count) byLabel.set(label, { key, count });
  }
  return [...byLabel.entries()]
    .filter(([, v]) => v.count >= VARIANT_MIN_LISTINGS)
    .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0], "tr"))
    .slice(0, max)
    .map(([label, v]) => ({ key: v.key, label, count: v.count }));
}

/** Paket bilgisini yapılandırılmış veren kaynaklar (bkz. listing-variant.ts). */
const VARIANT_SOURCES = ["arabam", "dod", "otokoc", "carvak", "otoplus", "otomerkezi", "vavacars"];

export async function listModelVariants(brand: string, model: string, year?: number | null): Promise<VariantOption[]> {
  const [{ Car }, { resolveModel }, { modelFamilyRegex }, { turkishSearchRegex }, { brandStorageAliases }, { PUBLIC_LISTING_FILTER }] =
    await Promise.all([
      import("@/models/Car"),
      import("@/lib/price-prediction"),
      import("@/lib/model-family"),
      import("@/lib/utils"),
      import("@/lib/normalize-brand"),
      import("@/lib/listing-visibility"),
    ]);
  const resolved = await resolveModel(brand, model);
  const docs = (await Car.find({
    ...PUBLIC_LISTING_FILTER,
    brand: { $in: brandStorageAliases(brand).map((b) => new RegExp(`^${turkishSearchRegex(b)}$`, "i")) },
    model: modelFamilyRegex(resolved, brand),
    ...(year && Number.isFinite(year) ? { year: { $gte: year - 2, $lte: year + 2 } } : {}),
    sourceSite: { $in: VARIANT_SOURCES },
  })
    .select("sourceSite listingUrl title")
    .limit(4000)
    .lean()) as unknown as VariantSource[];
  return groupVariants(docs, brand, resolved);
}
