// Sunucu içi bellek önbelleği.
// globalThis ile Next.js Fast Refresh ve geliştirme derlemeleri sırasında
// önbellek silinmez; sunucu 0ms yanıt vermeye devam eder.

interface Entry {
  value: unknown;
  expires: number;
  bytes: number;
  /** Süresi geçtikten sonra bayat olarak tutulacağı pencere (temizlik de buna bakar). */
  staleMs: number;
  /** Son hesabın sürdüğü süre (ms): yer açarken uzun pencereli kayıtlardan önce yeniden hesaplaması ucuz olan atılır. */
  costMs: number;
  refreshing?: boolean;
}

declare global {
  var __otopiyasa_cache: Map<string, Entry> | undefined;
}

const store: Map<string, Entry> = (globalThis as any).__otopiyasa_cache ?? new Map<string, Entry>();
(globalThis as any).__otopiyasa_cache = store;

const STALE_WINDOW_MS = 5 * 60 * 1000;
// Kayıt sayısı sınırı 120 idi: yeniden başlatmadan hemen sonra Keşfet ısıtıcısının dilimleri, bot taramaları ve filtreler bunu
// dakikalar içinde dolduruyor, ısıtılan analiz kaydı okunmadan atılıyordu (8 Ara 2026). Bellek sınırı MAX_BYTES'ta.
const MAX_ENTRIES = 400;
const MAX_BYTES = 24 * 1024 * 1024;
const MAX_ENTRY_BYTES = 4 * 1024 * 1024;

function estimateBytes(value: unknown, depth = 0): number {
  if (value == null) return 8;
  if (typeof value === "string") return value.length * 2 + 16;
  if (typeof value === "number" || typeof value === "boolean") return 16;
  if (depth >= 3) return 64;
  if (Array.isArray(value)) {
    const sampleCount = Math.min(value.length, 5);
    if (sampleCount === 0) return 32;
    let sampleSum = 0;
    for (let i = 0; i < sampleCount; i++) sampleSum += estimateBytes(value[i], depth + 1);
    return Math.round((sampleSum / sampleCount) * value.length) + 32;
  }
  if (typeof value === "object") {
    let sum = 32;
    const keys = Object.keys(value as Record<string, unknown>);
    const limit = Math.min(keys.length, 20);
    for (let i = 0; i < limit; i++) {
      sum += keys[i].length * 2 + estimateBytes((value as Record<string, unknown>)[keys[i]], depth + 1);
    }
    return keys.length > limit ? Math.round((sum / limit) * keys.length) : sum;
  }
  return 32;
}

/** Yer açmak için atılan kayıtlar (neden ve önek bazında): yönetici önbellek durumu ucunda görünür. */
const evictions = { expired: 0, short: 0, long: 0 };
const evictedLong = new Map<string, number>();
type RemovalReason = "expired" | "short" | "long";
/** Son silinen kayıtlar (en çok 200): süresi mi doldu, yer açmak için mi atıldı. */
const recentRemovals: Array<{ key: string; reason: RemovalReason; at: number; staleMs: number; costMs: number; bytes: number }> = [];

function noteRemoval(key: string, entry: Entry, reason: RemovalReason) {
  evictions[reason]++;
  recentRemovals.push({ key: key.slice(0, 120), reason, at: Date.now(), staleMs: entry.staleMs, costMs: entry.costMs ?? 0, bytes: entry.bytes ?? 0 });
  if (recentRemovals.length > 200) recentRemovals.shift();
}

function keyPrefix(key: string) {
  return key.split(":").slice(0, 2).join(":").slice(0, 40);
}

