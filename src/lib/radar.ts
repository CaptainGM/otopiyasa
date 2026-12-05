/**
 * RADAR — kriterine uyan ilan siteye düşer düşmez haber veren kayıtlı arama.
 *
 * Akış (runRadarSweep, sunucudaki motor dakikada bir çalıştırır; tarama turları bitince de çağrılır):
 *  1. Son taramadan (biraz örtüşerek) sonra eklenen herkese açık ilanlar ve son fiyatı düşen ilanlar aday olur.
 *  2. Her radar adayları önce bellekte eler (marka, yıl, fiyat, km), kalanları ana sayfa aramasının sorgu kurucusuyla
 *     (buildCarQuery) veritabanında doğrular: radarın yakaladığı ile aramada görünen aynı kuralla seçilir.
 *  3. "Piyasa altı / fırsat" koşulu varsa ve yeni ilanın adil değeri henüz hesaplanmadıysa hemen hesaplanır (saatlik işi beklemez).
 *  4. Eşleşme RadarHit'e bir kez yazılır (tekil indeks): aynı ilan için ikinci bildirim gitmez, tarama iki makinede
 *     aynı anda çalışsa da bildirimi kaydı ilk yazan gönderir.
 *  5. Uygulama içi bildirim her zaman, push (web + mobil) seçiliyse ve günlük sınır dolmadıysa, e-posta seçiliyse en fazla
 *     30 dakikada bir özet olarak gider.
 */
import os from "node:os";
import { Types } from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { Car } from "@/models/Car";
import { User } from "@/models/User";
import { Subscription } from "@/models/Subscription";
import { RadarHit } from "@/models/RadarHit";
import { RadarState } from "@/models/RadarState";
import { buildCarQuery } from "@/lib/car-query";
import { PUBLIC_LISTING_FILTER } from "@/lib/listing-visibility";
import { computeListingFair } from "@/lib/market-fair";
import { MIN_MARKET_COMPARABLES } from "@/lib/market-thresholds";
import { createNotification } from "@/lib/notify";
import { sendPushToUsers } from "@/lib/web-push";
import { appBaseUrl } from "@/lib/app-url";
import { escapeHtml, isMailerConfigured, safeUrl, sendEmail } from "@/lib/mailer";
import { shouldNotifySegmentAlert } from "@/lib/segment-alert";
import { brandStorageAliases } from "@/lib/normalize-brand";
import { modelFamilyRegex } from "@/lib/model-family";
import {
  BELOW_MARKET_MIN_DISC,
  EMAIL_DIGEST_MIN_MS,
  brandAliasSet,
  collapseDuplicateHits,
  compactTl,
  prefilterCandidate,
  pushBudget,
  radarFiltersOf,
  radarLabel,
  radarNotification,
  radarSearchHref,
  recentPriceDrop,
  toCarFilters,
  type RadarFilters,
  type RadarHitInfo,
} from "@/lib/radar-filters";

const SWEEP_ID = "sweep";
/** Önceki taramayla örtüşme: makineler arası saat farkı ve geç görünen yazımlar kaçmasın (tekrarı RadarHit önler). */
const OVERLAP_MS = 10 * 60 * 1000;
/** Motor uzun süre durduysa en fazla bu kadar geriye bakılır: günler önceki ilan "yeni ilan" diye bildirilmez. */
const MAX_LOOKBACK_MS = 6 * 60 * 60 * 1000;
/** İlk çalışmada (durum kaydı yokken) geriye bakış. */
const FIRST_LOOKBACK_MS = 30 * 60 * 1000;
const MAX_CANDIDATES = 3000;
/** Bir taramada anında hesaplanacak en fazla adil değer (piyasa altı radarları için). */
const FAIR_BUDGET_PER_SWEEP = 15;

const CANDIDATE_SELECT = "_id title brand model year price mileage city createdAt";

export interface RadarDoc {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  email?: string;
  kind?: string;
  name?: string;
  filters?: RadarFilters | null;
  brand?: string | null;
  model?: string | null;
  yearMin?: number | null;
  yearMax?: number | null;
  maxPrice?: number | null;
  targetAvgPrice?: number | null;
  notifyPush?: boolean;
  notifyEmail?: boolean;
  includePriceDrops?: boolean;
  active?: boolean;
  createdAt?: Date;
  lastNotifiedAt?: Date | null;
  lastEmailAt?: Date | null;
  lastHitAt?: Date | null;
  hitCount?: number;
  pushDay?: string;
  pushCount?: number;
}

