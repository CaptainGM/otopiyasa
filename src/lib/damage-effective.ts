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

/** Boya/değişen özeti işlem bildiriyor mu (1) yoksa temiz ya da bilinmiyor mu (0). */
export function derivePainted(paintChange?: string): number {
  if (!paintChange) return 0;
  const s = paintChange.toLocaleLowerCase("tr-TR");
  // "Boya/değişen yok" boya kelimesini içeriyor ama temiz araçtır (kurumsal kaynakların yazımı).
  if (/orijinal|orjinal|boyasız|boyasiz|değişensiz|degisensiz|değişen\s+yok/.test(s)) return 0;
  return /boya|değişen|degisen|lokal/.test(s) ? 1 : 0;
}

/**
 * `damageFlag`'i HER tramer (sigorta hasar) kaydında işaretleyen kurumsal kaynaklar. Arabam'da aynı alan "Ağır Hasarlı" demektir
 * (ilanların %0,6'sı); bu kaynaklarda ise tramerli ilan oranı %2–41 (6 Ara 2026: Carvak 46/111, Otomerkezi 30/230, VavaCars 7/22,
 * Otokoç 24/1.170). Fiyat modelinde "hasar kayıtlı" katsayısı ağır hasardan öğrenildiği için küçük bir tramer kaydı aracı pert gibi
 * ucuzlatıyordu; bu kaynaklarda tramer kaydı ağır hasar sayılmaz, boya/değişen durumu ekspertizden gelir. Üye ilanında soru "tramer
 * veya ağır hasar" diye soruluyor ve boya bilgisi boş kalıyor: ağır hasar sayılmaya devam eder (güvenli taraf).
 * Geriye dönük test (scratch/backtest-g.ts, 96 kurumsal tramerli ilan): ±%20 içinde %88,5 → %93,8, medyan hata %8,4 → %7,5.
 */
export const TRAMER_FLAG_SOURCES: ReadonlySet<string> = new Set(["carvak", "otomerkezi", "otokoc", "vavacars"]);

/** Kayıtta ağır hasar (pert/ağır hasar kaydı) var mı; kurumsal kaynakların tramer işareti sayılmaz (bkz. TRAMER_FLAG_SOURCES). */
export function heavyDamageRecord(car: { damageFlag?: boolean | null; sourceSite?: string | null }): boolean {
  return Boolean(car.damageFlag) && !TRAMER_FLAG_SOURCES.has(car.sourceSite ?? "");
}

/** Hasar kaydının ekrandaki adı; anlamı kaynağa göre değişir (bkz. heavyDamageRecord). Kayıt yoksa boş. */
export function damageRecordLabel(car: { damageFlag?: boolean | null; sourceSite?: string | null }): string {
  if (!car.damageFlag) return "";
  const heavy = heavyDamageRecord(car);
  return heavy && car.sourceSite !== "user" ? "Ağır hasar kaydı" : heavy ? "Hasar kaydı (tramer ya da ağır hasar)" : "Hasar kaydı (tramer)";
}

export type ListingCondition = "clean" | "painted" | "damaged";

/**
 * İlanın fiyat durumu: ağır hasar kaydı varsa "damaged", etkin boya/değişen özeti (açıklamadaki beyan dahil) işlem bildiriyorsa
 * "painted", değilse "clean". Adil değer (market-fair conditionOf), fiyat modelinin eğitim satırları ve değer kaybı sayfası
 * (depreciation conditionOfRow) aynı sonucu versin diye tek yerde; eskiden değer kaybı yalnızca kaynağın ham özetine bakıyordu.
 */
export function listingCondition(car: {
  damageFlag?: boolean | null;
  sourceSite?: string | null;
  paintChange?: string | null;
  descDamage?: DescDamageRecord | null;
}): ListingCondition {
  if (heavyDamageRecord(car)) return "damaged";
  return derivePainted(effectivePaintChange(car).paintChange) > 0 ? "painted" : "clean";
}

/** Parça şemasında işaretli sayılan durumlar. */
export const MARKED_PART_STATES = new Set(["Boyanmış", "Lokal Boyanmış", "Değişmiş"]);