function evictIfNeeded(now: number, incomingBytes = 0) {
  let totalBytes = incomingBytes;
  for (const [key, entry] of store) {
    // Her kaydın kendi bayat penceresi: eskiden burada sabit 5 dk vardı, 24 saat bayat tutulması istenen analiz yanıtı
    // başka bir kayıt eklenince 5 dk sonra siliniyordu.
    if (now - entry.expires >= (entry.staleMs ?? STALE_WINDOW_MS)) {
      store.delete(key);
      noteRemoval(key, entry, "expired");
    } else {
      totalBytes += entry.bytes ?? 0;
    }
  }
  const fits = () => store.size < MAX_ENTRIES && totalBytes <= MAX_BYTES;
  if (fits()) return;
  // Yer açarken önce kısa bayat pencereli (yeniden hesaplaması ucuz) kayıtlar en uzun süredir okunmayandan başlayarak atılır;
  // uzun pencereli kayıtlara (analiz özeti, değer kaybı, şehir yerleşimi: hesaplaması saniyeler süren) ancak başka yol kalmazsa.
  for (const [key, entry] of store) {
    if (fits()) return;
    if ((entry.staleMs ?? STALE_WINDOW_MS) > STALE_WINDOW_MS) continue;
    totalBytes -= entry.bytes ?? 0;
    store.delete(key);
    noteRemoval(key, entry, "short");
  }
  // Uzun pencereli kayıtlarda sıra hesap süresine göre: önce yeniden hesaplaması en ucuz olan, eşitlikte en uzun süredir okunmayan.
  // Yalnız okunma sırasına bakılırken ısıtılıp okunmayan İstanbul yerleşimi (~6 sn) birkaç tahmin isteğinin satırlarına
  // (her biri ~0,3 sn, MB'larca) yer açmak için atılıyor, 22 dk sonra "yakınımdaki ilanlar" 4 sn sürüyordu (9 Ara 2026).
  const longLived = [...store.entries()]
    .map(([key, entry], order) => ({ key, entry, order }))
    .sort((a, b) => (a.entry.costMs ?? 0) - (b.entry.costMs ?? 0) || a.order - b.order);
  for (const { key, entry } of longLived) {
    if (fits()) return;
    totalBytes -= entry.bytes ?? 0;
    store.delete(key);
    noteRemoval(key, entry, "long");
    const prefix = keyPrefix(key);
    evictedLong.set(prefix, (evictedLong.get(prefix) ?? 0) + 1);
  }
}

/**
 * Önbelleğin anlık durumu (yönetici ucu için): doluluk, önek bazında kayıt/bayt/hesap süresi, atma sayaçları ve son silinenler.
 * prefix verilirse o önekle başlayan kayıtların tek tek ayrıntısı da döner.
 */