interface CandidateCar {
  _id: Types.ObjectId;
  title: string;
  brand: string;
  model: string;
  year: number;
  price: number;
  mileage: number;
  city: string;
  createdAt: Date;
  priceHistory?: Array<{ price: number; recordedAt?: Date }>;
}

interface Candidate {
  car: CandidateCar;
  kind: "new" | "price";
  oldPrice?: number;
  /** Olayın anı: yeni ilanda eklenme, fiyat düşüşünde son fiyat kaydı. */
  at: number;
}

interface MarketFields {
  fair?: number;
  fairN?: number;
  disc?: number;
  deal?: boolean;
  fp?: number;
  fairAt?: Date;
}

export interface RadarSweepResult {
  radars: number;
  candidates: number;
  matched: number;
  notified: number;
  pushed: number;
  emailed: number;
  ms: number;
}

/** Kayıt türü: yeni kayıtlarda kind alanı, eski kayıtlı aramalarda ortalama hedefi varsa "avg". */
export function radarKind(doc: Pick<RadarDoc, "kind" | "targetAvgPrice">): "radar" | "avg" {
  if (doc.kind === "avg") return "avg";
  if (doc.kind === "radar") return "radar";
  return doc.targetAvgPrice ? "avg" : "radar";
}

/** E-posta istiyor mu: eski kayıtlı aramalarda (kind ve kanal alanı yok) tek kanal e-postaydı, açık kalır. */
export function radarWantsEmail(doc: Pick<RadarDoc, "kind" | "notifyEmail">): boolean {
  return doc.notifyEmail === true || (doc.notifyEmail === undefined && !doc.kind);
}

function hostLabel(): string {
  return process.env.DAEMON_HOST_LABEL || `${os.hostname()} (${os.platform()})`;
}

async function loadCandidates(since: Date, withPriceDrops: boolean): Promise<Candidate[]> {
  const fresh = await Car.find({ ...PUBLIC_LISTING_FILTER, createdAt: { $gte: since } })
    .select(CANDIDATE_SELECT)
    .sort({ createdAt: 1 })
    .limit(MAX_CANDIDATES)
    .lean<CandidateCar[]>();
  const out: Candidate[] = fresh.map((car) => ({ car, kind: "new", at: new Date(car.createdAt).getTime() }));
  if (!withPriceDrops) return out;

  const sinceMs = since.getTime();
  const changed = await Car.find({
    ...PUBLIC_LISTING_FILTER,
    updatedAt: { $gte: since },
    createdAt: { $lt: since },
    "priceHistory.1": { $exists: true },
  })
    .select(CANDIDATE_SELECT)
    .slice("priceHistory", -2)
    .limit(MAX_CANDIDATES)
    .lean<CandidateCar[]>();
  for (const car of changed) {
    const drop = recentPriceDrop(car.priceHistory, sinceMs);
    if (drop) out.push({ car, kind: "price", oldPrice: drop.oldPrice, at: drop.at });
  }
  return out;
}

function marketMatches(market: MarketFields | undefined, condition: RadarFilters["market"]): boolean {
  if (!condition) return true;
  if (!market) return false;
  if (condition === "deal") return market.deal === true;
  return typeof market.disc === "number" && market.disc >= BELOW_MARKET_MIN_DISC && (market.fairN ?? 0) >= MIN_MARKET_COMPARABLES;
}

/** Adil değer bu fiyatla hesaplanmış mı (fiyat değişince eski hesap geçersiz). */
const fairIsFresh = (market: MarketFields | undefined, price: number) => !!market?.fairAt && market.fp === price;

