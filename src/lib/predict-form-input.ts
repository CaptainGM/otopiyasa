/**
 * Fiyat tahmini formunun ek girdileri: vites, yakıt, paket ve parça şeması. Web ve mobil form aynı gövdeyi yollar; burada
 * beyaz listeden geçirilip tahmine (predictPrice seçenekleri) ve "satıcıya sorulacaklar" listesine çevrilir. Serbest metin
 * ne tahmine ne rapora yazılır: parça adı kimlikten, paket anahtarın biçiminden doğrulanır.
 *
 * Parça şeması doldurulmadıysa (yalnız "Boyalı / Değişen" seçildiyse) adet bilinmez: tahmin yalnız boyalı işaretiyle yapılır,
 * uydurma adet yazılmaz. Şemada işaretlenen parça varsa değişen, boyalı ve lokal boyalı adetleri ayrı ayrı tahmine girer
 * (bkz. DEFAULT_TUNING "graded").
 */
import { INITIAL_PARTS } from "@/lib/car-parts-layout";
import { normalizeFuelType } from "@/lib/normalize-fuel";
import { normalizeTransmission } from "@/lib/vehicle-attrs";
import type { Condition, DamageDetail, PackageFeatures } from "@/lib/price-prediction";

/** Formda seçilebilen vites ve yakıt türleri (ilanlardaki adlarla aynı). */
export const FORM_TRANSMISSIONS = ["Manuel", "Otomatik", "Yarı Otomatik"] as const;
export const FORM_FUELS = ["Benzin", "Dizel", "LPG & Benzin", "Hibrit", "Elektrik"] as const;

/** Şemadaki parça durumu → ilan ekspertiz adı (kaynakların parça listesindeki adlarla aynı). */
const PART_STATE_NAMES: Record<string, string> = {
  lokal: "Lokal Boyanmış",
  boyali: "Boyanmış",
  degisen: "Değişmiş",
};

const PART_NAME_BY_ID = new Map(INITIAL_PARTS.map((p) => [p.id, p.name]));

/** Paket anahtarı yalnızca küçük harf, rakam ve tire (bkz. listing-variant.ts slugifyVariant). */
const VARIANT_KEY = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_VARIANT_LENGTH = 160;

export interface FormPredictInput {
  condition: Condition;
  features: PackageFeatures | undefined;
  variant: string | null;
  /** Parça şemasından adetler; şema doldurulmadıysa undefined (yalnız durum işareti kullanılır). */
  damage: Partial<DamageDetail> | undefined;
  /** "Satıcıya sorulacaklar" için şemada işaretlenen parçalar. */
  damageParts: { name: string; state: string }[] | null;
  /** "1 değişen, 2 boyalı" biçiminde özet (ilanlardaki boya/değişen özetiyle aynı biçim); şema boşsa null. */
  paintSummary: string | null;
}

export function parseFormPredictInput(body: Record<string, unknown>): FormPredictInput {
  let condition: Condition = body.condition === "damaged" || body.condition === "painted" ? body.condition : "clean";

  const gear = typeof body.transmission === "string" ? normalizeTransmission(body.transmission) : null;
  const fuelRaw = typeof body.fuelType === "string" ? normalizeFuelType(body.fuelType) : null;
  const fuel = fuelRaw && (FORM_FUELS as readonly string[]).includes(fuelRaw) ? fuelRaw : null;
  const features: PackageFeatures | undefined = gear || fuel ? { transmission: gear, fuelType: fuel } : undefined;

  const variantRaw = typeof body.variant === "string" ? body.variant.trim() : "";
  const variant = variantRaw && variantRaw.length <= MAX_VARIANT_LENGTH && VARIANT_KEY.test(variantRaw) ? variantRaw : null;

  const seen = new Set<string>();
  const damageParts: { name: string; state: string }[] = [];
  let changedParts = 0;
  let paintedParts = 0;
  let localParts = 0;
  if (Array.isArray(body.parts)) {
    for (const raw of body.parts.slice(0, 40)) {
      if (!raw || typeof raw !== "object") continue;
      const { id, state } = raw as { id?: unknown; state?: unknown };
      if (typeof id !== "string" || typeof state !== "string" || seen.has(id)) continue;
      const name = PART_NAME_BY_ID.get(id);
      const stateName = PART_STATE_NAMES[state];
      if (!name || !stateName) continue;
      seen.add(id);
      damageParts.push({ name, state: stateName });
      if (state === "degisen") changedParts++;
      else if (state === "boyali") paintedParts++;
      else localParts++;
    }
  }

  const marked = changedParts + paintedParts + localParts;
  let damage: Partial<DamageDetail> | undefined;
  let paintSummary: string | null = null;
  if (marked > 0) {
    // Şemada parça işaretlenmişse araç "temiz" olamaz (eski istemci durumu güncellemese de).
    if (condition === "clean") condition = "painted";
    damage = { changedParts, paintedParts, localParts, paintUnknown: 0 };
    paintSummary = [
      changedParts ? `${changedParts} değişen` : null,
      paintedParts ? `${paintedParts} boyalı` : null,
      localParts ? `${localParts} lokal boyalı` : null,
    ]
      .filter(Boolean)
      .join(", ");
  } else if (condition === "clean") {
    damage = { changedParts: 0, paintedParts: 0, localParts: 0, paintUnknown: 0 };
  }

  return { condition, features, variant, damage, damageParts: damageParts.length ? damageParts : null, paintSummary };
}