export function cacheStats(prefix?: string) {
  const now = Date.now();
  const detail = prefix
    ? [...store.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .slice(0, 60)
        .map(([key, e]) => ({
          key: key.slice(0, 160),
          expiresInSec: Math.round((e.expires - now) / 1000),
          staleMin: Math.round(e.staleMs / 60000),
          costMs: e.costMs ?? 0,
          kb: Math.round((e.bytes ?? 0) / 1024),
        }))
    : undefined;
  const groups = new Map<string, { entries: number; bytes: number; longLived: number; stale: number; maxCostMs: number }>();
  let bytes = 0;
  for (const [key, entry] of store) {
    bytes += entry.bytes ?? 0;
    const prefix = keyPrefix(key);
    const g = groups.get(prefix) ?? { entries: 0, bytes: 0, longLived: 0, stale: 0, maxCostMs: 0 };
    g.entries++;
    g.bytes += entry.bytes ?? 0;
    if ((entry.staleMs ?? STALE_WINDOW_MS) > STALE_WINDOW_MS) g.longLived++;
    if (entry.expires <= now) g.stale++;
    g.maxCostMs = Math.max(g.maxCostMs, entry.costMs ?? 0);
    groups.set(prefix, g);
  }
  return {
    entries: store.size,
    maxEntries: MAX_ENTRIES,
    bytes,
    maxBytes: MAX_BYTES,
    evictions: { ...evictions },
    /** Sırada bekleyen arka plan yenilemesi (bkz. scheduleRefresh). */
    refreshQueued: refreshQueue.length,
    evictedLongByPrefix: Object.fromEntries([...evictedLong.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30)),
    recentRemovals: recentRemovals
      .filter((r) => !prefix || r.key.startsWith(prefix))
      .slice(-60)
      .map((r) => ({ ...r, agoSec: Math.round((now - r.at) / 1000), at: undefined })),
    detail,
    groups: [...groups.entries()]
      .map(([prefix, g]) => ({ prefix, ...g }))
      .sort((a, b) => b.bytes - a.bytes),
  };
}

/** Hesabı bu kadar ya da daha uzun süren kayıt pahalı sayılır (sunucuda ölçülür). */
const EXPENSIVE_MS = 500;
/** Pahalı kaydın, süresi dolduktan sonra bayat olarak anında dönülebileceği pencere. */
const EXPENSIVE_STALE_MS = 24 * 60 * 60 * 1000;

/**
 * Bayat pencere verilmemişse: hesabı pahalı (≥ 500 ms) ve süresi en az 5 dk olan kayıt 24 saat bayat sunulur, yenileme arka
 * planda yapılır; ucuz ya da kısa süreli kayıtta varsayılan 5 dk kalır. Eskiden harita kümeleri, şehir yerleşimi, harita
 * seçenekleri, piyasa panosu, marka listeleri gibi saniyeler süren hesaplar 15 + 5 dk sonra tamamen siliniyordu: 20 dk kimse
 * bakmayınca sıradaki kullanıcı bekliyordu (8-9 Ara 2026: "yakınımdaki ilanlar" sunucu 15 saattir açıkken 7,6 sn, harita 4,4 sn).
 * Kısa süreli (< 5 dk) kayıtlar tazelik istediği için (sayım, sağlık durumu) uzatılmaz.
 */
export function staleWindowFor(ttlMs: number, computeMs: number, staleMs?: number): number {
  if (staleMs !== undefined) return staleMs;
  return ttlMs >= CACHE_TTL.medium && computeMs >= EXPENSIVE_MS ? EXPENSIVE_STALE_MS : STALE_WINDOW_MS;
}

/** Aynı anahtar için süren ilk hesaplar: aynı anda gelen istekler aynı pahalı hesabı yeniden başlatmaz, sonucu bekler. */
const inflight = new Map<string, Promise<unknown>>();

/**
 * Arka plan yenilemeleri tek sırada, birer birer çalışır. Render'ın 0,1 çekirdeğinde bir harita ya da "yakınımdaki ilanlar"
 * açılışı birkaç bayat kaydın (ilçe kümeleri, şehir yerleşimleri, seçenekler) yenilemesini aynı anda başlatıyordu; hepsi aynı
 * anda işlemci ve bellek isteyip o sırada gelen kullanıcı isteklerini bekletiyordu (9 Ara 2026: 23 dk boşta kalınca İzmir
 * 3,6 sn, değer kaybı 2,1 sn). Sıra boşsa yenileme hemen başlar. Bir yenileme REFRESH_SLOT_MS'den uzun sürerse sıradaki de
 * başlar: takılan bir sorgu sırayı kilitlemesin.
 */
const REFRESH_SLOT_MS = 30_000;
const refreshQueue: Array<() => Promise<void>> = [];
let refreshDraining = false;

function scheduleRefresh(job: () => Promise<void>) {
  refreshQueue.push(job);
  if (!refreshDraining) void drainRefreshQueue();
}

async function drainRefreshQueue() {
  refreshDraining = true;
  try {
    for (let job = refreshQueue.shift(); job; job = refreshQueue.shift()) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const slot = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, REFRESH_SLOT_MS);
        (timer as { unref?: () => void }).unref?.();
      });
      try {
        await Promise.race([job(), slot]);
      } catch {
        // İş kendi hatasını yakalar; beklenmedik bir hata da sırayı durdurmasın.
      } finally {
        clearTimeout(timer);
      }
    }
  } finally {
    refreshDraining = false;
  }
}