async function matchRadar(radar: RadarDoc, candidates: Candidate[], ctx: { fairBudget: number }): Promise<Candidate[]> {
  const filters = radarFiltersOf(radar);
  // Radar kurulmadan önceki olaylar bildirilmez (yeni kurulan radar son 10 dakikanın ilanlarıyla ötmesin).
  const since = radar.createdAt ? new Date(radar.createdAt).getTime() - 60_000 : 0;
  const brandSet = filters.brand ? brandAliasSet(filters.brand) : undefined;
  const pre = candidates.filter(
    (c) =>
      c.at >= since &&
      (c.kind === "new" || radar.includePriceDrops !== false) &&
      prefilterCandidate(filters, c.car, brandSet)
  );
  if (pre.length === 0) return [];

  // Piyasa koşulu sorguda değil aşağıda uygulanır: yeni ilanın adil değeri henüz yoksa önce hesaplanmalı.
  const query = {
    $and: [buildCarQuery(toCarFilters({ ...filters, market: undefined })), { _id: { $in: pre.map((c) => c.car._id) } }],
  };
  const docs = await Car.find(query).select("_id price market").lean<Array<{ _id: Types.ObjectId; price: number; market?: MarketFields }>>();
  let matchedIds = new Set(docs.map((d) => String(d._id)));

  if (filters.market && docs.length > 0) {
    const stale = docs.filter((d) => !fairIsFresh(d.market, d.price));
    for (const doc of stale) {
      if (ctx.fairBudget <= 0) break;
      ctx.fairBudget -= 1;
      await computeListingFair(doc._id).catch(() => false);
    }
    const refreshed = stale.length
      ? await Car.find({ _id: { $in: docs.map((d) => d._id) } }).select("_id price market").lean<typeof docs>()
      : docs;
    matchedIds = new Set(refreshed.filter((d) => marketMatches(d.market, filters.market)).map((d) => String(d._id)));
  }
  return pre.filter((c) => matchedIds.has(String(c.car._id)));
}

/** Eşleşmeyi bir kez yazar; kaydı bu çağrı oluşturduysa true (bildirimi o gönderir). */
async function claimHit(radar: RadarDoc, candidate: Candidate): Promise<boolean> {
  try {
    const res = await RadarHit.updateOne(
      { sub: radar._id, car: candidate.car._id },
      {
        $setOnInsert: {
          user: radar.user,
          kind: candidate.kind,
          price: candidate.car.price,
          oldPrice: candidate.oldPrice,
          // E-posta istemeyen radarın eşleşmesi özet kuyruğunda birikmesin.
          emailed: !radarWantsEmail(radar),
        },
      },
      { upsert: true }
    );
    return res.upsertedCount === 1;
  } catch (error) {
    if ((error as { code?: number })?.code === 11000) return false;
    throw error;
  }
}

function hitInfo(candidate: Candidate): RadarHitInfo {
  const car = candidate.car;
  return {
    carId: String(car._id),
    title: car.title || `${car.brand} ${car.model} ${car.year}`,
    brand: car.brand,
    year: car.year,
    price: car.price,
    mileage: car.mileage,
    city: car.city,
    kind: candidate.kind,
    oldPrice: candidate.oldPrice,
  };
}

/** Bir radarın bu taramadaki eşleşmelerini bildirir; gönderilen push sayısını döner. */
async function notifyRadar(radar: RadarDoc, hits: RadarHitInfo[]): Promise<number> {
  const label = radar.name || radarLabel(radarFiltersOf(radar));
  const note = radarNotification({ id: String(radar._id), label }, hits);
  const nid = await createNotification({ userId: String(radar.user), type: "radar", ...note });
  const set: Record<string, unknown> = { lastHitAt: new Date(), lastNotifiedAt: new Date() };
  let pushed = 0;
  if (radar.notifyPush !== false) {
    const budget = pushBudget(radar);
    if (budget.allowed) {
      pushed = await sendPushToUsers([radar.user], { title: note.title, body: note.body, url: note.link, tag: nid ?? undefined }).catch(
        (error) => {
          console.warn(`[RADAR] push gönderilemedi (${radar._id}):`, error);
          return 0;
        }
      );
      set.pushDay = budget.day;
      set.pushCount = budget.count + 1;
      radar.pushDay = budget.day;
      radar.pushCount = budget.count + 1;
    }
  }
  await Subscription.updateOne({ _id: radar._id }, { $set: set, $inc: { hitCount: hits.length } });
  return pushed;
}

async function matchAndNotify(radars: RadarDoc[], candidates: Candidate[]) {
  const ctx = { fairBudget: FAIR_BUDGET_PER_SWEEP };
  const res = { matched: 0, notified: 0, pushed: 0 };
  for (const radar of radars) {
    try {
      const matched = await matchRadar(radar, candidates, ctx);
      if (matched.length === 0) continue;
      const claimed: Candidate[] = [];
      for (const candidate of matched) if (await claimHit(radar, candidate)) claimed.push(candidate);
      if (claimed.length === 0) continue;
      const hits = collapseDuplicateHits(claimed.map(hitInfo));
      res.matched += hits.length;
      res.pushed += await notifyRadar(radar, hits);
      res.notified += 1;
    } catch (error) {
      console.warn(`[RADAR] ${radar._id} işlenemedi:`, (error as Error)?.message || error);
    }
  }
  return res;
}

