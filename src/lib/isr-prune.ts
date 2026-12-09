import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";

/**
 * İlan sayfası ISR çıktısının diskte birikmesini sınırlar. Next 15.5 dosyaları
 * `.next/server/route-cache/APP_PAGE/<karma>/$/cars/<id>.html|.rsc|.meta` altına yazar (eski sürümler `.next/server/app/cars`).
 *
 * Next dosya önbelleğini kendisi hiç silmez; ~49 bin ilanın her açılan sayfası ~0,4-0,6 MB yer kaplar ve sunucu yeni sürüme
 * kadar (günlerce) açık kalabilir. Bir süredir dokunulmamış ilan dosyaları silinir: o ilan yeniden açılırsa Next onu önbellekte
 * yok sayıp yeniden çizer (bellekteki LRU kopyası varsa diske hiç bakmaz). Yalnızca 24 haneli ilan kimliğiyle başlayan
 * kayıtlara dokunulur; derleme çıktısı (`[id]` klasörü) korunur.
 */
const SERVER_DIR = path.join(process.cwd(), ".next", "server");

/** İlan sayfası önbellek klasörleri: route-cache altındaki her karma klasörü ve eski düzen. */
async function listingCacheDirs(): Promise<string[]> {
  const dirs = [path.join(SERVER_DIR, "app", "cars")];
  const appPageRoot = path.join(SERVER_DIR, "route-cache", "APP_PAGE");
  try {
    for (const hash of await readdir(appPageRoot)) dirs.push(path.join(appPageRoot, hash, "$", "cars"));
  } catch {
    // route-cache henüz yok
  }
  return dirs;
}
const MAX_AGE_MS = 3 * 60 * 60 * 1000;
const MAX_ENTRIES = 6000;
const INTERVAL_MS = 30 * 60 * 1000;
const LISTING_ENTRY = /^[a-f0-9]{24}(\.|$)/;

export async function pruneIsrListings(now = Date.now(), dir?: string): Promise<{ removed: number; kept: number }> {
  if (!dir) {
    let removed = 0;
    let kept = 0;
    for (const d of await listingCacheDirs()) {
      const res = await pruneIsrListings(now, d);
      removed += res.removed;
      kept += res.kept;
    }
    return { removed, kept };
  }
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return { removed: 0, kept: 0 };
  }
  const entries: Array<{ full: string; mtime: number }> = [];
  for (const name of names) {
    if (!LISTING_ENTRY.test(name)) continue;
    const full = path.join(dir, name);
    try {
      entries.push({ full, mtime: (await stat(full)).mtimeMs });
    } catch {
      // arada silinmiş olabilir
    }
  }
  entries.sort((a, b) => b.mtime - a.mtime);
  let removed = 0;
  for (let i = 0; i < entries.length; i++) {
    if (i < MAX_ENTRIES && now - entries[i].mtime < MAX_AGE_MS) continue;
    try {
      await rm(entries[i].full, { recursive: true, force: true });
      removed++;
    } catch {
      // silinemeyen dosya bir sonraki turda yeniden denenir
    }
  }
  return { removed, kept: entries.length - removed };
}

export function startIsrPrune(): void {
  const g = globalThis as { __otopiyasa_isr_prune?: boolean };
  if (g.__otopiyasa_isr_prune) return;
  g.__otopiyasa_isr_prune = true;
  const timer = setInterval(() => {
    void pruneIsrListings().then(({ removed, kept }) => {
      if (removed > 0) console.log(`[isr] ${removed} eski ilan sayfası dosyası silindi, ${kept} kaldı`);
    });
  }, INTERVAL_MS);
  timer.unref?.();
}
