import type { Types } from "mongoose";
import { Car } from "@/models/Car";
import { HOME_WATCHER_ID, HomeWatcherState, WATCHER_VERIFY_CAPABILITY } from "@/models/HomeWatcher";
import { VerifyRequest, type VerifyRequestResult } from "@/models/VerifyRequest";
import { promoteRepeatedGone } from "@/lib/scraper/arabam-gone";
import { archiveListings, markSeenAlive, markVerifyAttempt } from "@/lib/scraper/listing-lifecycle";
import { sanitizeRefresh, verifySingleListing, type VerifyListingResult } from "@/lib/scraper/verify-listing";

/**
 * "Kaynakta kontrol et": tek ilanın kaynakta hâlâ yayında olup olmadığını hemen kontrol eder ve sonucu ilana işler.
 *
 * Arabam ilanı yurtdışındaki web sunucusundan açılamıyor (Cloudflare + yurtdışı engeli). Eskiden sunucu yine de tarayıcı
 * açmayı deniyor, 25 sn'lik iki denemeden sonra "kontrol edilemedi" diyordu; yönetici 1-2 dk boşuna bekliyordu. Artık Arabam
 * isteği kuyruğa yazılır, evdeki bekçi birkaç saniyede bir kuyruğa bakıp sayfayı açar. Bekçi kapalıysa bu hemen söylenir.
 * Diğer kaynaklar düz HTTP isteğiyle doğrulanabildiği için sunucuda (10 sn sınırla) yapılır.
 */

/** Bekçinin son sinyali bundan eskiyse kapalı sayılır (kalp atışı dakikada bir yazılır). */
export const WATCHER_ALIVE_MS = 3 * 60_000;
/** Arayüz bekçinin cevabını en fazla bu kadar bekler. */
export const REQUEST_WAIT_MS = 90_000;
/** Bekçi isteği aldıktan sonra kapanırsa istek bu süre sonra yeniden alınabilir. */
const CLAIM_STALE_MS = 2 * 60_000;

export interface VerifyTarget {
  _id: Types.ObjectId;
  title?: string;
  sourceSite?: string;
  listingUrl?: string;
  externalId?: string;
  price?: number;
  lastVerifyStatus?: string;
}

export const VERIFY_TARGET_FIELDS = "_id title sourceSite listingUrl externalId price lastVerifyStatus";

/**
 * Bekçi açık mı, kuyruğu işleyen sürümle mi çalışıyor? Eski sürüm kuyruğa bakmaz: o durumda yönetici 90 sn boşuna
 * beklemesin diye hemen söylenir, ilan da toplu kontrolün bir sonraki partisinde ilk sıraya alınır.
 */
export async function homeWatcherStatus(
  now = Date.now()
): Promise<{ alive: boolean; handlesRequests: boolean; lastHeartbeat: Date | null }> {
  const state = await HomeWatcherState.findOne({ watcherId: HOME_WATCHER_ID })
    .select("status lastHeartbeat capabilities")
    .lean<{ status?: string; lastHeartbeat?: Date; capabilities?: string[] } | null>();
  const last = state?.lastHeartbeat ? new Date(state.lastHeartbeat) : null;
  const alive = Boolean(last && state?.status !== "stopped" && now - last.getTime() < WATCHER_ALIVE_MS);
  return { alive, handlesRequests: alive && Boolean(state?.capabilities?.includes(WATCHER_VERIFY_CAPABILITY)), lastHeartbeat: last };
}