function emailRow(car: { _id: unknown; title?: string; year?: number; city?: string; price?: number; mileage?: number }, appUrl: string, kind?: string) {
  const url = safeUrl(`${appUrl}/cars/${String(car._id)}`);
  const details = [car.year, car.mileage !== undefined ? `${car.mileage.toLocaleString("tr-TR")} km` : null, car.city]
    .filter(Boolean)
    .map((v) => escapeHtml(v))
    .join(" • ");
  const badge = kind === "price" ? ' <span style="color:#b45309">(fiyatı düştü)</span>' : "";
  return `<li style="margin-bottom:8px"><a href="${url}" style="font-weight:bold">${escapeHtml(car.title || "İlan")}</a>${badge}<br/>${details} • <strong style="color:#059669">${(car.price ?? 0).toLocaleString("tr-TR")} TL</strong></li>`;
}

/** E-posta seçili radarların bekleyen eşleşmelerini özet olarak gönderir (radar başına en fazla 30 dakikada bir). */
async function sendEmailDigests(radars: RadarDoc[], now: Date): Promise<number> {
  if (!isMailerConfigured()) return 0;
  const due = radars.filter(
    (r) => radarWantsEmail(r) && (!r.lastEmailAt || now.getTime() - new Date(r.lastEmailAt).getTime() >= EMAIL_DIGEST_MIN_MS)
  );
  if (due.length === 0) return 0;
  const pending = await RadarHit.find({ sub: { $in: due.map((r) => r._id) }, emailed: false })
    .sort({ createdAt: -1 })
    .limit(1000)
    .select("_id sub car kind")
    .lean<Array<{ _id: Types.ObjectId; sub: Types.ObjectId; car: Types.ObjectId; kind?: string }>>();
  if (pending.length === 0) return 0;

  const appUrl = appBaseUrl();
  let sent = 0;
  for (const radar of due) {
    const hits = pending.filter((h) => String(h.sub) === String(radar._id));
    if (hits.length === 0) continue;
    try {
      const shown = hits.slice(0, 15);
      const [cars, account] = await Promise.all([
        Car.find({ _id: { $in: shown.map((h) => h.car) } }).select("_id title year city price mileage").lean<
          Array<{ _id: Types.ObjectId; title?: string; year?: number; city?: string; price?: number; mileage?: number }>
        >(),
        User.findById(radar.user).select("email").lean<{ email?: string }>(),
      ]);
      const to = account?.email || radar.email;
      if (!to) continue;
      const label = radar.name || radarLabel(radarFiltersOf(radar));
      const rows = shown
        .map((h) => {
          const car = cars.find((c) => String(c._id) === String(h.car));
          return car ? emailRow(car, appUrl, h.kind) : "";
        })
        .join("");
      const more = hits.length > shown.length ? `<p>ve ${hits.length - shown.length} ilan daha — <a href="${safeUrl(`${appUrl}/radar?r=${radar._id}`)}">tümünü gör</a></p>` : "";
      const html = `<p><strong>${escapeHtml(label)}</strong> radarına <strong>${hits.length} yeni eşleşme</strong> düştü:</p><ul style="padding-left:18px">${rows}</ul>${more}<p style="color:#888;font-size:12px">Bu e-postayı OtoPiyasa'da radar kurduğun için aldın. Radarlarını <a href="${safeUrl(`${appUrl}/radar`)}">buradan</a> yönetebilir ya da e-postayı kapatabilirsin.</p>`;
      const text = `${label} radarına ${hits.length} yeni eşleşme düştü.\n${cars.map((c) => `- ${c.title} ${(c.price ?? 0).toLocaleString("tr-TR")} TL — ${appUrl}/cars/${c._id}`).join("\n")}\n${appUrl}/radar?r=${radar._id}`;
      await sendEmail({ to, subject: `OtoPiyasa Radar - ${hits.length} yeni eşleşme`, html, text });
      await Promise.all([
        RadarHit.updateMany({ _id: { $in: hits.map((h) => h._id) } }, { $set: { emailed: true } }),
        Subscription.updateOne({ _id: radar._id }, { $set: { lastEmailAt: now } }),
      ]);
      sent += 1;
    } catch (error) {
      console.warn(`[RADAR] e-posta gönderilemedi (${radar._id}):`, (error as Error)?.message || error);
    }
  }
  return sent;
}

async function activeRadars(): Promise<RadarDoc[]> {
  const docs = await Subscription.find({ active: { $ne: false } }).lean<RadarDoc[]>();
  return docs.filter((doc) => radarKind(doc) === "radar");
}