/**
 * Gösterilecek ve sorulacak parça listesi: kaynağın işaretli şeması; kaynak şeması hiç işaretlenmemişse (eski kayıtlarda parça
 * şeması okunmamıştı: 6 Ara 2026'da boya/değişen bildiren yayındaki ilanların %30,8'i, bunların yarısında açıklama parça adı
 * yazıyor) açıklamadan okunan parçalar. Açıklama özeti kazandıysa (bkz. effectivePaintChange) kaynağın şeması kullanılmaz.
 */
export function effectiveDamageParts(car: {
  paintChange?: string | null;
  descDamage?: DescDamageRecord | null;
  damageParts?: { name?: string | null; state?: string | null }[] | null;
  description?: string | null;
}): { parts: { name: string; state: string }[]; fromDescription: boolean } {
  const effective = effectivePaintChange(car);
  const source = effective.fromDescription
    ? []
    : (car.damageParts || []).map(partNameState).filter((p) => p.name);
  if (source.some((p) => MARKED_PART_STATES.has(p.state))) return { parts: source, fromDescription: false };
  const fromText = car.description ? parseDescriptionDamage(car.description).parts : [];
  // Açıklama ilandaki adetten fazla işlemli parça sayıyorsa başka bir şey anlatıyor olabilir (eski hasar, onarım öncesi): kullanılmaz.
  const affected = parseDamageReport(effective.paintChange).affected;
  const markedInText = fromText.filter((p) => MARKED_PART_STATES.has(p.state)).length;
  if (fromText.length > 0 && (affected === 0 || markedInText <= affected)) return { parts: fromText, fromDescription: true };
  return { parts: source, fromDescription: false };
}

/** Kaynak parça kaydı: bazı eski kayıtlarda ad "Kaput: Boyanmış" biçiminde tek alanda. */
function partNameState(p: { name?: string | null; state?: string | null }): { name: string; state: string } {
  const raw = (p.name || "").trim();
  const idx = raw.indexOf(":");
  if (idx > 0) return { name: raw.slice(0, idx).trim(), state: (p.state || raw.slice(idx + 1)).trim() };
  return { name: raw, state: (p.state || "").trim() };
}

/**
 * Fiyat skalasındaki hasar durumu sınıfı (bkz. price-scale.ts DamageClass): ağır hasar kaydı "kayitli"; boya/değişen puanına göre
 * temiz / hafif / orta / ağır işlem (damage-report.ts seviyesi). Bilgi yoksa ya da adet yazılmamışsa null.
 */
export function damageClassOf(car: {
  damageFlag?: boolean | null;
  sourceSite?: string | null;
  paintChange?: string | null;
  descDamage?: DescDamageRecord | null;
}): "temiz" | "hafif" | "orta" | "agir" | "kayitli" | null {
  if (heavyDamageRecord(car)) return "kayitli";
  return damageClassOfLevel(parseDamageReport(effectivePaintChange(car).paintChange).level);
}

/** Boya/değişen seviyesinden sınıf (formdaki parça şeması da aynı seviyeyle sınıflanır). */
export function damageClassOfLevel(level: string): "temiz" | "hafif" | "orta" | "agir" | null {
  return level === "original" ? "temiz" : level === "light" ? "hafif" : level === "moderate" ? "orta" : level === "heavy" ? "agir" : null;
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

/**
 * Açıklamayı yazan sorgu güncellemesine açıklama özetini de ekler (Car modelinin updateOne/updateMany/findOneAndUpdate kancası).
 * 5 Ara 2026: özet yalnızca saveListing'de hesaplanıyordu; Arabam detay tamamlama (ilan açılınca, G/D modları), kurumsal detay
 * tamamlayıcı (VM) ve bakım betikleri açıklamayı yazıp özeti eski bırakıyordu. Aynı güncellemede özet açıkça verilmişse dokunulmaz.
 * Etkin hasar değişmiş olabileceği için adil değer bir sonraki saatlik turda yeniden hesaplanır (market.fairAt silinir).
 */
export function addDescDamageToUpdate(update: Record<string, any> | null | undefined): void {
  if (!update) return;
  const set = (update.$set ?? update) as Record<string, any>;
  if (typeof set.description !== "string" || !set.description || set.descDamage !== undefined) return;
  set.descDamage = buildDescDamage(set.description);
  if (update.$set && set["market.fairAt"] === undefined && set.market === undefined) {
    update.$unset = { ...(update.$unset || {}), "market.fairAt": 1 };
  }
}
