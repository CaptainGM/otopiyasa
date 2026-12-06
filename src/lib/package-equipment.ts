/**
 * PAKET DONANIM İSTATİSTİĞİ: aynı paketteki (kaynağın paket anahtarı + model yılı) ilanların kaçının metninde her donanımın
 * yazdığı. Satıcı bir ilanda yazmasa da aynı paketteki ilanların çoğu yazıyorsa karşılaştırma ekranı o donanımı "~Var %X"
 * gösterir (bkz. evaluateCarEquipment). Aynı paketteki iki ilan böylece aynı sonucu alır: eski motorda paket adı açıklamadaki
 * rastgele bir kelimeden seçildiği için aynı paketteki ilanların %14'ünde donanım satırı ilandan ilana değişiyordu.
 *
 * Donanım model yılıyla değişir, ilanın tarihiyle değişmez: arşivdeki (satılmış) ilanlar da sayılır. Aynı açıklama (galeri
 * şablonu) aynı grupta bir kez sayılır; böylece 20 ilanı aynı metinle yayınlayan bir galeri payı tek başına belirleyemez.
 */

import { Car } from "@/models/Car";
import { PackageEquipment } from "@/models/PackageEquipment";
import { listingVariantKey } from "@/lib/listing-variant";
import {
  ALL_EQUIPMENT_FEATURES,
  evaluateCarEquipment,
  normalizeEquipmentText,
  textEquipmentStatuses,
  type EquipmentCategory,
  type EvaluatedCarInfo,
  type PackageEquipmentStats,
} from "@/lib/catalog/car-equipment";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Arşivden bu kadar gün geriye bakılır (donanım ilanın tarihiyle değişmez; süre yalnızca tarama maliyetini sınırlar). */
const ARCHIVE_WINDOW_DAYS = 365;
/** Paketi yapılandırılmış veren kaynaklar (bkz. listing-variant.ts); üye ilanında paket anahtarı yok. */
const VARIANT_SOURCES = ["arabam", "dod", "otokoc", "carvak", "otoplus", "otomerkezi", "vavacars"];
/** Model yılı ±1: aynı kasa/paket genelde birkaç yıl aynı kalır; tek yılda ilan sayısı az. */
const YEAR_WINDOW = 1;

export interface PackageKeySource {
  sourceSite?: string | null;
  listingUrl?: string | null;
  title?: string | null;
}

/** "kaynak:paket-anahtarı"; kaynak paketi vermiyorsa null. */
export function packageKeyOf(car: PackageKeySource): string | null {
  const variant = listingVariantKey(car);
  return variant && car.sourceSite ? `${car.sourceSite}:${variant}` : null;
}

/** AI donanım tahmininin önbellek anahtarı: aynı paket + model yılı tek cevap alır; paketi olmayan ilanda ilanın kendisi. */
export function equipmentGuessKeyOf(car: PackageKeySource & { _id?: unknown; year?: number }): string {
  const key = packageKeyOf(car);
  return key && car.year ? `${key}|${car.year}` : `car:${String(car._id)}`;
}

