import { createHash } from "node:crypto";
import { cached } from "@/lib/cache";

/**
 * Herkese aynı, hesaplaması ağır özetler: VM motoru (scripts/daemon.ts → lib/snapshot-jobs.ts) hesaplayıp StatSnapshot'a
 * yazar, site yalnızca okur.
 *
 * Neden: Render'ın 0,1 çekirdeğinde 100 ms'lik eşzamanlı işlem ~1 sn olay döngüsü kilidi demek; o sırada gelen HER istek
 * bekler. Canlı ölçüm (9 Ara 2026, sunucu 55 dk açıkken): marka/model listesinin arka plan yenilemesi 3,1 sn sürdü ve
 * döngüyü 2,7 sn kilitledi; analiz özeti, harita kümeleri ve şehir yerleşimleri de saniyeler sürüyordu. Aynı hesap VM'de
 * yapılınca sitenin işi tek belge okuyup JSON çözmek.
 *
 * Okuma kuralları:
 * - Bellekte `ttlMs` boyunca tutulur (lib/cache.ts); süre dolunca önce yalnızca kaydın tarihi okunur, değişmemişse eldeki
 *   değer kullanılır (büyük kayıt yeniden indirilmez, yeniden çözülmez).
 * - Kayıt yoksa ya da `maxAgeMs`'ten eskiyse (motor durmuş, ya da yeni sürümün kayıt adını henüz yazmamış) site eskisi gibi
 *   kendisi hesaplar ve kaydı yazar: motor dursa da sayfa boş kalmaz.
 * - Ad sürümlüdür (`...:v6`): VM ile Render ayrı zamanlarda güncellenir; şekil değişince ad değişmeli, eski kayıt okunmaz.
 */
export interface SnapshotMeta {
  name: string;
  computedAt: Date;
  hash?: string;
}

/**
 * Son çözülen kayıtlar (ad → içerik karması): karma aynıysa kayıt yeniden indirilmez, yeniden çözülmez. Değer bellek
 * önbelleğinden düşünce WeakRef bırakır, kopya tutulmaz.
 */
type LastParsed = { key: string; ref?: WeakRef<object>; primitive?: unknown };
const lastParsed: Map<string, LastParsed> = ((globalThis as { __otopiyasa_snapshots?: Map<string, LastParsed> }).__otopiyasa_snapshots ??=
  new Map());

function remember(name: string, key: string, value: unknown) {
  if (value !== null && typeof value === "object") lastParsed.set(name, { key, ref: new WeakRef(value as object) });
  else lastParsed.set(name, { key, primitive: value });
}

function recall(name: string, key: string): { hit: true; value: unknown } | { hit: false } {
  const last = lastParsed.get(name);
  if (!last || last.key !== key) return { hit: false };
  if (last.ref) {
    const value = last.ref.deref();
    return value === undefined ? { hit: false } : { hit: true, value };
  }
  return { hit: true, value: last.primitive };
}

/** Bağlantı ve model geç yüklenir: bu modülü içe aktaran hesap dosyaları (ve testleri) veritabanı ayarı istemesin. */
async function snapshotModel() {
  const [{ connectDB }, { StatSnapshot }] = await Promise.all([import("@/lib/mongodb"), import("@/models/StatSnapshot")]);
  await connectDB();
  return StatSnapshot;
}

export function snapshotHash(json: string): string {
  return createHash("sha1").update(json).digest("hex");
}

/**
 * Kaydı yazar. İçerik değişmediyse (aynı özet) yalnızca tarihi günceller: Atlas'a her turda megabaytlarca aynı veri gitmesin.
 */
export async function writeSnapshot(name: string, value: unknown): Promise<{ bytes: number; changed: boolean }> {
  const StatSnapshot = await snapshotModel();
  const json = JSON.stringify(value);
  const hash = snapshotHash(json);
  const existing = await StatSnapshot.findOne({ name }).select("hash").lean<{ hash?: string } | null>();
  if (existing?.hash === hash) {
    await StatSnapshot.updateOne({ name }, { $set: { computedAt: new Date() } });
    return { bytes: json.length, changed: false };
  }
  await StatSnapshot.updateOne({ name }, { $set: { json, hash, computedAt: new Date() } }, { upsert: true });
  return { bytes: json.length, changed: true };
}

/** Kaydı okur; yoksa ya da `maxAgeMs`'ten eskiyse null. */
export async function readSnapshot<T>(name: string, maxAgeMs: number): Promise<T | null> {
  const StatSnapshot = await snapshotModel();
  const meta = await StatSnapshot.findOne({ name }).select("computedAt hash").lean<SnapshotMeta | null>();
  if (!meta) return null;
  const at = new Date(meta.computedAt).getTime();
  if (Date.now() - at > maxAgeMs) return null;
  // Tarih değişse de içerik aynıysa (motor aynı özeti yeniden yazdı) eldeki değer kullanılır: anahtar içerik karması.
  const key = meta.hash ? `h:${meta.hash}` : `t:${at}`;
  const last = recall(name, key);
  if (last.hit) return last.value as T;
  const doc = await StatSnapshot.findOne({ name }).select("json").lean<{ json?: string } | null>();
  if (!doc?.json) return null;
  try {
    const value = JSON.parse(doc.json) as T;
    remember(name, key, value);
    return value;
  } catch {
    return null;
  }
}

export interface SnapshotOptions {
  /** Kayıt bundan eskiyse site kendisi hesaplar (motorun yazma aralığının birkaç katı olmalı). */
  maxAgeMs: number;
  /** Bellek önbelleğinin bayat penceresi (lib/cache.ts staleMs); verilmezse okuma süresine göre seçilir. */
  staleMs?: number;
}

/**
 * VM'nin yazdığı kayıttan oku; yoksa ya da çok eskiyse hesapla ve yaz. Bellek önbelleği anahtarı kayıt adıyla aynıdır.
 */
export function snapshotCached<T>(name: string, ttlMs: number, compute: () => Promise<T>, options: SnapshotOptions): Promise<T> {
  return cached(name, ttlMs, async () => {
    const snap = await readSnapshot<T>(name, options.maxAgeMs).catch(() => null);
    if (snap !== null) return snap;
    const value = await compute();
    void writeSnapshot(name, value).catch(() => {});
    return value;
  }, options.staleMs);
}
