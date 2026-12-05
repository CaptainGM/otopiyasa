import { parseDamageReport } from "@/lib/damage-report";
import { DESC_DAMAGE_VERSION, descriptionDamageSummary, parseDescriptionDamage } from "@/lib/description-damage";
import type { DescDamageRecord } from "@/types";

/**
 * ETKİN HASAR: kaynağın boya/değişen özeti ile açıklamadan okunan özetin birleşimi. Piyasa değeri, emsal eğitimi, fırsat kuralı
 * ve hasar şeması aynı sonuca baksın diye tek yerde.
 *
 *  - Kaynak bilgi vermiyorsa ("Belirtilmemiş" ya da boş) açıklamadaki özet kullanılır.
 *  - Kaynak "Tamamı orjinal" diyor ama açıklama işlem bildiriyorsa açıklama kazanır: satıcılar şemayı çoğu zaman hiç işaretlemeden
 *    bırakıyor, şema bu durumda "Tamamı orjinal" görünüyor (5 Ara 2026: bu çelişki 1.089 yayındaki ilanda vardı, örneklerin
 *    çoğunda açıklama gerçekten "2 tam 1 parça lokal boya", "sol ön çamurluk boyalı" gibi işlem yazıyordu).
 *  - Kaynak işlem bildiriyorsa kaynak kazanır (şema parça parça işaretlenmiş, açıklamadan daha ayrıntılı).
 */
export function effectivePaintChange(car: { paintChange?: string | null; descDamage?: DescDamageRecord | null }): {
  paintChange: string | undefined;
  fromDescription: boolean;
} {
  const source = car.paintChange || undefined;
  const fromDesc = car.descDamage?.summary;
  if (!fromDesc) return { paintChange: source, fromDescription: false };
  const report = parseDamageReport(source);
  if (report.unknown) return { paintChange: fromDesc, fromDescription: true };
  if (report.allOriginal && fromDesc !== "Tamamı orjinal") return { paintChange: fromDesc, fromDescription: true };
  return { paintChange: source, fromDescription: false };
}

/** Kayda yazılacak açıklama özeti; açıklamada boya/değişen/tramer bilgisi yoksa yalnızca sürüm yazılır (bir daha hesaplanmasın). */
export function buildDescDamage(description: string | null | undefined): DescDamageRecord {
  const parsed = parseDescriptionDamage(description);
  const summary = descriptionDamageSummary(parsed);
  const record: DescDamageRecord = { v: DESC_DAMAGE_VERSION };
  if (summary) record.summary = summary;
  if (parsed.tramer !== undefined) record.tramer = parsed.tramer;
  if (summary || parsed.tramer !== undefined) record.evidence = parsed.evidence.slice(0, 3);
  return record;
}

/** Kayıttaki özet eski sürümle mi hesaplandı (ya da hiç hesaplanmadı mı)? */
export function descDamageOutdated(record: DescDamageRecord | null | undefined): boolean {
  return !record || record.v !== DESC_DAMAGE_VERSION;
}
