import { connectDB } from "@/lib/mongodb";
import { Car } from "@/models/Car";
import { PUBLIC_LISTING_FILTER } from "@/lib/listing-visibility";
import { familyQuery } from "@/lib/comparables";
import { buildPriceScale, dedupeCandidates, type PriceScale, type ScaleCar } from "@/lib/price-scale";
import { cached, CACHE_TTL } from "@/lib/cache";
import { damageClassOf, damageClassOfLevel } from "@/lib/damage-effective";
import { parseDamageReport } from "@/lib/damage-report";
import { listingVariantKey } from "@/lib/listing-variant";
import type { DescDamageRecord } from "@/types";

/**
 * En fazla bu kadar aday okunur (satış formuyla aynı, bkz. sell-estimate-data.ts). Eskiden 50'ydi: çok ilanlı modellerde ailenin
 * rastgele 50 ilanından "aynı yıl, km, hasar, donanım" kademesi nadiren 5 emsale ulaşıyor, medyan ham aile geneline düşüyordu.
 */
const CANDIDATE_LIMIT = 1500;

/** Emsal adayının okunan alanları: fiyat, yıl, km, hasar (boya/değişen ve ağır hasar kaydı), paket ve donanım. */
export const SCALE_CANDIDATE_SELECT =
  "price year mileage damageFlag sourceSite listingUrl paintChange descDamage.summary city model title features.engineSize features.fuelType features.transmission features.horsepower";

/** Veritabanı belgesini fiyat skalasının girdisine çevirir (hasar bayrağı, donanım alanları). */
export function toScaleCar(doc: {
  price: number;
  year: number;
  mileage?: number;
  damageFlag?: boolean;
  sourceSite?: string | null;
  listingUrl?: string | null;
  paintChange?: string | null;
  descDamage?: DescDamageRecord | null;
  city?: string | null;
  model?: string | null;
  title?: string | null;
  features?: { engineSize?: number | null; fuelType?: string | null; transmission?: string | null; horsepower?: number | null };
}): ScaleCar {
  return {
    price: doc.price,
    year: doc.year,
    mileage: doc.mileage ?? 0,
    damaged: doc.damageFlag === true,
    damageClass: damageClassOf(doc),
    variant: listingVariantKey(doc),
    city: doc.city ?? null,
    model: doc.model ?? null,
    title: doc.title ?? null,
    engineSize: doc.features?.engineSize ?? null,
    fuelType: doc.features?.fuelType ?? null,
    transmission: doc.features?.transmission ?? null,
    horsepower: doc.features?.horsepower ?? null,
  };
}

/**
 * İlanın fiyat skalası. Emsaller yalnızca yayındaki ilanlardan (PUBLIC_LISTING_FILTER: bayraklı fiyatlar dâhil değil) ve aynı
 * model ailesinden (familyQuery, emsal kuralının tek yeri) ±3 yıl içinde seçilir. İlan yoksa ya da yayında değilse null.
 */
export async function loadPriceScale(carId: string, preloadedSubject?: any): Promise<PriceScale | null> {
  return cached(`pricescale:${carId}`, CACHE_TTL.medium, async () => {
    await connectDB();
    const subject = (preloadedSubject || (await Car.findOne({ _id: carId, ...PUBLIC_LISTING_FILTER })
      .select("brand model title year mileage price vehicleClass damageFlag sourceSite listingUrl paintChange descDamage.summary city features")
      .lean())) as unknown as Parameters<typeof toScaleCar>[0] & { _id: unknown; brand: string; model: string; vehicleClass?: string };
    if (!subject) return null;

    const candidates = (await Car.find({
      ...PUBLIC_LISTING_FILTER,
      ...familyQuery({ brand: subject.brand, model: subject.model, vehicleClass: subject.vehicleClass }),
      _id: { $ne: subject._id },
      year: { $gte: subject.year - 3, $lte: subject.year + 3 },
    })
      .select(SCALE_CANDIDATE_SELECT)
      .limit(CANDIDATE_LIMIT)
      .lean()) as unknown as Array<Parameters<typeof toScaleCar>[0]>;

    const subjectScale = toScaleCar(subject);
    return buildPriceScale(subjectScale, dedupeCandidates(subjectScale, candidates.map(toScaleCar)));
  });
}

export interface FormScaleInput {
  brand: string;
  model: string;
  year: number;
  mileage: number;
  condition: "clean" | "painted" | "damaged";
  /** Parça şemasından adetler; şema boşsa null (boyalı beyanda hasar sınıfı bilinmez). */
  damage?: { changedParts: number; paintedParts: number; localParts: number } | null;
  variant?: string | null;
  transmission?: string | null;
  fuelType?: string | null;
}

/** Formdaki beyandan hasar sınıfı: ağır hasar kaydı, hatasız ya da şemadaki adetlerin puanı. Boyalı ama şema boşsa null. */
export function formDamageClass(input: Pick<FormScaleInput, "condition" | "damage">): ScaleCar["damageClass"] {
  if (input.condition === "damaged") return "kayitli";
  const d = input.damage;
  if (d && d.changedParts + d.paintedParts + d.localParts > 0) {
    const summary = [
      d.changedParts ? `${d.changedParts} değişen` : "",
      d.paintedParts ? `${d.paintedParts} boyalı` : "",
      d.localParts ? `${d.localParts} lokal boyalı` : "",
    ]
      .filter(Boolean)
      .join(", ");
    return damageClassOfLevel(parseDamageReport(summary).level);
  }
  return input.condition === "clean" ? "temiz" : null;
}

/**
 * Tahmin formu için "benzer ilanlar": ilan sayfasındaki emsal medyanıyla aynı kademeler (paket, yıl, km, hasar durumu, donanım).
 * Formda motor hacmi yok; yakıt ve vitesi aynı emsallerin baskın motoru esas alınır (bkz. inferPackage).
 */
export async function loadFormPriceScale(input: FormScaleInput): Promise<PriceScale> {
  await connectDB();
  const [{ resolveModel }, { modelFamilyRegex }, { brandStorageAliases }, { turkishSearchRegex }] = await Promise.all([
    import("@/lib/price-prediction"),
    import("@/lib/model-family"),
    import("@/lib/normalize-brand"),
    import("@/lib/utils"),
  ]);
  const model = await resolveModel(input.brand, input.model);
  const docs = (await Car.find({
    ...PUBLIC_LISTING_FILTER,
    brand: { $in: brandStorageAliases(input.brand).map((b) => new RegExp(`^${turkishSearchRegex(b)}$`, "i")) },
    model: modelFamilyRegex(model, input.brand),
    year: { $gte: input.year - 3, $lte: input.year + 3 },
  })
    .select(SCALE_CANDIDATE_SELECT)
    .limit(CANDIDATE_LIMIT)
    .lean()) as unknown as Array<Parameters<typeof toScaleCar>[0]>;
  const subject: ScaleCar = {
    price: 0,
    year: input.year,
    mileage: input.mileage,
    damaged: input.condition === "damaged",
    damageClass: formDamageClass(input),
    variant: input.variant ?? null,
    city: null,
    model,
    title: null,
    engineSize: null,
    fuelType: input.fuelType ?? null,
    transmission: input.transmission ?? null,
    horsepower: null,
  };
  return buildPriceScale(subject, docs.map(toScaleCar));
}