/** Radar taraması: dakikada bir (motor) ve tarama turlarının sonunda çağrılır. Aynı anda iki yerde çalışması güvenlidir. */
export async function runRadarSweep(opts: { host?: string } = {}): Promise<RadarSweepResult> {
  const started = Date.now();
  const startedAt = new Date(started);
  await connectDB();
  const radars = await activeRadars();
  const state = await RadarState.findById(SWEEP_ID).select("lastSweepAt").lean<{ lastSweepAt?: Date }>();
  const last = state?.lastSweepAt ? new Date(state.lastSweepAt).getTime() : started - FIRST_LOOKBACK_MS;
  const since = new Date(Math.max(last - OVERLAP_MS, started - MAX_LOOKBACK_MS));

  const result: RadarSweepResult = { radars: radars.length, candidates: 0, matched: 0, notified: 0, pushed: 0, emailed: 0, ms: 0 };
  if (radars.length > 0) {
    const candidates = await loadCandidates(since, radars.some((r) => r.includePriceDrops !== false));
    result.candidates = candidates.length;
    if (candidates.length > 0) Object.assign(result, await matchAndNotify(radars, candidates));
    result.emailed = await sendEmailDigests(radars, startedAt);
  }
  result.ms = Date.now() - started;
  await RadarState.updateOne(
    { _id: SWEEP_ID },
    { $max: { lastSweepAt: startedAt }, $set: { lastRunBy: opts.host || hostLabel(), lastStats: { ...result, at: startedAt } } },
    { upsert: true }
  );
  return result;
}

/**
 * Belirli ilanlar için radar: yönetici bir üye ilanını onaylayınca ilan o an herkese açılır (eklenme tarihi saatler
 * öncesi olabilir, dakikalık tarama kaçırırdı).
 */
export async function runRadarForCars(carIds: unknown[]): Promise<RadarSweepResult> {
  const started = Date.now();
  await connectDB();
  const radars = await activeRadars();
  const result: RadarSweepResult = { radars: radars.length, candidates: 0, matched: 0, notified: 0, pushed: 0, emailed: 0, ms: 0 };
  if (radars.length > 0 && carIds.length > 0) {
    const cars = await Car.find({ _id: { $in: carIds }, ...PUBLIC_LISTING_FILTER }).select(CANDIDATE_SELECT).lean<CandidateCar[]>();
    const candidates: Candidate[] = cars.map((car) => ({ car, kind: "new", at: started }));
    result.candidates = candidates.length;
    if (candidates.length > 0) Object.assign(result, await matchAndNotify(radars, candidates));
  }
  result.ms = Date.now() - started;
  return result;
}

async function segmentAverage(brand: string, model?: string | null) {
  // Ortalama yalnızca güncel (aktif, onaylı) ilanlardan: arşivdeki eski fiyatlar ortalamayı bozmasın.
  const match: Record<string, unknown> = { ...PUBLIC_LISTING_FILTER, brand: { $in: brandStorageAliases(brand) } };
  if (model) match.model = modelFamilyRegex(model, brand);
  const [row] = await Car.aggregate([{ $match: match }, { $group: { _id: null, avgPrice: { $avg: "$price" }, count: { $sum: 1 } } }]);
  return { avgPrice: (row?.avgPrice as number | undefined) ?? null, count: (row?.count as number | undefined) ?? 0 };
}

