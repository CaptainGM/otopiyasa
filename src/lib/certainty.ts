/**
 * KESİNLİK GÖSTERİMİ (web istemcisi ve sunucu ortak; mobil karşılığı mobile/lib/utils/certainty.dart). Ağır katalog
 * modüllerini içe aktarmaz: istemci paketine girer.
 *
 * Kesin (düz yazılır): ilanın kendi değeri; sürüm adından ya da aynı marka/model/motor ilanlarından doldurulmuş değer
 * (lib/spec-fill.ts, kullanıcı kararı: aynı paketteki araç aynı araçtır); marka resmi teknik verisi; yasal zorunluluk.
 * Tahmin ("~"): katalog ve türetilmiş teknik veri, aynı paketteki ilanların donanım payı, paket adı/dönem kuralı, AI tahmini.
 * Kaynak beygiri aralık verdiyse aralık yazılır ("101–125 HP"): tam sayı uydurulmaz.
 */
import { horsepowerRangeOf } from "@/lib/spec-fill";

export type TechSpecFieldName = "acceleration" | "topSpeed" | "torque" | "trunkCapacity" | "fuelTank" | "curbWeight";

interface SpecsLike {
  specSource?: string;
  fieldSource?: Partial<Record<TechSpecFieldName, string>>;
}

/** Teknik veri değeri kesin mi? Alan bazında kaynağı olmayan eski yanıtta bloğun kaynağına bakılır. */
export function isCertainSpec(specs: SpecsLike | null | undefined, field: TechSpecFieldName): boolean {
  if (!specs) return false;
  const src = specs.fieldSource?.[field];
  if (src) return src === "listing" || src === "equivalent" || src === "web";
  return specs.specSource === "web" || specs.specSource === "listing";
}

/** Donanım dayanağı kesin mi: ilanın kendi metni ya da yasal zorunluluk. */
export function isCertainEquipmentSource(source?: string | null): boolean {
  return source === "ilan" || source === "mevzuat";
}

interface HorsepowerFeatures {
  horsepower?: number | null;
  horsepowerRange?: number[] | null;
  filledFrom?: { horsepower?: string | null } | null;
}

/** Ekrandaki beygir: tam değer "110 HP", kaynağın aralığı "101–125 HP" / "50 HP'ye kadar"; bilinmiyorsa null. */
export function horsepowerText(features: HorsepowerFeatures | null | undefined, sourceSite?: string | null): string | null {
  const hp = features?.horsepower;
  if (!hp || hp <= 0) return null;
  if (!features?.filledFrom?.horsepower) {
    const range = horsepowerRangeOf({ sourceSite, horsepower: hp, horsepowerRange: features?.horsepowerRange });
    if (range) return range[0] > 0 ? `${range[0]}–${range[1]} HP` : `${range[1]} HP'ye kadar`;
  }
  return `${hp} HP`;
}

/** Alan sürüm adından ya da eşdeğer ilanlardan mı dolduruldu (null/boş işaret "doldurulmamış" demektir)? */
export function isFilledField(
  features: { filledFrom?: Partial<Record<"horsepower" | "engineSize" | "drivetrain" | "fuelTank", string | null>> | null } | null | undefined,
  field: "horsepower" | "engineSize" | "drivetrain" | "fuelTank"
): boolean {
  return Boolean(features?.filledFrom?.[field]);
}