/** "12 dk önce", "3 saat önce", "2 gün önce". */
export function agoText(date: Date, now = Date.now()): string {
  const minutes = Math.max(1, Math.round((now - date.getTime()) / 60_000));
  if (minutes < 60) return `${minutes} dk önce`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} saat önce`;
  return `${Math.round(hours / 24)} gün önce`;
}

/**
 * Doğrulama sonucunu ilana işler. Kurallar bekçinin toplu kontrolüyle aynıdır:
 *  - canlı: "görüldü" tarihi yazılır, sayfadan okunan fiyat/km/açıklama değiştiyse ilan güncellenir;
 *  - güçlü kanıtla kaldırılmış (404/410, kategoriye yönlendirme): arşive alınır;
 *  - zayıf kanıt (yönlendirme döngüsü): bekletilir, bir sonraki kontrolde de aynıysa arşivlenir;
 *  - engel/hata: ilana dokunulmaz (bekçinin kuyruk sırası da değişmez).
 */
export async function verifyAndApply(car: VerifyTarget, options: { priority?: boolean } = {}): Promise<VerifyRequestResult> {
  const timeoutMs = car.sourceSite === "arabam" ? 40_000 : 15_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let result: VerifyListingResult;
  try {
    result = await Promise.race([
      verifySingleListing(car, { priority: options.priority }),
      new Promise<VerifyListingResult>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Kaynak ${Math.round(timeoutMs / 1000)} sn içinde yanıt vermedi (ilan korunur).`)), timeoutMs);
      }),
    ]);
  } catch (err) {
    result = { status: "error", reason: (err as Error)?.message || "Zaman aşımı (ilan korunur)." };
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (car.sourceSite === "arabam") result = promoteRepeatedGone(result, car.lastVerifyStatus);

  const outcome: VerifyRequestResult = { status: result.status, reason: result.reason, archived: false, updated: false };
  if (result.status === "active") {
    await markSeenAlive([car._id]);
    if (result.listing) {
      try {
        const { saveListing } = await import("@/lib/scraper/run-scrape");
        const saved = await saveListing(sanitizeRefresh(result.listing, car.price), { markVerified: true });
        outcome.updated = saved === "updated" || saved === "reactivated";
      } catch {
        // okunan veri kaydedilemezse "canlı" bilgisi yine de yukarıda işlendi
      }
    }
  } else if (result.status === "gone" || result.status === "redirected") {
    if (result.strong === false) {
      await markVerifyAttempt([car._id], new Date(), "gone-held");
      outcome.held = true;
    } else {
      outcome.archived = (await archiveListings([car._id], `${car.sourceSite}: ${result.reason}`)) > 0;
    }
  }
  return outcome;
}

/**
 * Sonuç ilan sayfasında görünen bir şeyi değiştirdi mi. "Yayında" sonucu da değiştirir: son kontrol tarihi yazılır (markSeenAlive).
 * Eskiden yalnız arşiv/güncelleme sayılıyordu; ilan sayfası önbellekte durduğu için "Kaynakta son kontrol" eski tarihte kalıyordu.
 */
export function changesListingPage(result: { status?: unknown; archived?: unknown; updated?: unknown }): boolean {
  return result.status === "active" || Boolean(result.archived) || Boolean(result.updated);
}

/** Bekçi: sıradaki isteği atomik olarak alır (iki kopya aynı isteği almaz). */
export async function claimVerifyRequest(now = new Date()) {
  return VerifyRequest.findOneAndUpdate(
    {
      $or: [{ status: "pending" }, { status: "running", claimedAt: { $lt: new Date(now.getTime() - CLAIM_STALE_MS) } }],
    },
    { $set: { status: "running", claimedAt: now } },
    { sort: { requestedAt: 1 }, new: true }
  ).lean<{ _id: Types.ObjectId; car: Types.ObjectId; requestedAt: Date } | null>();
}

/** Bekçi: alınan isteği işler, sonucu kuyruğa yazar. */
export async function runVerifyRequest(request: { _id: Types.ObjectId; car: Types.ObjectId }): Promise<{ title: string; result: VerifyRequestResult }> {
  const car = await Car.findById(request.car).select(VERIFY_TARGET_FIELDS).lean<VerifyTarget | null>();
  const result: VerifyRequestResult = car
    ? await verifyAndApply(car, { priority: true })
    : { status: "error", reason: "İlan veritabanında bulunamadı.", archived: false, updated: false };
  await VerifyRequest.updateOne({ _id: request._id }, { $set: { status: "done", finishedAt: new Date(), result } });
  return { title: car?.title || String(request.car), result };
}

/** Bekçi günlüğü için kısa sonuç. */
export function verifyOutcomeLabel(result: VerifyRequestResult): string {
  if (result.archived) return "kaynakta kalkmış, arşive alındı";
  if (result.held) return "yönlendirme döngüsü, bekletildi";
  if (result.status === "active") return result.updated ? "canlı, bilgisi güncellendi" : "canlı";
  if (result.status === "blocked") return `engel (${result.reason.slice(0, 60)})`;
  return `belirsiz (${result.reason.slice(0, 60)})`;
}
