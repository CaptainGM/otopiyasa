// ============================================================================
// OtoPiyasa - 7/24 Otonom Veri Motoru (Daemon)
// ============================================================================
// Her tur:
//   1. KEŞİF       Kurumsal kaynakların ilk sayfalarından yeni ilanlar (her tur); yeni
//                  Otokoç/Otoplus ilanları ilan sayfasından tam galeri ve detayla eklenir,
//                  eskiler her turda küçük partilerle tamamlanır (enrich-detail.ts).
//   2. SENKRON     Sırası gelen TEK kaynağın tüm envanteri baştan sona taranır:
//                  fiyat/km/foto güncellenir, satılanlar arşive taşınır, geri
//                  dönenler geri açılır (src/lib/scraper/reconcile.ts).
//   3. SİTEMAP     Günde bir Arabam sitemap'i (yalnızca önceliklendirme).
//   4. ARABAM      Arabam'a erişilebilen makinede (ev/TR IP) detay taraması.
// Arşiv kararları src/lib/scraper/listing-lifecycle.ts kurallarına uyar:
// belirsiz yanıt (engel, zaman aşımı) hiçbir ilanı arşive taşımaz.
// ============================================================================
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadEnv } from "./load-env";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
loadEnv(projectRoot);

process.env.DISABLE_ZENROWS = "true";
// loadEnv() yukarıda çağrıldığı için .env'de tanımlı değerler ÖNCE gelir; varsayılan yalnızca
// hiçbir yerde tanımlı değilse yazılır. Eskiden burada koşulsuz `process.env.X || "900"` vardı:
// .env okunduktan SONRA çalıştığı için dosyadaki değeri her zaman eziyordu.
process.env.SCRAPE_CONCURRENCY ??= "2";
process.env.SCRAPE_MIN_INTERVAL_MS ??= "900";

// Arabam, veri merkezi / yurtdışı IP'lerine Cloudflare doğrulaması gösteriyor.
// Bulut sunucuda kapalı; evdeki makinede EXCLUDE_ARABAM=false ile açılır.
const EXCLUDE_ARABAM = process.env.EXCLUDE_ARABAM !== "false";
// pm2 altında çalışırken (pm_id tanımlı) GitHub'daki yeni kodu kendisi çekip yeniden başlar.
const MANAGED_BY_PM2 = process.env.pm_id !== undefined;
const AUTO_UPDATE = process.env.DAEMON_AUTO_UPDATE ? process.env.DAEMON_AUTO_UPDATE === "true" : MANAGED_BY_PM2;
const HOST_LABEL = process.env.DAEMON_HOST_LABEL || `${os.hostname()} (${os.platform()}${MANAGED_BY_PM2 ? ", pm2" : ""})`;

const REST_SECONDS: Record<Mode, number> = { hybrid: 300, new_only: 180, sweep_only: 180 };
const WATCHDOG_STALL_MS = 30 * 60 * 1000;
const UPDATE_CHECK_MS = 10 * 60 * 1000;
const ARABAM_REFRESH_BATCH = 150;
const DETAIL_BATCH = 20;
const DISCOVERY_BATCH = 30;

type Mode = "hybrid" | "new_only" | "sweep_only";
/**
 * Yeni ilan keşfi kaynak başına bu aralıktan sık yapılmaz. Küçük kaynaklarda (toplam birkaç yüz ilan) her 5 dakikada aynı
 * ilanları yeniden okumak işe yaramıyor, 1 GB'lık sunucuyu yoruyordu: onlara günde 3 kez bakılır. Büyük kaynaklar (bin+ ilan,
 * günde onlarca yeni ilan) 2 saatte bir kontrol edilir.
 */
const HOUR_MS = 60 * 60 * 1000;
const DISCOVERY_INTERVAL_MS: Record<string, number> = {
  otokoc: 2 * HOUR_MS,
  dod: 2 * HOUR_MS,
  otomerkezi: 8 * HOUR_MS,
  vavacars: 8 * HOUR_MS,
  otoplus: 8 * HOUR_MS,
  carvak: 8 * HOUR_MS,
};
const lastDiscoveryAt = new Map<string, number>();