/** Açıklamanın başından kısa özet (FNV-1a): aynı galeri şablonunu tanımak için; metnin kendisi bellekte tutulmaz. */
function templateHash(description: string): number {
  const head = normalizeEquipmentText(description).replace(/\s+/g, " ").trim().slice(0, 400);
  let h = 0x811c9dc5;
  for (let i = 0; i < head.length; i++) {
    h ^= head.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export interface PackageGroup {
  n: number;
  counts: Uint32Array; // [var0, yok0, var1, yok1, ...] donanım sırasıyla
  seen: Set<number>;
}

const FEATURE_INDEX = new Map(ALL_EQUIPMENT_FEATURES.map((f, i) => [f.id, i]));

export interface PackageSourceDoc extends PackageKeySource {
  description?: string | null;
  year?: number | null;
}

/** İlanları paket + yıl gruplarına sayar (aynı açıklama şablonu grupta bir kez). Grup anahtarı: "kaynak:paket|yıl". */
export async function accumulatePackageGroups(
  docs: AsyncIterable<unknown> | Iterable<unknown>
): Promise<{ groups: Map<string, PackageGroup>; scanned: number; counted: number }> {
  const groups = new Map<string, PackageGroup>();
  let scanned = 0;
  let counted = 0;
  for await (const raw of docs as AsyncIterable<unknown>) {
    scanned++;
    const d = raw as PackageSourceDoc;
    const key = packageKeyOf(d);
    if (!key || !d.year || d.year < 1950 || !d.description) continue;
    const id = `${key}|${d.year}`;
    let g = groups.get(id);
    if (!g) groups.set(id, (g = { n: 0, counts: new Uint32Array(ALL_EQUIPMENT_FEATURES.length * 2), seen: new Set() }));
    const h = templateHash(d.description);
    if (g.seen.has(h)) continue;
    g.seen.add(h);
    g.n++;
    counted++;
    for (const [featureId, status] of Object.entries(textEquipmentStatuses(`${d.title || ""} ${d.description}`))) {
      const i = FEATURE_INDEX.get(featureId);
      if (i !== undefined) g.counts[i * 2 + (status === "var" ? 0 : 1)]++;
    }
  }
  return { groups, scanned, counted };
}

/** Grubun kayıt biçimi: yalnızca en az bir kez geçen donanımlar. */
export function packageGroupFeatures(g: PackageGroup): Record<string, [number, number]> {
  const f: Record<string, [number, number]> = {};
  ALL_EQUIPMENT_FEATURES.forEach((def, i) => {
    const v = g.counts[i * 2];
    const y = g.counts[i * 2 + 1];
    if (v || y) f[def.id] = [v, y];
  });
  return f;
}

/** İstatistiğin taradığı ilanlar: paket veren kaynaklar, metni olan aktif ilanlar + son bir yılda arşive girenler. */
export function packageSourceQuery(now = Date.now()) {
  const since = new Date(now - ARCHIVE_WINDOW_DAYS * DAY_MS);
  return {
    sourceSite: { $in: VARIANT_SOURCES },
    description: { $nin: ["", null] },
    $or: [{ status: "active" }, { status: "removed", removedAt: { $gte: since } }],
  };
}

/** Tüm paket istatistiğini yeniden hesaplayıp kaydeder (motor günde bir; ilk kurulumda scripts/build-package-equipment.ts). */
export async function refreshPackageEquipment(): Promise<{ scanned: number; counted: number; groups: number; ms: number }> {
  const startedAt = Date.now();
  const runAt = new Date(startedAt);
  const cursor = Car.find(packageSourceQuery(startedAt))
    .select("sourceSite listingUrl title description year")
    .lean()
    .cursor({ batchSize: 500 });
  const { groups, scanned, counted } = await accumulatePackageGroups(cursor);

  const ops: Array<Record<string, unknown>> = [];
  for (const [id, g] of groups) {
    const sep = id.lastIndexOf("|");
    ops.push({
      updateOne: {
        filter: { k: id.slice(0, sep), y: Number(id.slice(sep + 1)) },
        update: { $set: { n: g.n, f: packageGroupFeatures(g), at: runAt } },
        upsert: true,
      },
    });
  }
  for (let i = 0; i < ops.length; i += 1000) {
    await PackageEquipment.bulkWrite(ops.slice(i, i + 1000) as never, { ordered: false });
  }
  // Bu turda hiç ilanı kalmayan paketler silinir.
  await PackageEquipment.deleteMany({ at: { $lt: runAt } });
  return { scanned, counted, groups: groups.size, ms: Date.now() - startedAt };
}

/** Kayıt tazeyse (son hesaplama maxAgeMs'den yeni) dokunmaz; değilse yeniden hesaplar. Yenilenmediyse null. */
export async function refreshPackageEquipmentIfStale(maxAgeMs: number) {
  const last = await PackageEquipment.findOne().sort({ at: -1 }).select("at").lean<{ at?: Date } | null>();
  if (last?.at && Date.now() - new Date(last.at).getTime() < maxAgeMs) return null;
  return refreshPackageEquipment();
}

interface PackageEquipmentDoc {
  k: string;
  y: number;
  n: number;
  f?: Record<string, [number, number]>;
}

/** İlanların paket istatistikleri (model yılı ±1 birleşik); paketi olmayan ya da kaydı olmayan ilanda null. */
export async function loadPackageEquipmentStats(
  cars: Array<PackageKeySource & { year?: number }>
): Promise<Array<PackageEquipmentStats | null>> {
  const keys = cars.map((c) => (c.year ? packageKeyOf(c) : null));
  const years = new Map<string, Set<number>>();
  keys.forEach((k, i) => {
    if (!k) return;
    const set = years.get(k) ?? new Set<number>();
    for (let y = cars[i].year! - YEAR_WINDOW; y <= cars[i].year! + YEAR_WINDOW; y++) set.add(y);
    years.set(k, set);
  });
  if (years.size === 0) return cars.map(() => null);
  const docs = await PackageEquipment.find({ $or: [...years].map(([k, ys]) => ({ k, y: { $in: [...ys] } })) })
    .select("k y n f")
    .lean<PackageEquipmentDoc[]>();
  return cars.map((car, i) => {
    const key = keys[i];
    if (!key || !car.year) return null;
    const rows = docs.filter((d) => d.k === key && Math.abs(d.y - car.year!) <= YEAR_WINDOW);
    if (rows.length === 0) return null;
    const features: Record<string, [number, number]> = {};
    let count = 0;
    for (const r of rows) {
      count += r.n;
      for (const [id, [v, y]] of Object.entries(r.f || {})) {
        const cur = features[id] ?? [0, 0];
        features[id] = [cur[0] + v, cur[1] + y];
      }
    }
    return { count, features };
  });
}

/**
 * Sunucu tarafında donanım matrisi: paket istatistiğiyle birlikte. Karşılaştırma, değerleme raporu ve asistan aynı sonucu
 * göstersin diye hepsi bunu kullanır. İstatistik okunamazsa (veritabanı hatası) yalnızca ilan metni ve kurallarla döner.
 */
export async function evaluateListingsEquipment(cars: EvaluatedCarInfo[]): Promise<EquipmentCategory[][]> {
  const stats = await loadPackageEquipmentStats(cars).catch((err) => {
    console.warn("[PAKET DONANIM] istatistik okunamadı:", (err as Error)?.message || err);
    return cars.map(() => null);
  });
  return cars.map((car, i) => evaluateCarEquipment(car, stats[i]));
}
