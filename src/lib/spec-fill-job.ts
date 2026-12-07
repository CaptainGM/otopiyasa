/**
 * EŞDEĞER İLANLARDAN TEKNİK ALAN DOLDURMA İŞİ (VM motoru; karar mantığı lib/spec-fill.ts).
 *
 * Tam tur (referansı kurar, yayındaki tüm ilanlara bakar) en fazla FULL_EVERY_MS'de bir; aradaki saatlik turlarda yalnız son
 * eklenen/güncellenen ilanlar bellekteki referansla doldurulur. Beygir ya da motor hacmi değişen ilanın adil değeri silinir:
 * saatlik piyasa turu aynı saatte yeniden hesaplar. Yazımlar updatedAt'e dokunmaz (ilanın "son değişikliği" değildir).
 * Geri doldurma ve geri alma: scripts/fill-specs-from-equivalents.ts.
 */
import { Car } from "@/models/Car";
import { FILL_VEHICLE_CLASSES, FillReference, planFills, type FillDoc, type FillField } from "@/lib/spec-fill";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Referansa giren arşiv: son bir yıl (aynı sürümün beygiri ilanın tarihiyle değişmez; süre yalnız tarama maliyetini sınırlar). */
const ARCHIVE_WINDOW_DAYS = 365;
export const FULL_EVERY_MS = 20 * 60 * 60 * 1000;
/** Kısa turda bakılan pencere: son turdan bu yana + pay (tur süresi ve saat farkı). */
const LIGHT_MARGIN_MS = 15 * 60 * 1000;

export const SPEC_FILL_SELECT =
  "sourceSite brand model year title vehicleClass features.horsepower features.horsepowerRange features.engineSize features.engineSizeRaw features.fuelType features.drivetrain features.fuelTank features.filledFrom";

export async function buildFillReference(now = Date.now()): Promise<FillReference> {
  const since = new Date(now - ARCHIVE_WINDOW_DAYS * DAY_MS);
  const ref = new FillReference();
  const cursor = Car.find({
    vehicleClass: { $in: FILL_VEHICLE_CLASSES },
    $or: [{ status: "active" }, { status: "removed", removedAt: { $gte: since } }],
  })
    .select(SPEC_FILL_SELECT)
    .lean()
    .cursor({ batchSize: 1000 });
  for await (const d of cursor) ref.add(d as FillDoc);
  return ref;
}

export interface SpecFillResult {
  scanned: number;
  updated: number;
  fairReset: number;
  byField: Partial<Record<FillField, number>>;
  bySource: Record<string, number>;
  ms: number;
}

/** Aktif ilanlara planı uygular (apply=false: yalnız sayar). since verilirse yalnız o andan sonra eklenen/güncellenen ilanlar. */
export async function runSpecFill(
  ref: FillReference,
  opts: { apply: boolean; since?: Date; onPlan?: (doc: FillDoc & { _id: unknown }, plan: NonNullable<ReturnType<typeof planFills>>) => void }
): Promise<SpecFillResult> {
  const startedAt = Date.now();
  const result: SpecFillResult = { scanned: 0, updated: 0, fairReset: 0, byField: {}, bySource: {}, ms: 0 };
  const cursor = Car.find({
    status: "active",
    vehicleClass: { $in: FILL_VEHICLE_CLASSES },
    ...(opts.since ? { updatedAt: { $gte: opts.since } } : {}),
  })
    .select(SPEC_FILL_SELECT)
    .lean()
    .cursor({ batchSize: 1000 });
  let ops: Array<Record<string, unknown>> = [];
  const flush = async () => {
    if (ops.length === 0) return;
    if (opts.apply) await Car.bulkWrite(ops as never, { ordered: false });
    ops = [];
  };
  for await (const raw of cursor) {
    result.scanned++;
    const doc = raw as FillDoc & { _id: unknown };
    const plan = planFills(doc, ref);
    if (!plan) continue;
    opts.onPlan?.(doc, plan);
    result.updated++;
    const src = doc.sourceSite || "?";
    result.bySource[src] = (result.bySource[src] ?? 0) + 1;
    for (const f of plan.fields) result.byField[f] = (result.byField[f] ?? 0) + 1;
    if (plan.modelInputChanged) result.fairReset++;
    ops.push({
      updateOne: {
        filter: { _id: doc._id },
        update: { $set: plan.set, ...(plan.modelInputChanged ? { $unset: { "market.fairAt": 1 } } : {}) },
        timestamps: false,
      },
    });
    if (ops.length >= 1000) await flush();
  }
  await flush();
  result.ms = Date.now() - startedAt;
  return result;
}

let cached: { builtAt: number; lastRunAt: number; ref: FillReference } | null = null;

/**
 * Saatlik piyasa turunun adımı. Referans yoksa ya da FULL_EVERY_MS'den eskiyse tam tur; değilse son turdan bu yana eklenen ve
 * güncellenen ilanlar. Sonuçta hangi turun çalıştığı (full) da döner.
 */
export async function refreshSpecFills(now = Date.now()): Promise<(SpecFillResult & { full: boolean; referenceDocs: number }) | null> {
  if (!cached || now - cached.builtAt >= FULL_EVERY_MS) {
    const ref = await buildFillReference(now);
    const res = await runSpecFill(ref, { apply: true });
    cached = { builtAt: now, lastRunAt: now, ref };
    return { ...res, full: true, referenceDocs: ref.docs };
  }
  const since = new Date(cached.lastRunAt - LIGHT_MARGIN_MS);
  const res = await runSpecFill(cached.ref, { apply: true, since });
  cached.lastRunAt = now;
  return { ...res, full: false, referenceDocs: cached.ref.docs };
}
