import { Car } from "@/models/Car";
import { HourlyScrapeStat } from "@/models/ScrapeMetric";
import { HOME_WATCHER_ID, HomeWatcherHour } from "@/models/HomeWatcher";
import { ManualScrapeLog } from "@/models/ManualScrapeLog";
import { getTurkeyDateStr } from "@/lib/utils";
import {
  SUMMARY_SOURCES,
  buildDailySummary,
  daemonBySource,
  manualBySource,
  sortTurkeyDaysDesc,
  turkeyDayStart,
  turkeyDayStartFromStr,
  watcherDelta,
  type DailySummary,
} from "@/lib/daily-summary";

/** Bir Türkiye gününün kaynak bazında gerçek sayıları: gün sonu aktif, o gün eklenen, o gün arşivlenen. */
type DayCounts = { active: Record<string, number>; added: Record<string, number>; removed: Record<string, number> };
/** Gün başlangıcı (ms) → o günün sayıları. Her gün AYRI tutulur; aralık görünümünde günler toplanmaz. */
type CarCounts = Map<number, DayCounts>;

type HourlyRow = { dateStr?: string; bySource?: Record<string, { inserted?: number; updated?: number; deleted?: number }> };
type WatcherRow = { dateStr?: string; checked?: number; activeSeconds?: number; inserted?: number; archived?: number; updated?: number; listCorrected?: number };
type ManualRow = {
  dateStr?: string;
  source: string;
  inserted?: number;
  updated?: number;
  deleted?: number;
  bySource?: Record<string, { inserted?: number; updated?: number; deleted?: number }>;
};

/**
 * Sayımlar yönetim ekranı her tazelendiğinde (25 sn) tekrar yapılmasın diye kısa süre saklanır.
 *
 * Önbellek GÜN KÜMESİNE göre anahtarlanır: "Bugün" görünümü ile "son 14 gün" tablosu aynı gün için
 * farklı aralıklar istediğinden tek bir güne kilitlemek yanlış sonuç verirdi.
 */
let cachedCounts: { key: string; at: number; value: CarCounts } | null = null;
const COUNTS_TTL_MS = 20_000;

/** Seçilen Türkiye günlerinin [başlangıç, bitiş) aralığı; her gün kendi başına sorgulanır. */
async function loadCarCounts(dayStarts: Date[]): Promise<CarCounts> {
  const key = dayStarts.map((d) => d.getTime()).join(",");
  const now = Date.now();
  if (cachedCounts && cachedCounts.key === key && now - cachedCounts.at < COUNTS_TTL_MS) return cachedCounts.value;

  // Gün başına ayrı sorgu: "bugün oluşan" ile "dün oluşan" karışmasın. Sorgu sayısı gün sayısıyla
  // sınırlıdır (en fazla SUMMARY_RANGE_DAYS) ve önbellek sayesinde 25 sn'de bir tekrarlanmaz.
  const perDay = await Promise.all(
    dayStarts.map(async (dayStart) => {
      // Gün sonu: ertesi günün başlangıcı. Son gün (bugün) için üst sınır yok, yani "şu ana kadar".
      const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
      const createdRange = { $gte: dayStart, $lt: dayEnd };
      const removedRange = { $gte: dayStart, $lt: dayEnd };
      const rows = await Promise.all(
        SUMMARY_SOURCES.map(async (source) => {
          const [added, removed, activeThen] = await Promise.all([
            Car.countDocuments({ sourceSite: source, createdAt: createdRange }),
            Car.countDocuments({ sourceSite: source, status: "removed", removedAt: removedRange }),
            // O günün SONUNDA yayında olan ilan sayısı: o güne kadar eklenmiş ve o gün henüz
            // arşivlenmemiş kayıtlar. Geçmiş günlerde bugünkü sayıyı göstermek yanıltıcı olurdu.
            Car.countDocuments({
              sourceSite: source,
              createdAt: { $lt: dayEnd },
              // Durumu "removed" olup arşiv tarihi eksik kayıtlar (eski veri) aktif sayılmaz: ilan durumu esas alınır.
              $or: [{ status: "active" }, { status: { $ne: "active" }, removedAt: { $gte: dayEnd } }],
            }),
          ]);
          return { source, active: activeThen, added, removed };
        })
      );
      return { dayStart, rows };
    })
  );

  // Eskiden eklenen/arşivlenen sayıları tüm günler üzerinden TOPLANIP her güne aynı yazılıyordu: "son 14 gün"
  // tablosunda her satırın Toplam'ı 14 günün toplamını gösteriyordu. Artık her gün yalnız kendi sayısını taşır.
  const value: CarCounts = new Map();
  for (const { dayStart, rows } of perDay) {
    const day: DayCounts = { active: {}, added: {}, removed: {} };
    for (const row of rows) {
      day.active[row.source] = row.active;
      day.added[row.source] = row.added;
      day.removed[row.source] = row.removed;
    }
    value.set(dayStart.getTime(), day);
  }
  cachedCounts = { key, at: now, value };
  return value;
}

/**
 * Bir günün sayıları. Sonuç, çağıranın kendi `loadCarCounts` dönüşünden okunur; ortak önbellekten okunsaydı
 * araya giren başka bir istek (ör. aynı anda "Bugün" ile "son 14 gün") önbelleği değiştirip boş sonuç verdirebilirdi.
 */
function countsOn(counts: CarCounts, dayStart: Date): DayCounts {
  return counts.get(dayStart.getTime()) || { active: {}, added: {}, removed: {} };
}

