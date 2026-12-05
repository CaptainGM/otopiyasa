/**
 * Radar kayıtları: oluşturma, güncelleme, listeleme. /api/radar uçları ve eski /api/subscriptions ucu (eski mobil
 * sürümler) aynı kuralları buradan kullanır.
 */
import { Types } from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { Subscription } from "@/models/Subscription";
import { User } from "@/models/User";
import { RadarHit } from "@/models/RadarHit";
import { radarKind, serializeRadar, type RadarDoc, type RadarDTO } from "@/lib/radar";
import { MAX_RADARS_PER_USER, radarFiltersOf, sanitizeRadarFilters, type RadarFilters } from "@/lib/radar-filters";

export type RadarResult = { ok: true; radar: RadarDTO } | { ok: false; status: number; error: string };

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");
const amount = (v: unknown, min: number, max: number) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : null;
};
const flag = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);

/** Ölçüt eşitliği (aynı radarı ikinci kez kurmayı engellemek için): anahtar sırasından bağımsız. */
function sameFilters(a: RadarFilters, b: RadarFilters): boolean {
  const norm = (f: RadarFilters) =>
    JSON.stringify(
      Object.entries(f)
        .map(([k, v]) => [k, typeof v === "string" ? v.toLocaleLowerCase("tr-TR") : v])
        .sort(([x], [y]) => String(x).localeCompare(String(y)))
    );
  return norm(a) === norm(b);
}

export async function listRadars(userId: string): Promise<RadarDTO[]> {
  await connectDB();
  const docs = await Subscription.find({ user: userId }).sort({ createdAt: -1 }).lean<RadarDoc[]>();
  return docs.map(serializeRadar);
}

/**
 * Yeni radar ya da ortalama alarmı. legacy: eski mobil sürümün gövdesi ({brand, model, maxPrice, targetAvgPrice});
 * o sürümler yalnızca e-posta biliyordu, bu yüzden e-posta açık başlar.
 */
export async function createRadar(userId: string, body: Record<string, unknown>, opts: { legacy?: boolean } = {}): Promise<RadarResult> {
  const targetAvgPrice = amount(body.targetAvgPrice, 1, 1_000_000_000);
  const isAvg = body.kind === "avg" || targetAvgPrice !== null;
  const source = (body.filters && typeof body.filters === "object" ? body.filters : body) as Record<string, unknown>;

  let filters: RadarFilters;
  if (isAvg) {
    const brand = text(source.brand, 40);
    if (!brand) return { ok: false, status: 400, error: "Ortalama fiyat alarmı için marka seçmelisin." };
    if (!targetAvgPrice) return { ok: false, status: 400, error: "Hedef ortalama fiyatı gir." };
    const model = text(source.model, 60);
    filters = model ? { brand, model } : { brand };
  } else {
    const res = sanitizeRadarFilters(source);
    if (!res.ok) return { ok: false, status: 400, error: res.error };
    filters = res.filters;
  }

  await connectDB();
  // Bildirim hesabın kendi (doğrulanmış) adresine gider; gövdedeki e-posta yok sayılır.
  const user = await User.findById(userId).select("email").lean<{ email?: string }>();
  if (!user?.email) return { ok: false, status: 404, error: "Kullanıcı bulunamadı." };

  const existing = await Subscription.find({ user: userId }).lean<RadarDoc[]>();
  if (existing.length >= MAX_RADARS_PER_USER) {
    return { ok: false, status: 400, error: `En fazla ${MAX_RADARS_PER_USER} radar tutabilirsin. Önce birini sil.` };
  }
  const kind = isAvg ? "avg" : "radar";
  const twin = existing.find((doc) => radarKind(doc) === kind && sameFilters(radarFiltersOf(doc), filters));
  if (twin && (kind === "radar" || twin.targetAvgPrice === targetAvgPrice)) {
    return { ok: false, status: 409, error: "Bu ölçütle zaten bir radarın var." };
  }

  const created = await Subscription.create({
    user: userId,
    email: user.email,
    kind,
    name: text(body.name, 60),
    filters,
    // Eski alanlar da yazılır: geri alınan bir sürüm ya da eski istemci kaydı okuyabilsin.
    brand: filters.brand || null,
    model: filters.model || null,
    yearMin: filters.yearMin ?? null,
    yearMax: filters.yearMax ?? null,
    maxPrice: filters.priceMax ?? null,
    targetAvgPrice: isAvg ? targetAvgPrice : null,
    notifyPush: flag(body.notifyPush, true),
    notifyEmail: flag(body.notifyEmail, opts.legacy === true),
    includePriceDrops: flag(body.includePriceDrops, true),
    active: true,
  });
  return { ok: true, radar: serializeRadar(created.toObject() as RadarDoc) };
}

/** Aç/kapat, kanal seçimi, ad ya da ölçüt değişikliği. */
export async function updateRadar(userId: string, id: string, body: Record<string, unknown>): Promise<RadarResult> {
  if (!Types.ObjectId.isValid(id)) return { ok: false, status: 400, error: "Geçersiz radar." };
  await connectDB();
  const doc = await Subscription.findOne({ _id: id, user: userId }).lean<RadarDoc>();
  if (!doc) return { ok: false, status: 404, error: "Radar bulunamadı." };

  const set: Record<string, unknown> = {};
  for (const key of ["active", "notifyPush", "notifyEmail", "includePriceDrops"] as const) {
    if (typeof body[key] === "boolean") set[key] = body[key];
  }
  if (typeof body.name === "string") set.name = text(body.name, 60);
  const kind = radarKind(doc);
  if (kind === "avg" && body.targetAvgPrice !== undefined) {
    const target = amount(body.targetAvgPrice, 1, 1_000_000_000);
    if (!target) return { ok: false, status: 400, error: "Hedef ortalama fiyatı gir." };
    set.targetAvgPrice = target;
  }
  if (kind === "radar" && body.filters && typeof body.filters === "object") {
    const res = sanitizeRadarFilters(body.filters);
    if (!res.ok) return { ok: false, status: 400, error: res.error };
    Object.assign(set, {
      filters: res.filters,
      brand: res.filters.brand || null,
      model: res.filters.model || null,
      yearMin: res.filters.yearMin ?? null,
      yearMax: res.filters.yearMax ?? null,
      maxPrice: res.filters.priceMax ?? null,
    });
  }
  // Eski kayıtta kind yoksa yazılır: kanal tercihleri artık açıkça kayıtlı.
  if (!doc.kind) {
    set.kind = kind;
    if (set.notifyEmail === undefined && doc.notifyEmail === undefined) set.notifyEmail = true;
  }
  if (Object.keys(set).length === 0) return { ok: true, radar: serializeRadar(doc) };

  const updated = await Subscription.findOneAndUpdate({ _id: id, user: userId }, { $set: set }, { new: true }).lean<RadarDoc>();
  if (!updated) return { ok: false, status: 404, error: "Radar bulunamadı." };
  return { ok: true, radar: serializeRadar(updated) };
}

export async function deleteRadar(userId: string, id: string): Promise<boolean> {
  if (!Types.ObjectId.isValid(id)) return false;
  await connectDB();
  const res = await Subscription.deleteOne({ _id: id, user: userId });
  if (res.deletedCount > 0) await RadarHit.deleteMany({ sub: id }).catch(() => undefined);
  return res.deletedCount > 0;
}