/** Sıradaki ve süren arka plan yenilemeleri bitince çözülür (testler için). */
export async function refreshesSettled(): Promise<void> {
  while (refreshDraining) await new Promise((resolve) => setTimeout(resolve, 1));
}

/** Ağır hesabı süreç ölçerine bildirir (bkz. runtime-stats.ts); ölçer yoksa (geliştirme, kenar) hiçbir şey yapmaz. */
function noteWork(key: string, costMs: number) {
  (globalThis as { __otopiyasa_runtime_probe?: { note?: (label: string, ms: number) => void } }).__otopiyasa_runtime_probe?.note?.(key, costMs);
}

function save(key: string, value: unknown, ttlMs: number, staleMs: number, costMs: number) {
  const bytes = estimateBytes(value);
  store.delete(key);
  if (bytes <= MAX_ENTRY_BYTES) {
    evictIfNeeded(Date.now(), bytes);
    store.set(key, { value, expires: Date.now() + ttlMs, bytes, staleMs, costMs });
  }
}

/**
 * staleMs: süresi geçen değerin bayat olarak anında dönülebileceği pencere; yenileme arka planda. Verilmezse hesabın süresine
 * göre seçilir (bkz. staleWindowFor).
 */
export async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>, staleMs?: number): Promise<T> {
  const now = Date.now();
  const hit = store.get(key);

  // 1. Taze önbellek varsa anında (0ms) dön. Sona taşınır: yer açılırken en uzun süredir kullanılmayan atılsın (LRU),
  // sık okunan kayıt yalnızca eklenme sırası eski diye silinmesin.
  if (hit && hit.expires > now) {
    store.delete(key);
    store.set(key, hit);
    return hit.value as T;
  }

  // 2. Süresi geçmiş ama bayat pencere içindeyse bayatı anında dön, arka planda yenile (stale-while-revalidate). Pencere
  // kaydın kendisinde; yenilemenin süresiyle yeniden seçilir (açılıştaki soğuk bağlantı yüzünden yavaş çıkan ucuz kayıt
  // ilk yenilemede kısa pencereye döner).
  if (hit && now - hit.expires < (hit.staleMs ?? STALE_WINDOW_MS)) {
    if (!hit.refreshing) {
      hit.refreshing = true;
      scheduleRefresh(async () => {
        // Sırada beklerken kayıt yenisiyle değiştiyse ya da yer açmak için atıldıysa yeniden hesaplamaya gerek yok.
        if (store.get(key) !== hit) return;
        const started = Date.now();
        try {
          const fresh = await fn();
          const costMs = Date.now() - started;
          noteWork(key, costMs);
          save(key, fresh, ttlMs, staleWindowFor(ttlMs, costMs, staleMs), costMs);
        } catch {
          hit.refreshing = false;
        }
      });
    }
    return hit.value as T;
  }

  // 3. İlk kez isteniyorsa (ya da bayat pencere de geçtiyse) hesapla ve kaydet; aynı anda gelen istekler aynı hesabı bekler.
  const running = inflight.get(key);
  if (running) return running as Promise<T>;
  const started = Date.now();
  const task = fn().then((value) => {
    const costMs = Date.now() - started;
    noteWork(key, costMs);
    save(key, value, ttlMs, staleWindowFor(ttlMs, costMs, staleMs), costMs);
    return value;
  });
  inflight.set(key, task);
  try {
    return await task;
  } finally {
    inflight.delete(key);
  }
}

export function invalidateCache(prefix?: string) {
  if (!prefix) {
    store.clear();
    inflight.clear();
    refreshQueue.length = 0;
    return;
  }
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) store.delete(key);
  }
}

export const CACHE_TTL = {
  short: 60 * 1000, // 1 dk
  medium: 5 * 60 * 1000, // 5 dk
  long: 15 * 60 * 1000, // 15 dk
} as const;