type DiscoverySource = "dod" | "otokoc" | "otomerkezi" | "vavacars" | "otoplus" | "carvak" | "ikinciyeni" | "arabam";

const liveLogs: string[] = [];
function log(msg: string) {
  const time = new Date().toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" });
  const line = `[${time}] ${msg}`;
  console.log(line);
  liveLogs.push(line);
  if (liveLogs.length > 80) liveLogs.shift();
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------
// Kod güncelleme. Depo "Initial commit" amend + force-push ile güncellendiği
// için `git pull` geçmişler ayrıştığında hep başarısız oluyordu ve sunucu
// haftalarca eski kodla çalıştı. fetch + reset --hard her durumda çalışır;
// .env ve logs gibi takip edilmeyen dosyalara dokunmaz.
// ---------------------------------------------------------------------------
function git(args: string): string {
  return execSync(`git ${args}`, { cwd: projectRoot, encoding: "utf8", timeout: 60_000 }).trim();
}

function updateCodeFromGit(): { changed: boolean; note: string } {
  try {
    git("fetch origin main");
    const head = git("rev-parse HEAD");
    const remote = git("rev-parse origin/main");
    if (head === remote) return { changed: false, note: "Kod güncel." };
    if (!AUTO_UPDATE) return { changed: false, note: `GitHub'da yeni kod var (${remote.slice(0, 7)}); otomatik güncelleme kapalı.` };
    const depsChanged = (() => {
      try {
        return git(`diff --name-only ${head} ${remote}`).split("\n").some((f) => f === "package.json" || f === "package-lock.json");
      } catch {
        return true;
      }
    })();
    git("reset --hard origin/main");
    if (depsChanged) {
      log("📦 [GÜNCELLEME] Bağımlılıklar değişmiş, npm install çalıştırılıyor...");
      execSync("npm install --no-audit --no-fund", { cwd: projectRoot, stdio: "inherit", timeout: 15 * 60_000 });
    }
    return { changed: true, note: `${head.slice(0, 7)} → ${remote.slice(0, 7)}` };
  } catch (err: unknown) {
    return { changed: false, note: `Git güncellemesi yapılamadı: ${((err as Error)?.message || String(err)).split("\n")[0]}` };
  }
}

async function main() {
  console.log("===============================================================");
  console.log("  🚗 OtoPiyasa 7/24 Otonom Veri Motoru");
  console.log(`  Makine: ${HOST_LABEL} | Arabam: ${EXCLUDE_ARABAM ? "kapalı" : "açık"} | Oto-güncelleme: ${AUTO_UPDATE ? "açık" : "kapalı"}`);
  console.log("===============================================================\n");

  log("Veritabanına bağlanılıyor...");
  const { connectDB } = await import("@/lib/mongodb");
  const { runScrapeJob, runPriceRefresh } = await import("@/lib/scraper/run-scrape");
  const { reconcileSource, pickDueReconcileSource } = await import("@/lib/scraper/reconcile");
  const { syncArabamSitemap, isSitemapSyncDue } = await import("@/lib/scraper/arabam-sitemap");
  const { runDetailBackfill } = await import("@/lib/scraper/enrich-detail");
  const { runSitemapDiscovery } = await import("@/lib/scraper/arabam-discovery");
  const { backfillMissingRand } = await import("@/lib/feed-rand");
  const { getFuelPrices, FUEL_PRICE_DAEMON_MAX_AGE_MS } = await import("@/lib/fuel-prices");
  const { recordHourlyMetric, updateDaemonHeartbeat, getDaemonControl, setDaemonControl, DaemonHeartbeat } = await import(
    "@/models/ScrapeMetric"
  );
  const { setProgressHook } = await import("@/lib/scraper/progress");
  const { default: mongoose } = await import("mongoose");

  for (let attempt = 1; ; attempt++) {
    try {
      await connectDB();
      log("✅ Veritabanı bağlantısı kuruldu.");
      break;
    } catch (connErr: unknown) {
      log(`⚠️ [MongoDB] Bağlantı denemesi #${attempt} başarısız: ${(connErr as Error)?.message || connErr}`);
      await sleep(attempt < 5 ? 5000 : 30000);
    }
  }
  mongoose.connection.on("disconnected", () => log("⚠️ [MongoDB] Bağlantı kesildi, yeniden bağlanılacak."));
  mongoose.connection.on("reconnected", () => log("✅ [MongoDB] Yeniden bağlandı."));

  const startupUpdate = updateCodeFromGit();
  log(`🔄 [BAŞLATMA] ${startupUpdate.note}`);
  if (startupUpdate.changed && MANAGED_BY_PM2) {
    log("🔁 Yeni kod alındı; pm2 ile taze başlatılıyor...");
    process.exit(1);
  }

  const initialHb = await DaemonHeartbeat.findOne({ daemonId: "primary-daemon" }).lean();
  let cycle = Number((initialHb as Record<string, unknown> | null)?.cycle) || 0;
  let currentPhase = "🚀 Başlatılıyor...";
  let isIdle = false;
  let currentMode: Mode = "hybrid";
  let restartPending = false;
  let lastProgress = Date.now();
  const touch = () => (lastProgress = Date.now());
  const logAndTouch = (msg: string) => {
    touch();
    log(msg);
  };

  async function sendHeartbeat(status: "online" | "idle" = isIdle ? "idle" : "online") {
    try {
      if (mongoose.connection.readyState !== 1) await connectDB();
      const ctrl = await getDaemonControl();
      if (ctrl.mode) currentMode = ctrl.mode;

      if (ctrl.command === "restart" && !restartPending) {
        log("🔄 [PANEL] Yeniden başlatma istendi; kod güncelleniyor...");
        const res = updateCodeFromGit();
        log(`🔄 [PANEL] ${res.note}`);
        await setDaemonControl("run", "🔄 Yeniden başlatılıyor...");
        if (MANAGED_BY_PM2) restartPending = true;
      }
      const stopped = ctrl.command === "stop" || ctrl.status === "stopped";
      await updateDaemonHeartbeat({
        phase: stopped ? "🛑 Durduruldu (Panelden 'Motoru Başlat' ile çalıştırılabilir)" : currentPhase,
        cycle: Math.max(1, cycle),
        status: stopped ? "stopped" : status,
        mode: currentMode,
        recentLogs: [...liveLogs],
        host: HOST_LABEL,
      });
    } catch (err: unknown) {
      console.warn(`[HEARTBEAT] ${(err as Error)?.message || err}`);
    }
  }

  // Bekçi: uzun süre ilerleme yoksa pm2 altında süreci yeniden başlat (asılı kalan istek vb.).
  setInterval(() => {
    if (isIdle || Date.now() - lastProgress < WATCHDOG_STALL_MS) return;
    log(`🚨 [BEKÇİ] ${Math.round((Date.now() - lastProgress) / 60000)} dakikadır ilerleme yok.`);
    if (MANAGED_BY_PM2) process.exit(1);
    touch();
  }, 60_000);

  // GitHub'da yeni kod var mı? Varsa tur bitince yeniden başla.
  setInterval(() => {
    if (!AUTO_UPDATE || restartPending) return;
    const res = updateCodeFromGit();
    if (res.changed) {
      log(`📦 [KOD GÜNCELLEMESİ] ${res.note}; tur bitince yeniden başlatılacak.`);
      restartPending = true;
    }
  }, UPDATE_CHECK_MS);

  setInterval(() => void sendHeartbeat(), 15_000);

  // Saatlik sağlık denetimi: bekçi, kaynaklar, ilan akışı bozulursa yöneticiye haber verir (bkz. lib/health-check.ts).
  // Motorun kendisi durursa bunu Vercel'deki günlük zamanlayıcı yakalar.
  const runHealth = async () => {
    try {
      const { runHealthCheck } = await import("@/lib/health-check");
      const res = await runHealthCheck({ notify: true });
      if (res.notified.length) log(`🩺 [SAĞLIK] Bildirim gönderildi: ${res.notified.join(", ")}`);
    } catch (err: unknown) {
      console.warn(`[SAĞLIK] ${(err as Error)?.message || err}`);
    }
  };
  setTimeout(() => void runHealth(), 2 * 60 * 1000);
  setInterval(() => void runHealth(), 60 * 60 * 1000);

  // Saatlik piyasa anlık görüntüsü: ilan kartlarındaki ucuz/adil/pahalı göstergesi (bkz. lib/market-snapshot.ts).
  let marketRunning = false;
  const runMarketSnapshot = async () => {
    if (marketRunning) return;
    marketRunning = true;
    try {
      const { refreshMarketSnapshot } = await import("@/lib/market-snapshot");
      const res = await refreshMarketSnapshot();
      log(`📊 [PİYASA] ${res.segments} segment, ${res.scanned} ilan; ${res.updated} güncellendi, ${res.cleared} temizlendi.`);
      // Ana sayfa panosundaki "öne çıkan ilan" sayısı: ağır tarama burada (VM) yapılır, web yalnızca sonucu okur (Vercel kotası).
      const { refreshFeaturedStat } = await import("@/lib/market-board");
      log(`⭐ [ÖNE ÇIKAN] ${await refreshFeaturedStat()} ilan.`);
      // Teknik alanlar eşdeğer ilanlardan (aynı marka/model/motor başka kaynakta beygir/çekiş/depo yazıyorsa): adil değerden
      // önce, çünkü beygiri ya da motor hacmi değişen ilanın adil değeri aynı saatte yeniden hesaplansın (bkz. lib/spec-fill.ts).
      try {
        const { refreshSpecFills } = await import("@/lib/spec-fill-job");
        const fill = await refreshSpecFills();
        if (fill && (fill.full || fill.updated)) {
          log(`🔧 [TEKNİK DOLDURMA] ${fill.full ? `tam tur, referans ${fill.referenceDocs} ilan; ` : ""}${fill.scanned} ilan tarandı, ${fill.updated} güncellendi ${JSON.stringify(fill.byField)}, ${fill.fairReset} adil değer yenilenecek (${Math.round(fill.ms / 1000)} sn).`);
        }
      } catch (err: unknown) {
        console.warn(`[TEKNİK DOLDURMA] ${(err as Error)?.message || err}`);
      }
      // Yayın şartı (fotoğraf + satıcı açıklaması): galeri ya da açıklamayı updateOne ile yazan yollar (detay tamamlayıcı,
      // bekçi) model kancasından geçmez; bayrak burada iki yönde düzeltilir (bkz. lib/listing-content-job.ts).
      try {
        const { refreshContentIncompleteFlags } = await import("@/lib/listing-content-job");
        const content = await refreshContentIncompleteFlags();
        if (content.flagged || content.cleared) {
          log(`🖼️ [YAYIN ŞARTI] ${content.flagged} ilan gizlendi, ${content.cleared} ilan geri açıldı (${content.candidates} aday, ${Math.round(content.ms / 1000)} sn).`);
        }
      } catch (err: unknown) {
        console.warn(`[YAYIN ŞARTI] ${(err as Error)?.message || err}`);
      }
      // Adil piyasa değeri (kart göstergesi, ilan sayfası, fırsatlar): eksik, eski ya da fiyatı değişmiş ilanlar.
      const { refreshFairValues } = await import("@/lib/market-fair");
      // Birikmiş iş varsa (hesap mantığı sürümü artınca tüm ilanlar) aynı saatte birkaç parti: kartlar bir günü beklemesin.
      for (let batch = 0; batch < 6; batch++) {
        const fair = await refreshFairValues(8000);
        log(`📊 [ADİL DEĞER] ${fair.scanned} ilan; ${fair.updated} hesaplandı, ${fair.cleared} emsalsiz${fair.failed ? `, ${fair.failed} hata` : ""}${fair.descFilled ? `, ${fair.descFilled} açıklama özeti tamamlandı` : ""} (${Math.round(fair.ms / 1000)} sn).`);
        if (fair.scanned < 8000) break;
      }
      const { recomputeDealFlags } = await import("@/lib/market-fair");
      const flags = await recomputeDealFlags();
      if (flags.changed) log(`📊 [FIRSAT] ${flags.changed} ilanın fırsat durumu güncellendi.`);
      // Yakıt maliyetinin tüketim medyanları: Vercel'deki her yeni sunucu örneği bunları sıfırdan (≈5 sn) hesaplamasın diye
      // burada hazırlanıp kaydedilir (bkz. lib/fuel-cost-data.ts).
      const { refreshConsumptionStatsIfStale } = await import("@/lib/fuel-cost-data");
      const consumption = await refreshConsumptionStatsIfStale(50 * 60 * 1000);
      if (consumption) log(`⛽ [TÜKETİM] ${consumption.models} model anahtarı, ${Math.round(consumption.bytes / 1024)} KB, ${Math.round(consumption.ms / 1000)} sn.`);
      // Karşılaştırma donanımı için paket istatistiği (aynı paketteki ilanların donanım yazma payı): günde bir yeterli
      // (bkz. lib/package-equipment.ts). İlan açıklamalarını taradığı için ~3 dk sürer.
      const { refreshPackageEquipmentIfStale } = await import("@/lib/package-equipment");
      const pkg = await refreshPackageEquipmentIfStale(20 * 60 * 60 * 1000);
      if (pkg) log(`🧰 [PAKET DONANIM] ${pkg.groups} paket-yıl grubu, ${pkg.counted} ilan sayıldı (${pkg.scanned} tarandı, ${Math.round(pkg.ms / 1000)} sn).`);
    } catch (err: unknown) {
      console.warn(`[PİYASA] ${(err as Error)?.message || err}`);
    } finally {
      marketRunning = false;
    }
  };
  setTimeout(() => void runMarketSnapshot(), 5 * 60 * 1000);
  setInterval(() => void runMarketSnapshot(), 60 * 60 * 1000);

  // Sitenin okuduğu ağır özetler (marka/model listesi, analiz, harita kümeleri, şehir yerleşimleri, pano, fırsat şeridi...):
  // burada hesaplanıp kaydedilir, Render'ın 0,1 çekirdeği hesaplamaz (bkz. lib/snapshot-jobs.ts, lib/snapshot-cache.ts).
  let snapshotsRunning = false;
  const runSnapshots = async () => {
    if (snapshotsRunning) return;
    snapshotsRunning = true;
    try {
      const { refreshDueSnapshots } = await import("@/lib/snapshot-jobs");
      const results = await refreshDueSnapshots();
      if (results.length > 0) {
        const failed = results.filter((r) => r.error);
        const changed = results.filter((r) => r.changed);
        const totalMs = results.reduce((sum, r) => sum + r.ms, 0);
        const slowest = [...results].sort((a, b) => b.ms - a.ms)[0];
        log(
          `🧮 [ÖZET KAYITLARI] ${results.length} özet (${changed.length} değişti, ${Math.round(changed.reduce((s, r) => s + r.bytes, 0) / 1024)} KB yazıldı), ` +
            `${Math.round(totalMs / 1000)} sn; en uzun ${slowest.name} ${Math.round(slowest.ms / 1000)} sn` +
            (failed.length ? `; HATA: ${failed.map((r) => `${r.name}: ${r.error}`).join(" | ").slice(0, 300)}` : "")
        );
      }
    } catch (err: unknown) {
      console.warn(`[ÖZET KAYITLARI] ${(err as Error)?.message || err}`);
    } finally {
      snapshotsRunning = false;
    }
  };
  setTimeout(() => void runSnapshots(), 60 * 1000);
  setInterval(() => void runSnapshots(), 5 * 60 * 1000);

  // RADAR: kriterine uyan ilan düşünce kullanıcıya bildirim (bkz. lib/radar.ts). Dakikada bir; ilan tarama turundan bağımsız,
  // böylece başka makinenin (ya da üye ilanı onayının) yazdığı ilan da en geç bir dakikada bildirilir. Ortalama fiyat
  // alarmları saatte bir yeter.
  let radarRunning = false;
  let lastAvgAlertAt = 0;
  const runRadar = async () => {
    if (radarRunning) return;
    radarRunning = true;
    try {
      const { runRadarSweep, checkAverageAlerts } = await import("@/lib/radar");
      const res = await runRadarSweep({ host: HOST_LABEL });
      if (res.notified > 0) {
        log(`📡 [RADAR] ${res.notified} radar bildirdi: ${res.matched} eşleşme, ${res.pushed} push${res.emailed ? `, ${res.emailed} e-posta` : ""} (${res.candidates} aday, ${res.ms} ms).`);
      }
      if (Date.now() - lastAvgAlertAt >= 60 * 60 * 1000) {
        lastAvgAlertAt = Date.now();
        const avg = await checkAverageAlerts();
        if (avg.notified > 0) log(`📡 [RADAR] ${avg.notified} ortalama fiyat alarmı gönderildi.`);
      }
    } catch (err: unknown) {
      console.warn(`[RADAR] ${(err as Error)?.message || err}`);
    } finally {
      radarRunning = false;
    }
  };
  setTimeout(() => void runRadar(), 30 * 1000);
  setInterval(() => void runRadar(), 60 * 1000);

  // Keşfet akışının CDN ısıtıcısı: ziyaretçinin rastgele seçtiği dilim önbellekte yoksa ilk liste saniyelerce gelmiyordu (bkz. lib/feed-warm.ts).
  // Dönem başına bir tur: şimdiki dönem hemen, bir sonraki dönem de değişmesine ~4 dk kala. Dakikalık kontrol ağ isteği yapmaz,
  // yalnızca ısıtılmamış dönem varsa 24 dilimi ister.
  const warmedFeedBuckets = new Set<number>();
  const feedWarmAttempts = new Map<number, number>();
  let feedWarming = false;
  const runFeedWarm = async () => {
    if (feedWarming) return;
    feedWarming = true;
    try {
      const { bucketsToWarm, warmFeedSlots, feedWarmBaseUrl } = await import("@/lib/feed-warm");
      const { feedBucket } = await import("@/lib/car-mix");
      const baseUrl = feedWarmBaseUrl();
      for (const bucket of bucketsToWarm()) {
        // Site erişilemiyorsa (hiç dilim ısınmadıysa) dakikada bir değil 5 dakikada bir denenir.
        if (warmedFeedBuckets.has(bucket) || Date.now() - (feedWarmAttempts.get(bucket) ?? 0) < 5 * 60_000) continue;
        feedWarmAttempts.set(bucket, Date.now());
        const res = await warmFeedSlots(baseUrl, bucket);
        if (res.ok > 0) warmedFeedBuckets.add(bucket);
        log(`🔥 [ISITMA] Keşfet dönemi ${bucket}: ${res.ok}/${res.ok + res.failed} dilim CDN'e konuldu.`);
      }
      const oldest = feedBucket() - 1;
      for (const bucket of [...warmedFeedBuckets]) if (bucket < oldest) warmedFeedBuckets.delete(bucket);
      for (const bucket of [...feedWarmAttempts.keys()]) if (bucket < oldest) feedWarmAttempts.delete(bucket);
    } catch (err: unknown) {
      console.warn(`[ISITMA] ${(err as Error)?.message || err}`);
    } finally {
      feedWarming = false;
    }
  };
  setTimeout(() => void runFeedWarm(), 45 * 1000);
  setInterval(() => void runFeedWarm(), 60 * 1000);

  setProgressHook((stage, current, total) => {
    touch();
    const pct = total > 0 ? Math.round((current / total) * 100) : 0;
    currentPhase = `⚡ [${stage}] ${current}/${total} (%${pct})`;
  });

  while (true) {
    try {
      if (restartPending) {
        log("🔁 Yeni kodla yeniden başlatılıyor (pm2)...");
        await sendHeartbeat();
        process.exit(1);
      }

      const ctrl = await getDaemonControl();
      if (ctrl.mode) currentMode = ctrl.mode;
      if (ctrl.command === "stop" || ctrl.status === "stopped") {
        isIdle = true;
        currentPhase = "🛑 Durduruldu";
        await sleep(5000);
        continue;
      }

      cycle++;
      isIdle = false;
      touch();
      log(`================ TUR #${cycle} | MOD: ${currentMode} ================`);

      // ---------------------------------------------------------------- 1. KEŞİF
      if (currentMode !== "sweep_only") {
        const targets: Array<{ source: DiscoverySource; limit: number }> = [
          { source: "otokoc", limit: 30 },
          { source: "otomerkezi", limit: 30 },
          { source: "vavacars", limit: 30 },
          { source: "otoplus", limit: 25 },
          { source: "carvak", limit: 25 },
          { source: "dod", limit: 20 },
        ];
        const nowMs = Date.now();
        const due = targets.filter((t) => nowMs - (lastDiscoveryAt.get(t.source) ?? 0) >= (DISCOVERY_INTERVAL_MS[t.source] ?? 0));
        if (due.length === 0) {
          const next = targets
            .map((t) => ({ source: t.source, wait: (lastDiscoveryAt.get(t.source) ?? 0) + (DISCOVERY_INTERVAL_MS[t.source] ?? 0) - nowMs }))
            .sort((a, b) => a.wait - b.wait)[0];
          log(`🚗 [KEŞİF] Bu turda sıra yok (sıradaki: ${next.source}, ${Math.max(1, Math.round(next.wait / 60000))} dk sonra).`);
        }
        currentPhase = `🚗 Yeni ilan keşfi (${due.length}/${targets.length} kaynak)`;
        for (const t of due) lastDiscoveryAt.set(t.source, nowMs);
        const results = await Promise.allSettled(
          due.map(async (t) => {
            const res = await runScrapeJob({ source: t.source, query: "otomobil", limit: t.limit, pageOffset: 1 });
            await recordHourlyMetric({
              source: t.source,
              scanned: res.sources?.[0]?.fetched || res.inserted + res.updated + (res.unchanged || 0),
              inserted: res.inserted,
              updated: res.updated,
              deleted: 0,
            });
            return { ...t, res };
          })
        );
        touch();
        const parts = results.map((r, i) =>
          r.status === "fulfilled"
            ? `${due[i].source} +${r.value.res.inserted}/${r.value.res.updated}g`
            : `${due[i].source} HATA: ${(r.reason as Error)?.message?.slice(0, 60)}`
        );
        if (parts.length > 0) log(`🚗 [KEŞİF] ${parts.join(" | ")}`);
      }

      // Eski kodla eklenmiş ilanlar "Keşfet" akışından dışlanmasın (Car.rand eksikse yaz).
      const randFixed = await backfillMissingRand().catch(() => 0);
      if (randFixed > 0) log(`🎲 [AKIŞ] ${randFixed} ilana rastgele akış değeri yazıldı.`);

      // İlan detayındaki km başına yakıt maliyeti için pompa fiyatları (saatte bir kontrol edilir).
      const fuel = await getFuelPrices(FUEL_PRICE_DAEMON_MAX_AGE_MS).catch(() => null);
      if (fuel && Date.now() - new Date(fuel.fetchedAt).getTime() < 60_000) {
        log(`⛽ [YAKIT] Fiyatlar güncellendi (${fuel.source}): benzin ${fuel.average.benzin} ₺, motorin ${fuel.average.dizel} ₺, LPG ${fuel.average.lpg} ₺`);
      }

      // ------------------------------------------------- 1b. DETAY TAMAMLAMA
      // Otokoç/Otoplus: ilan sayfasından galeri, tramer, boya ve teknik bilgi (her turda küçük parti).
      if (currentMode !== "sweep_only") {
        currentPhase = "🖼️ İlan detayları tamamlanıyor";
        await runDetailBackfill(DETAIL_BATCH, { log: logAndTouch });
      }

      // -------------------------------------------------------------- 2. SENKRON
      if (currentMode !== "new_only") {
        const due = await pickDueReconcileSource();
        if (due) {
          currentPhase = `🔎 ${due.toUpperCase()} tam envanter senkronu`;
          const r = await reconcileSource(due, { log: logAndTouch });
          await recordHourlyMetric({
            source: due,
            scanned: r.seen,
            inserted: r.inserted,
            updated: r.updated,
            deleted: r.archived,
          });
        }

        // ------------------------------------------------------------ 3. SİTEMAP
        if (await isSitemapSyncDue()) {
          currentPhase = "🗺️ Arabam sitemap senkronu";
          await syncArabamSitemap({ log: logAndTouch });
        }

        // ------------------------------------------------------ 4. ARABAM DETAY
        if (!EXCLUDE_ARABAM) {
          // Yeni ilanlar: sitemap kuyruğundan (kategori sayfası gezmek robots.txt'e aykırıydı).
          currentPhase = "🆕 Arabam yeni ilanlar (sitemap kuyruğu)";
          const found = await runSitemapDiscovery(DISCOVERY_BATCH);
          if (found.picked > 0) log(`🆕 [ARABAM] ${found.message}`);
          await recordHourlyMetric({ source: "arabam", scanned: found.picked, inserted: found.inserted, updated: 0, deleted: 0 });

          currentPhase = `📊 Arabam detay taraması (${ARABAM_REFRESH_BATCH} ilan)`;
          const res = await runPriceRefresh(ARABAM_REFRESH_BATCH);
          log(`📊 [ARABAM] ${res.message}`);
          await recordHourlyMetric({
            source: "arabam",
            scanned: res.sources?.[0]?.fetched || 0,
            inserted: 0,
            updated: res.updated,
            deleted: res.deleted || 0,
          });
        }
      }

      const rest = REST_SECONDS[currentMode];
      isIdle = true;
      currentPhase = `☕ Dinleniyor (~${Math.round(rest / 60)} dk, sıradaki: Tur #${cycle + 1})`;
      await sendHeartbeat("idle");
      for (let waited = 0; waited < rest && !restartPending; waited += 5) await sleep(5000);
    } catch (cycleError: unknown) {
      touch();
      log(`⚠️ [TUR HATASI] Tur #${cycle}: ${(cycleError as Error)?.message || cycleError}`);
      await sleep(15000);
    }
  }
}

process.on("unhandledRejection", (reason) => {
  log(`⚠️ [UNHANDLED REJECTION] ${reason instanceof Error ? reason.stack || reason.message : String(reason)}`);
});
process.on("uncaughtException", (err) => {
  log(`⚠️ [UNCAUGHT EXCEPTION] ${err.stack || err.message}`);
});
process.on("SIGTERM", () => {
  log("🛑 [SIGTERM] Kapatma sinyali alındı.");
  process.exit(0);
});
process.on("SIGINT", () => {
  log("🛑 [SIGINT] Ctrl+C ile durduruldu.");
  process.exit(0);
});

main().catch((err) => {
  console.error("🚨 Daemon başlatılamadı:", err);
  // pm2 altında yeniden denensin diye sıfırdan farklı kodla çık.
  process.exit(1);
});
