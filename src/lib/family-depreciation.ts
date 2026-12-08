import { Car } from "@/models/Car";
import { cached } from "@/lib/cache";
import { PUBLIC_LISTING_FILTER } from "@/lib/listing-visibility";
import { escapeRegExp } from "@/lib/utils";
import { familyModelNames } from "@/lib/model-family";
import { conditionOfRow, modelEffects, type DepreciationEffects } from "@/lib/depreciation";
import { BRAND_MODEL_INDEX } from "@/lib/query-hints";

/**
 * Değer Kaybı sayfasının ilan kümesi: markanın yayındaki model adlarından seçilen modelin ailesi (familyModelNames; "Tiggo 7 Pro"
 * seçilince donanım adları da), fiyatı 50 bin–40 milyon TL arası, en yeni FAMILY_LISTING_LIMIT ilan. Değer Kaybı sayfası, ilan
 * sayfasındaki değerleme raporu ve fiyat tahmini aynı yıllık oranı göstersin diye tek yerde.
 */
export const FAMILY_LISTING_LIMIT = 3000;

export async function familyListingFilter(brand: string, model: string): Promise<Record<string, unknown>> {
  const brandRegex = new RegExp(`^${escapeRegExp(brand)}$`, "i");
  // distinct komutu indeks ipucu almıyor; aynı iş ipuçlu gruplamayla yapılır (Skywell 4,0 sn → 0,10 sn; bkz. BRAND_MODEL_INDEX).
  const groups = await Car.aggregate<{ _id: unknown }>([
    { $match: { ...PUBLIC_LISTING_FILTER, brand: brandRegex } },
    { $group: { _id: "$model" } },
  ]).option({ hint: BRAND_MODEL_INDEX });
  const rawNames = groups.map((group) => group._id);
  const modelNames = familyModelNames(
    rawNames.filter((name): name is string => typeof name === "string" && name.length > 0),
    brand,
    model
  );
  return { ...PUBLIC_LISTING_FILTER, brand: brandRegex, model: { $in: modelNames }, price: { $gte: 50_000, $lte: 40_000_000 } };
}

/** Durum (temiz/boyalı/ağır hasarlı) adil değerle aynı kuraldan okunsun diye gereken alanlar (bkz. conditionOfRow). */
export const FAMILY_CONDITION_FIELDS = { sourceSite: 1, damageFlag: 1, paintChange: 1, "descDamage.summary": 1 } as const;

const SIX_HOURS = 6 * 60 * 60 * 1000;

/**
 * Model ailesinin değer kaybı etkileri (Değer Kaybı sayfasındaki "Yaşın etkisi", "Pratikte yıllık" ...). Fiyat tahmini eskiden
 * bu oranı yalnızca kendi eğitim örneğinden (ailenin en son güncellenen 200 ilanı) hesaplıyordu: aynı model için tahmin sayfası
 * ile Değer Kaybı sayfası farklı oran gösteriyordu (6 Ara 2026, Egea: %6,3 / %5,4). Sunucu belleğinde 6 saat tutulur (sayfanın
 * CDN süresiyle aynı). İlan yoksa null.
 */
export async function familyDepreciationEffects(brand: string, model: string): Promise<DepreciationEffects | null> {
  const key = `family-dep:${brand.toLocaleLowerCase("tr-TR")}|${model.toLocaleLowerCase("tr-TR")}`;
  return cached(key, SIX_HOURS, async () => {
    const filter = await familyListingFilter(brand, model);
    const docs = await Car.find(filter, { year: 1, price: 1, mileage: 1, ...FAMILY_CONDITION_FIELDS })
      .sort({ createdAt: -1 })
      .limit(FAMILY_LISTING_LIMIT)
      .hint(BRAND_MODEL_INDEX)
      .lean<
        {
          year: number;
          price: number;
          mileage?: number;
          sourceSite?: string;
          damageFlag?: boolean;
          paintChange?: string;
          descDamage?: { summary?: string } | null;
        }[]
      >();
    if (docs.length === 0) return null;
    return modelEffects(docs.map((c) => ({ year: c.year, mileage: c.mileage ?? 0, price: c.price, condition: conditionOfRow(c) })));
  });
}