/** Tek bir kaynağın gün filtresine göre özeti. `dateStr` verilmezse bugün. */
export async function loadDailySummary(now = new Date(), dateStr?: string): Promise<DailySummary> {
  const dayStart = dateStr ? turkeyDayStartFromStr(dateStr) : turkeyDayStart(now);
  if (!dayStart) throw new Error(`Geçersiz tarih: ${dateStr}`);
  const date = dateStr || getTurkeyDateStr(now);
  const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);

  const [counts, daemonHours, watcherHours, manualLogs] = await Promise.all([
    loadCarCounts([dayStart]),
    HourlyScrapeStat.find({ dateStr: date }).select("bySource").lean<HourlyRow[]>(),
    HomeWatcherHour.find({ watcherId: HOME_WATCHER_ID, dateStr: date }).select("inserted archived updated listCorrected").lean<WatcherRow[]>(),
    // Manuel tarama kayıtlarında gün alanı yok: seçilen günün [başlangıç, bitiş) aralığı kullanılır.
    ManualScrapeLog.find({ createdAt: { $gte: dayStart, $lt: dayEnd } })
      .select("source inserted updated deleted bySource")
      .lean<ManualRow[]>(),
  ]);

  const dayCounts = countsOn(counts, dayStart);
  return buildDailySummary({
    date,
    active: dayCounts.active,
    truthAdded: dayCounts.added,
    truthRemoved: dayCounts.removed,
    watcher: watcherDelta(watcherHours),
    daemon: daemonBySource(daemonHours),
    manual: manualBySource(manualLogs),
  });
}

export interface DailySummaryDay extends DailySummary {
  /** Bekçinin o gün kaç ilan kontrol ettiği ve ne kadar çalıştığı (yalnız Arabam). */
  watcherChecked: number;
  watcherArchived: number;
  watcherActiveSeconds: number;
}

export interface DailySummaryRange {
  days: DailySummaryDay[];
  /** Seçilen aralıkta hiç kayıt yoksa arayüz "veri yok" der. */
  hasData: boolean;
}

/**
 * Gün gün tablo: verilen günlerin her biri için ayrı özet.
 *
 * Tek bir toplam yerine gün gün dönülür, çünkü amaç "hangi gün ne oldu"yu görmek; toplam, hareketli
 * bir günü saklar. Aktif ilan sayısı geçmiş günler için geriye dönük hesaplanamaz, o yüzden satırlarda
 * aktif sütunu boş bırakılır (arayüz tire gösterir).
 */
export async function loadDailyRange(dayStrs: string[]): Promise<DailySummaryRange> {
  // Tarihe göre sırala (metne göre değil): yoksa ay dönümünde 30.11, 13.12'nin önüne geçer ve son eleman
  // "en eski gün" olmaktan çıkar; manuel kayıt sorgusu da o yanlış günden başlayıp en eski günü kaçırırdı.
  const sorted = sortTurkeyDaysDesc(dayStrs);
  if (sorted.length === 0) return { days: [], hasData: false };
  const days = sorted.map((d) => d.date);
  const oldestStart = sorted[sorted.length - 1].start;

  const [counts, daemonHours, watcherHours, manualLogs] = await Promise.all([
    loadCarCounts(sorted.map((d) => d.start)),
    HourlyScrapeStat.find({ dateStr: { $in: days } }).select("dateStr bySource").lean<HourlyRow[]>(),
    HomeWatcherHour.find({ watcherId: HOME_WATCHER_ID, dateStr: { $in: days } })
      .select("dateStr checked activeSeconds inserted archived updated listCorrected")
      .lean<WatcherRow[]>(),
    ManualScrapeLog.find({ createdAt: { $gte: oldestStart } })
      .select("source inserted updated deleted bySource createdAt")
      .lean<ManualRow[]>(),
  ]);

  // Gün bazında gruplama: kayıtlar zaten tek sorguda çekildi, bellekte ayrılır.
  const groupBy = <T extends { dateStr?: string }>(rows: T[]) => {
    const map = new Map<string, T[]>();
    for (const row of rows) {
      const key = row.dateStr || "";
      if (!key) continue;
      const list = map.get(key);
      if (list) list.push(row);
      else map.set(key, [row]);
    }
    return map;
  };

  const daemonByDay = groupBy(daemonHours);
  const watcherByDay = groupBy(watcherHours);

  const results = sorted.map(({ date, start: dayStart }) => {
    const dayCounts = countsOn(counts, dayStart);
    const manualForDay = manualLogs.filter((log) => {
      const at = (log as { createdAt?: Date }).createdAt;
      if (!at) return false;
      const time = new Date(at).getTime();
      return time >= dayStart.getTime() && time < dayStart.getTime() + 24 * 60 * 60 * 1000;
    });
    const watcherRows = watcherByDay.get(date) || [];
    const summary: DailySummaryDay = {
      ...buildDailySummary({
        date,
        active: dayCounts.active,
        truthAdded: dayCounts.added,
        truthRemoved: dayCounts.removed,
        watcher: watcherDelta(watcherRows),
        daemon: daemonBySource(daemonByDay.get(date) || []),
        manual: manualBySource(manualForDay),
      }),
      watcherChecked: watcherRows.reduce((n, r) => n + (r.checked || 0), 0),
      watcherArchived: watcherRows.reduce((n, r) => n + (r.archived || 0), 0),
      watcherActiveSeconds: watcherRows.reduce((n, r) => n + (r.activeSeconds || 0), 0),
    };
    return summary;
  });

  const hasData = results.some(
    (day) =>
      day.watcherChecked > 0 ||
      day.totals.total.added > 0 ||
      day.totals.total.removed > 0 ||
      day.totals.total.updated > 0
  );

  return { days: results, hasData };
}
