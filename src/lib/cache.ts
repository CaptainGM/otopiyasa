// Sunucu içi bellek önbelleği.
// globalThis ile Next.js Fast Refresh ve geliştirme derlemeleri sırasında
// önbellek silinmez; sunucu 0ms yanıt vermeye devam eder.

interface Entry {
  value: unknown;
  expires: number;
  bytes: number;
  /** Süresi geçtikten sonra bayat olarak tutulacağı pencere (temizlik de buna bakar). */
  staleMs: number;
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

function evictIfNeeded(now: number, incomingBytes = 0) {
  let totalBytes = incomingBytes;
  for (const [key, entry] of store) {
    // Her kaydın kendi bayat penceresi: eskiden burada sabit 5 dk vardı, 24 saat bayat tutulması istenen analiz yanıtı
    // başka bir kayıt eklenince 5 dk sonra siliniyordu.
    if (now - entry.expires >= (entry.staleMs ?? STALE_WINDOW_MS)) {
      store.delete(key);
    } else {
      totalBytes += entry.bytes ?? 0;
    }
  }
  // Yer açarken önce kısa bayat pencereli (yeniden hesaplaması ucuz) kayıtlar en uzun süredir okunmayandan başlayarak atılır;
  // uzun pencereli kayıtlara (analiz özeti, değer kaybı, şehir yerleşimi: hesaplaması saniyeler süren) ancak başka yol kalmazsa.
  for (const longLived of [false, true]) {
    for (const [key, entry] of store) {
      if (store.size < MAX_ENTRIES && totalBytes <= MAX_BYTES) return;
      if (((entry.staleMs ?? STALE_WINDOW_MS) > STALE_WINDOW_MS) !== longLived) continue;
      totalBytes -= entry.bytes ?? 0;
      store.delete(key);
    }
  }
}

/** staleMs: süresi geçen değerin bayat olarak anında dönülebileceği pencere (varsayılan 5 dk); yenileme arka planda. */
export async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>, staleMs = STALE_WINDOW_MS): Promise<T> {
  const now = Date.now();
  const hit = store.get(key);

  // 1. Taze önbellek varsa anında (0ms) dön. Sona taşınır: yer açılırken en uzun süredir kullanılmayan atılsın (LRU),
  // sık okunan kayıt yalnızca eklenme sırası eski diye silinmesin.
  if (hit && hit.expires > now) {
    store.delete(key);
    store.set(key, hit);
    return hit.value as T;
  }

  // 2. Süresi geçmiş ama bayat pencere içindeyse bayatı anında dön, arka planda yenile (stale-while-revalidate):
  if (hit && now - hit.expires < staleMs) {
    if (!hit.refreshing) {
      hit.refreshing = true;
      void fn()
        .then((fresh) => {
          const bytes = estimateBytes(fresh);
          store.delete(key);
          if (bytes <= MAX_ENTRY_BYTES) {
            evictIfNeeded(Date.now(), bytes);
            store.set(key, { value: fresh, expires: Date.now() + ttlMs, bytes, staleMs });
          }
        })
        .catch(() => {
          hit.refreshing = false;
        });
    }
    return hit.value as T;
  }

  // 3. İlk kez isteniyorsa çalıştır ve kaydet:
  const value = await fn();
  const bytes = estimateBytes(value);
  store.delete(key);
  if (bytes <= MAX_ENTRY_BYTES) {
    evictIfNeeded(Date.now(), bytes);
    store.set(key, { value, expires: Date.now() + ttlMs, bytes, staleMs });
  }
  return value;
}

export function invalidateCache(prefix?: string) {
  if (!prefix) {
    store.clear();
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