/** Piyasa ortalaması alarmları (saatte bir yeter: ortalama dakikalar içinde değişmez). */
export async function checkAverageAlerts(): Promise<{ checked: number; notified: number }> {
  await connectDB();
  const docs = (await Subscription.find({ active: { $ne: false } }).lean<RadarDoc[]>()).filter((d) => radarKind(d) === "avg");
  let notified = 0;
  for (const sub of docs) {
    const filters = radarFiltersOf(sub);
    if (!filters.brand || !sub.targetAvgPrice) continue;
    try {
      const { avgPrice, count } = await segmentAverage(filters.brand, filters.model);
      if (
        !shouldNotifySegmentAlert({
          currentAvgPrice: avgPrice,
          targetAvgPrice: sub.targetAvgPrice,
          sampleCount: count,
          lastNotifiedAt: sub.lastNotifiedAt ?? null,
        })
      ) {
        continue;
      }
      const segment = [filters.brand, filters.model].filter(Boolean).join(" ");
      const avg = Math.round(avgPrice as number);
      const link = radarSearchHref({ brand: filters.brand, model: filters.model });
      const title = "Ortalama fiyat alarmı";
      const body = `${segment} ortalaması ${compactTl(avg)} oldu (hedefin ${compactTl(sub.targetAvgPrice)}, ${count} ilan).`;
      const nid = await createNotification({ userId: String(sub.user), type: "radar", title, body, link });
      if (sub.notifyPush !== false) {
        await sendPushToUsers([sub.user], { title, body, url: link, tag: nid ?? undefined }).catch(() => 0);
      }
      if (radarWantsEmail(sub) && isMailerConfigured()) {
        const account = await User.findById(sub.user).select("email").lean<{ email?: string }>();
        const to = account?.email || sub.email;
        if (to) {
          const url = safeUrl(`${appBaseUrl()}${link}`);
          await sendEmail({
            to,
            subject: `OtoPiyasa - ${segment} ortalama fiyat alarmı`,
            html: `<p><strong>${escapeHtml(segment)}</strong> segmentinin ortalama fiyatı <strong style="color:#059669">${avg.toLocaleString("tr-TR")} TL</strong>'ye düştü (hedefin: ${sub.targetAvgPrice.toLocaleString("tr-TR")} TL, ${count} ilan üzerinden).</p><p><a href="${url}">İlanları gör →</a></p>`,
            text: `${body} ${appBaseUrl()}${link}`,
          }).catch((error) => console.warn("[RADAR] ortalama alarmı e-postası gönderilemedi:", error));
        }
      }
      await Subscription.updateOne({ _id: sub._id }, { $set: { lastNotifiedAt: new Date() } });
      notified += 1;
    } catch (error) {
      console.warn(`[RADAR] ortalama alarmı işlenemedi (${sub._id}):`, (error as Error)?.message || error);
    }
  }
  return { checked: docs.length, notified };
}

export interface RadarDTO {
  _id: string;
  kind: "radar" | "avg";
  name: string;
  label: string;
  filters: RadarFilters;
  searchHref: string;
  targetAvgPrice: number | null;
  notifyPush: boolean;
  notifyEmail: boolean;
  includePriceDrops: boolean;
  active: boolean;
  hitCount: number;
  lastHitAt: string | null;
  createdAt: string | null;
  // Eski mobil sürümlerin okuduğu alanlar (SavedSearch.fromJson).
  brand: string;
  model: string;
  maxPrice: number | null;
}

export function serializeRadar(doc: RadarDoc): RadarDTO {
  const filters = radarFiltersOf(doc);
  const kind = radarKind(doc);
  return {
    _id: String(doc._id),
    kind,
    name: doc.name || "",
    label: doc.name || radarLabel(filters),
    filters,
    searchHref: radarSearchHref(filters),
    targetAvgPrice: doc.targetAvgPrice ?? null,
    notifyPush: doc.notifyPush !== false,
    notifyEmail: radarWantsEmail(doc),
    includePriceDrops: doc.includePriceDrops !== false,
    active: doc.active !== false,
    hitCount: doc.hitCount ?? 0,
    lastHitAt: doc.lastHitAt ? new Date(doc.lastHitAt).toISOString() : null,
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : null,
    brand: filters.brand || "",
    model: filters.model || "",
    maxPrice: filters.priceMax ?? null,
  };
}

/**
 * İstek içinden radar: ilanı herkese açan işlem (yönetici onayı, düzeltilip onaylanan üye ilanı) yanıtı en fazla birkaç
 * saniye bekletir; uzarsa dakikalık tarama değil (eklenme tarihi eski) ama bir sonraki çağrı tamamlar.
 */
export async function notifyRadarsForListing(carId: unknown, timeoutMs = 6000): Promise<void> {
  await Promise.race([
    runRadarForCars([carId]).catch((error) => console.warn("[RADAR] ilan için radar çalışmadı:", (error as Error)?.message || error)),
    new Promise((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}

/** Radarın son tarama durumu (yönetim paneli / sağlık denetimi). */
export async function radarSweepState(): Promise<{ lastSweepAt: Date | null; lastRunBy: string; lastStats: unknown } | null> {
  await connectDB();
  const state = await RadarState.findById(SWEEP_ID).lean<{ lastSweepAt?: Date; lastRunBy?: string; lastStats?: unknown }>();
  if (!state) return null;
  return { lastSweepAt: state.lastSweepAt ?? null, lastRunBy: state.lastRunBy ?? "", lastStats: state.lastStats ?? null };
}
