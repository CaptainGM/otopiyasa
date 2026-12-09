import { writeSnapshot } from "@/lib/snapshot-cache";

/**
 * VM motorunun (scripts/daemon.ts) önceden hesaplayıp StatSnapshot'a yazdığı özetler. Site bu kayıtları okur
 * (lib/snapshot-cache.ts); Render'ın 0,1 çekirdeği ağır hesap yapmaz.
 *
 * Yalnızca motor içe aktarır: site paketine bütün hesap modüllerini taşımasın. İşler tek tek, sırayla koşar (VM 1 GB RAM).
 * Aralıklar sitenin kaydı "çok eski" sayıp kendisi hesapladığı sınırın (maxAgeMs) epey altında tutulur.
 */
interface SnapshotJob {
  name: string;
  everyMs: number;
  run: () => Promise<unknown>;
}

const MIN = 60 * 1000;

/** Yakınımdaki ilanlar için önceden hazırlanan şehir sayısı (ilan sayısına göre en büyükler). */
const TOP_CITY_COUNT = 12;

async function buildJobs(): Promise<SnapshotJob[]> {
  const [
    { brandModelsSnapshotName, computeBrandModelOptions },
    { ANALYTICS_SNAPSHOT, getAnalyticsData },
    { DEFAULT_CLUSTERS_SNAPSHOT, computeDefaultMapClusters, cityPlacementsSnapshotName, computeCityPlacements },
    { mapOptionsSnapshotName, computeMapOptions },
    { COLOR_OPTIONS_SNAPSHOT, computeColorOptions },
    { CITY_OPTIONS_SNAPSHOT, computeCityOptions },
    { MARKET_BOARD_SNAPSHOT, computeMarketBoard },
    { DEAL_POOL_SNAPSHOT, computeDealPool },
    { TRENDING_SNAPSHOT, computeTrending },
    { VEHICLE_CLASSES },
    { topCities },
  ] = await Promise.all([
    import("@/lib/brand-models"),
    import("@/lib/analytics-data"),
    import("@/lib/nearby"),
    import("@/lib/map-options"),
    import("@/lib/color-counts"),
    import("@/lib/city-options"),
    import("@/lib/market-board"),
    import("@/lib/deal-strip"),
    import("@/lib/trending-server"),
    import("@/lib/vehicle-scope"),
    import("@/lib/snapshot-jobs-cities"),
  ]);
  const classes = [null, ...VEHICLE_CLASSES.map((c) => c.value)];
  const jobs: SnapshotJob[] = [
    { name: DEAL_POOL_SNAPSHOT, everyMs: 5 * MIN, run: computeDealPool },
    { name: MARKET_BOARD_SNAPSHOT, everyMs: 10 * MIN, run: computeMarketBoard },
    { name: TRENDING_SNAPSHOT, everyMs: 15 * MIN, run: computeTrending },
    { name: DEFAULT_CLUSTERS_SNAPSHOT, everyMs: 15 * MIN, run: computeDefaultMapClusters },
    // Yavaş değişen listeler saatte bir: Atlas'a gereksiz okuma/yazma gitmesin (içerik aynıysa yalnız tarih yazılır).
    ...classes.map((cls) => ({ name: brandModelsSnapshotName(cls), everyMs: 60 * MIN, run: () => computeBrandModelOptions(cls) })),
    ...classes.map((cls) => ({ name: mapOptionsSnapshotName(cls), everyMs: 60 * MIN, run: () => computeMapOptions(cls) })),
    { name: COLOR_OPTIONS_SNAPSHOT, everyMs: 60 * MIN, run: computeColorOptions },
    { name: CITY_OPTIONS_SNAPSHOT, everyMs: 60 * MIN, run: computeCityOptions },
    { name: ANALYTICS_SNAPSHOT, everyMs: 60 * MIN, run: getAnalyticsData },
  ];
  for (const city of await topCities(TOP_CITY_COUNT)) {
    // Yerleşim eskise de güvenli: sayfa doldurulurken ilanlar yayın süzgecinden yeniden geçer (satılan gösterilmez).
    jobs.push({ name: cityPlacementsSnapshotName(city), everyMs: 60 * MIN, run: () => computeCityPlacements(city) });
  }
  return jobs;
}

export interface SnapshotRunResult {
  name: string;
  ms: number;
  bytes: number;
  changed: boolean;
  error?: string;
}

/** Son başarılı yazım zamanı. Motor her push'ta yeniden başladığı için ilk turda kayıtların tarihinden doldurulur. */
const lastRun = new Map<string, number>();
let lastRunLoaded = false;

async function loadLastRun(names: string[]) {
  if (lastRunLoaded) return;
  const { StatSnapshot } = await import("@/models/StatSnapshot");
  const docs = await StatSnapshot.find({ name: { $in: names } })
    .select("name computedAt")
    .lean<Array<{ name: string; computedAt: Date }>>();
  for (const doc of docs) lastRun.set(doc.name, new Date(doc.computedAt).getTime());
  lastRunLoaded = true;
}

/**
 * Zamanı gelen özetleri sırayla hesaplayıp yazar. `budgetMs` dolunca kalanlar bir sonraki tura kalır (motorun tarama işleri
 * uzun süre beklemesin). Hata bir işi atlatır, turu durdurmaz.
 */
export async function refreshDueSnapshots(budgetMs = 4 * MIN, now = () => Date.now()): Promise<SnapshotRunResult[]> {
  const jobs = await buildJobs();
  await loadLastRun(jobs.map((job) => job.name));
  const started = now();
  const results: SnapshotRunResult[] = [];
  const due = jobs
    .filter((job) => now() - (lastRun.get(job.name) ?? 0) >= job.everyMs)
    // En uzun süredir yazılmayan önce: bütçe dolarsa aynı işler hep sona kalmasın.
    .sort((a, b) => (lastRun.get(a.name) ?? 0) - (lastRun.get(b.name) ?? 0));
  for (const job of due) {
    if (now() - started > budgetMs) break;
    const t0 = now();
    try {
      const value = await job.run();
      const { bytes, changed } = await writeSnapshot(job.name, value);
      lastRun.set(job.name, now());
      results.push({ name: job.name, ms: now() - t0, bytes, changed });
    } catch (error) {
      results.push({ name: job.name, ms: now() - t0, bytes: 0, changed: false, error: (error as Error)?.message || String(error) });
    }
  }
  return results;
}
