// ============================================================================
// OtoPiyasa - Arabam Bekçisi (evdeki bilgisayarda arka planda çalışır)
// ============================================================================
// Arabam'ın ilanları Cloudflare yüzünden sunucudan değil, yalnızca Türkiye'deki ev internetinden gerçek
// bir tarayıcıyla doğrulanabiliyor. Bu betik bilgisayar açıkken sürekli çalışır: sıradaki ilanı (önce hiç
// doğrulanmamışlar, sonra en eskiler) ~10 saniyede bir kendi sayfasından kontrol eder. Canlı çıkanın "son
// kontrol" tarihi yenilenir; kaldırılmış olduğu KESİN anlaşılanlar arşive taşınır (karar kuralları ve
// güvenlik freni temizle-olu-ilanlari.bat ile aynı: verify-listing.ts + listing-lifecycle.ts).
//
// Ayrıca ilan sayfası kontrolüne ayrılan sürenin ~0,8'i kadar model liste sayfası gezilir: bir liste sayfası
// bizdeki birkaç ilanın gerçek vites/yakıt/renk/fiyatını tek istekte verir (bkz. arabam-list-sweep.ts).
//
// Cloudflare'a takılmamak için: ilanlar arası ~8 sn (±%25), art arda engelde 15 dk → 30 → 60 → 120 dk mola
// (bkz. arabam-pacing.ts), engel gidince kendiliğinden devam. Tek kopya çalışır (kilit dosyası).
//
//   npx tsx scripts/arabam-bekci.ts                 → sürekli çalış (Görev Zamanlayıcı bunu başlatır)
//   npx tsx scripts/arabam-bekci.ts --tek-tur        → yalnızca bir parti (varsayılan 20 ilan) kontrol edip çık
//   npx tsx scripts/arabam-bekci.ts --adet=10        → parti büyüklüğü
//   ARABAM_BEKCI_ARALIK=15 ...                       → ilanlar arası saniye (varsayılan 10)
// Günlük: logs/arabam-bekci.log
// ============================================================================
import fs from "node:fs";
import path from "node:path";
import child_process from "node:child_process";
import { loadEnv } from "./load-env";
import { manualScrapeHold } from "./bekci-pause.mjs";

loadEnv();

const ROOT = path.resolve(__dirname, "..");
const LOG_DIR = path.join(ROOT, "logs");
const LOG_FILE = path.join(LOG_DIR, "arabam-bekci.log");
const LOCK_FILE = path.join(LOG_DIR, "arabam-bekci.lock");
/** Engel döngüsünde süreç yenilenirken mola bitişi buraya yazılır; yeni kopya o saate kadar bekler (bkz. main). */
const RESUME_FILE = path.join(LOG_DIR, "arabam-bekci.resume.json");
/** Bu kadar molada üst üste engel gelirse süreç yenilenir; yenileme en fazla 3 saatte bir (gerçek IP engelinde döngü olmasın). */
const RESTART_AFTER_BLOCKED_PAUSES = 3;
const RESTART_COOLDOWN_MS = 3 * 60 * 60 * 1000;
const MAX_LOG_BYTES = 2 * 1024 * 1024;

const args = process.argv.slice(2);
const singleRound = args.includes("--tek-tur");
const batchSize = Math.min(Math.max(Number(args.find((a) => a.startsWith("--adet="))?.split("=")[1]) || 20, 1), 100);
const configuredGap = Number(process.env.ARABAM_BEKCI_ARALIK);

/** Yönetim ekranındaki mini konsol için son satırlar (kalp atışıyla veritabanına gider). */
const recentLines: string[] = [];

/** Son ilerleme anı (günlük satırı ya da yeni aşama); bkz. main'deki bekçi köpeği. */
let lastActivityAt = Date.now();

function log(message: string) {
  lastActivityAt = Date.now();
  const line = `[${new Date().toLocaleString("tr-TR")}] ${message}`;
  recentLines.push(line);
  if (recentLines.length > 30) recentLines.shift();
  // Arka planda (Görev Zamanlayıcı) konsol yok; yalnızca günlük dosyasına yazılır.
  if (process.stdout.isTTY) console.log(line);
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > MAX_LOG_BYTES) {
      fs.renameSync(LOG_FILE, `${LOG_FILE}.1`);
    }
    fs.appendFileSync(LOG_FILE, `${line}\n`);
  } catch {
    // günlük yazılamazsa çalışmayı bozma
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isProcessAlive(pid: number): boolean {
  try {
    if (process.platform === "win32") {
      const stdout = child_process.execSync(`tasklist /FI "PID eq ${pid}" /FO CSV /NH`, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
      const lower = stdout.toLowerCase();
      return lower.includes('"node.exe"') || lower.includes('"node"');
    }
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Aynı anda iki kopya çalışmasın: ikisi de Arabam'a istek atar ve hız sınırını katlar. */
function acquireLock(): boolean {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  try {
    const existing = JSON.parse(fs.readFileSync(LOCK_FILE, "utf8")) as { pid?: number };
    if (existing.pid && existing.pid !== process.pid && isProcessAlive(existing.pid)) return false;
  } catch {
    // kilit yok ya da bozuk: devral
  }
  fs.writeFileSync(LOCK_FILE, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
  return true;
}

interface ResumeState {
  notBefore: string;
  gapSeconds: number;
  pauseMinutes: number;
  restartedAt: string;
}

function readResume(): ResumeState | null {
  try {
    const value = JSON.parse(fs.readFileSync(RESUME_FILE, "utf8")) as ResumeState;
    fs.unlinkSync(RESUME_FILE);
    return value && typeof value.notBefore === "string" ? value : null;
  } catch {
    return null;
  }
}

/** Tarayıcı ortamı: aynı ağda ayrı süreç geçerken bekçi engelleniyorsa farkın nerede olduğunu gösterir (proxy değerleri yazılmaz). */
async function browserEnvironmentLine(): Promise<string> {
  const bits = [`node ${process.version}`];
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "node_modules", "playwright", "package.json"), "utf8")) as { version?: string };
    bits.push(`playwright ${pkg.version}`);
    const { chromium } = await import("playwright");
    bits.push(`chromium ${chromium.executablePath()}`);
  } catch (err) {
    bits.push(`playwright okunamadı (${err instanceof Error ? err.message.split(/\r?\n/)[0] : err})`);
  }
  const envNames = ["PLAYWRIGHT_BROWSERS_PATH", "PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "NODE_OPTIONS", "DISABLE_PLAYWRIGHT"];
  const set = envNames.filter((name) => process.env[name] || process.env[name.toLowerCase()]);
  bits.push(`ortam değişkeni: ${set.length ? set.join(", ") : "yok"}`);
  return bits.join(" | ");
}

/** Bekçinin çalıştırdığı kod bu yollarda; bunlardan birini değiştiren yeni commit gelince süreç kendini yeniler. */
const CODE_PATHS = ["scripts/", "src/lib/", "src/models/", "package.json"];

function gitHead(): string | null {
  try {
    return child_process.execSync("git rev-parse HEAD", { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null;
  } catch {
    return null;
  }
}

/**
 * Bekçi günlerce açık kalıyor ve kodunu yalnızca başlarken okuyor: düzeltmeler elle yeniden başlatılana kadar devreye
 * girmiyordu (5 Ara 2026: "Kaynakta kontrol et" kuyruğu eski kopya yüzünden işlenmedi). Yeni commit bekçinin kodunu
 * değiştirdiyse yeni sürümün kısa adını döndürür.
 */
function codeUpdatedSince(startHead: string | null, seen: { head: string | null }): string | null {
  if (!startHead) return null;
  const head = gitHead();
  if (!head || head === seen.head) return null;
  seen.head = head;
  try {
    const files = child_process
      .execSync(`git diff --name-only ${startHead} ${head}`, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
      .split(/\s+/)
      .filter(Boolean);
    return files.some((file) => CODE_PATHS.some((prefix) => file.startsWith(prefix))) ? head.slice(0, 7) : null;
  } catch {
    return null;
  }
}

function releaseLock() {
  try {
    const existing = JSON.parse(fs.readFileSync(LOCK_FILE, "utf8")) as { pid?: number };
    if (existing.pid === process.pid) fs.unlinkSync(LOCK_FILE);
  } catch {
    // zaten yok
  }
}

async function main() {
  if (!acquireLock()) {
    log("Arabam bekçisi zaten çalışıyor, bu kopya kapanıyor.");
    // 2 = başka kopya çalışıyor: başlatıcı (arabam-bekci-gizli.vbs) yeniden denemeyi bırakır.
    process.exit(2);
  }
  const { connectDB } = await import("@/lib/mongodb");
  const { Car } = await import("@/models/Car");
  const { recordWatcherBatch, recordWatcherDiscovery, recordWatcherListSweep, updateWatcherState, WATCHER_VERIFY_CAPABILITY } = await import("@/models/HomeWatcher");
  const os = await import("node:os");

  // Yönetim ekranı için kalp atışı: durum, ne yaptığı, son satırlar. Dakikada bir ve her olayda yazılır.
  const startedAt = new Date();
  let beat: { status: "running" | "paused" | "stopped"; phase: string; gapSeconds: number; pausedUntil: Date | null } = {
    status: "running",
    phase: "Başlıyor",
    gapSeconds: 0,
    pausedUntil: null,
  };
  const heartbeat = (extra: { lastBatchAt?: Date } = {}) =>
    connectDB()
      .then(() =>
        updateWatcherState({
          host: os.hostname(),
          startedAt,
          recentLogs: recentLines,
          capabilities: [WATCHER_VERIFY_CAPABILITY],
          ...beat,
          ...extra,
        })
      )
      .catch(() => {});
  const setBeat = (status: "running" | "paused", phase: string, gapSeconds: number, pausedUntil: Date | null = null, extra: { lastBatchAt?: Date } = {}) => {
    lastActivityAt = Date.now();
    beat = { status, phase, gapSeconds, pausedUntil };
    return heartbeat(extra);
  };
  const quit = () => {
    releaseLock();
    beat = { ...beat, status: "stopped", phase: "Kapatıldı" };
    // Çıkmadan önce "durdu" yazmayı dene (en fazla 2 sn bekle).
    Promise.race([heartbeat(), sleep(2000)]).finally(() => process.exit(0));
  };
  process.on("SIGINT", quit);
  process.on("SIGTERM", quit);
  process.on("exit", releaseLock);
  const { sweepAndCleanDeadListings, setArabamPageGap } = await import("@/lib/scraper/verify-listing");
  const { closeSharedBrowser } = await import("@/lib/scraper/browser-scrape");
  const { planNextStep, ChangeWindow, discoveryShare, DISCOVERY_SHARE, getArabamPacingConfig, listShare, LIST_BUDGET } = await import("@/lib/scraper/arabam-pacing");
  const { runSitemapDiscovery } = await import("@/lib/scraper/arabam-discovery");
  const { isSitemapSyncDue, syncArabamSitemap } = await import("@/lib/scraper/arabam-sitemap");
  const { SleepMeter } = await import("@/lib/scraper/sleep-meter");
  const { runListSweepStep } = await import("@/lib/scraper/arabam-list-sweep");
  // Bilgisayar uykuya girdiğinde geçen süre "çalışma süresi"ne yazılmasın (bkz. sleep-meter.ts).
  const sleepMeter = new SleepMeter();
  sleepMeter.start();

  const initialPacing = getArabamPacingConfig();
  const baseGap = Number.isFinite(configuredGap) && configuredGap >= 3 ? configuredGap : initialPacing.baseGapSeconds;
  // Tur başına üst sınırlar: biriken pay bir turda en fazla bu kadar süre harcatır (kullanıcının açtığı ilanlar beklemesin).
  const maxDiscoveryCreditMs = 5 * 60_000;
  const MAX_DISCOVERY_PAGES = 15;
  const maxListCreditMs = 15 * 60_000;
  let state = { gapSeconds: baseGap, pauseMinutes: 0 };
  let rounds = 0;
  let todayChecked = 0;
  let todayArchived = 0;
  let sessionInserted = 0;
  let discoveryCreditMs = 0;
  let listCreditMs = 0;
  // Keşif payı kontrolün verimine göre ayarlanır: kontrol edilen ilanlar neredeyse hiç değişmiyorsa zaman yeni ilan çekmeye kayar.
  const changeWindow = new ChangeWindow();
  let loggedShare: number = DISCOVERY_SHARE.min;
  // Liste taramasının payı son liste sayfalarının verimine göre (istek başına bulunan ve kontrol bekleyen ilan).
  const listYield = new ChangeWindow(60, 12);
  let loggedListShare: number = LIST_BUDGET.defaultShare;
  let roundDiscovery = 0;
  let sessionListMatched = 0;
  let sessionListCorrected = 0;
  let listIdleLogged = false;
  let manualLogged = false;
  let day = new Date().toDateString();

  log(`Arabam bekçisi başladı (parti ${batchSize} ilan, ${initialPacing.isWeekend ? "hafta sonu 10-14" : "hafta içi 8-11.5"} sn dinamik aralık).`);
  await setBeat("running", "Başladı", baseGap);
  log(`  tarayıcı ortamı: ${await browserEnvironmentLine()}`);
  const startHead = gitHead();
  const seenHead = { head: startHead };
  log(`  sürüm: ${startHead ? startHead.slice(0, 7) : "git okunamadı (yeni sürümde kendini yenileme kapalı)"}`);
  // Uzun beklemelerde (engel molası, sırada ilan yok) de "yaşıyorum" sinyali gitsin.
  const timer = setInterval(() => void heartbeat(), 60 * 1000);
  timer.unref();

  // BEKÇİ KÖPEĞİ: zaman aşımı olmayan bir tarayıcı çağrısı takılırsa (ör. paketler çalışırken güncellendi) döngü
  // sonsuza dek bekliyordu; kalp atışı sürdüğü için yönetim ekranı da "çalışıyor" gösteriyordu. 20 dk hiçbir adım
  // tamamlanmazsa süreç kapanır, başlatıcı (arabam-bekci-gizli.vbs) 1 dk sonra temiz bir kopya açar. Planlı molalar
  // ve bilgisayarın uykuda geçirdiği süre sayılmaz.
  const STALL_MS = 20 * 60 * 1000;
  let quietUntil = 0;
  let seenActivity = lastActivityAt;
  let sleepAtActivity = sleepMeter.total();
  const watchdog = setInterval(() => {
    if (lastActivityAt !== seenActivity) {
      seenActivity = lastActivityAt;
      sleepAtActivity = sleepMeter.total();
    }
    const stalled = Date.now() - Math.max(lastActivityAt, quietUntil) - (sleepMeter.total() - sleepAtActivity);
    if (stalled < STALL_MS) return;
    log(`Bekçi ${Math.round(stalled / 60_000)} dk hiçbir adımı tamamlayamadı (tarayıcı takılmış olabilir); kapanıp yeniden başlayacak.`);
    clearInterval(watchdog);
    releaseLock();
    beat = { ...beat, status: "stopped", phase: "Takıldı, yeniden başlatılıyor" };
    // 1 = hata: başlatıcı yeniden dener (2 olsaydı "başka kopya var" sayıp bırakırdı).
    Promise.race([heartbeat(), sleep(3000)]).finally(() => process.exit(1));
  }, 60 * 1000);
  watchdog.unref();

  // YÖNETİCİ İSTEKLERİ: ilan sayfasındaki "Kaynakta kontrol et" kuyruğa yazılır (web sunucusu yurtdışında, Arabam'ı açamıyor).
  // Toplu kontrolün partisi dakikalar sürdüğü için istek ayrı bir döngüde 3 sn'de bir alınır; molada da cevap verilir
  // (tek sayfa engeli uzatmaz, yöneticiye de "engel var" bilgisi hemen döner).
  const { claimVerifyRequest, runVerifyRequest, verifyOutcomeLabel } = await import("@/lib/scraper/verify-request");
  let requestBusy = false;
  const requestTimer = setInterval(async () => {
    if (requestBusy) return;
    requestBusy = true;
    let handledRequest = false;
    try {
      await connectDB();
      for (let i = 0; i < 3; i++) {
        const request = await claimVerifyRequest();
        if (!request) break;
        const started = Date.now();
        const { title, result } = await runVerifyRequest(request);
        log(`  yönetici isteği: ${title.slice(0, 60)} → ${verifyOutcomeLabel(result)} (${((Date.now() - started) / 1000).toFixed(1)} sn)`);
        handledRequest = true;
      }
      // Molada açılan tarayıcı molanın sonuna kadar boşuna bellek tutmasın.
      if (handledRequest && Date.now() < quietUntil) await closeSharedBrowser().catch(() => {});
    } catch (err) {
      log(`  yönetici isteği işlenemedi: ${err instanceof Error ? err.message : err}`);
    } finally {
      requestBusy = false;
    }
  }, 3000);
  requestTimer.unref();

  // Önceki kopya engel döngüsü yüzünden kendini yeniledi mi? Molası bitmeden Arabam'a gidilmez ("ısrar edilmez").
  let blockedPauses = 0;
  let lastRestartAt = 0;
  const resume = readResume();
  if (resume) {
    lastRestartAt = Date.parse(resume.restartedAt) || Date.now();
    state = { gapSeconds: resume.gapSeconds || state.gapSeconds, pauseMinutes: resume.pauseMinutes || 0 };
    const until = new Date(resume.notBefore);
    const wait = until.getTime() - Date.now();
    if (wait > 0) {
      const untilText = until.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
      log(`Süreç engel döngüsü yüzünden yenilendi; önceki molanın bitişi (${untilText}) bekleniyor.`);
      await setBeat("paused", `Engel molası sürüyor (${untilText}'e kadar, süreç yenilendi)`, state.gapSeconds, until);
      quietUntil = until.getTime();
      await sleep(wait);
    }
  }

  for (;;) {
    try {
      // Elle tarama (scrape.bat) sürerken bekleriz: ikisi aynı ev internetinden Arabam'a gidip Cloudflare'a çift
      // hızla istek atmasın. Tarama bitince (ya da kapanınca) kendiliğinden devam ederiz.
      const manual = manualScrapeHold();
      if (manual) {
        await closeSharedBrowser().catch(() => {});
        await setBeat("paused", `Elle tarama sürüyor (${manual}); bitince bekçi kendiliğinden devam eder`, state.gapSeconds);
        if (!manualLogged) log(`Elle tarama başladı (${manual}); bekçi bitene kadar bekliyor.`);
        manualLogged = true;
        await sleep(20_000);
        continue;
      }
      if (manualLogged) {
        log("Elle tarama bitti, bekçi devam ediyor.");
        manualLogged = false;
      }
      const update = singleRound ? null : codeUpdatedSince(startHead, seenHead);
      if (update) {
        log(`Yeni sürüm (${update}) bekçinin kodunu değiştirdi; süreç yenileniyor, 1 dk sonra yeni sürümle devam edecek.`);
        while (requestBusy) await sleep(500);
        await closeSharedBrowser().catch(() => {});
        clearInterval(watchdog);
        clearInterval(requestTimer);
        releaseLock();
        beat = { ...beat, status: "running", phase: `Yeni sürüme (${update}) geçiliyor` };
        await Promise.race([heartbeat(), sleep(3000)]);
        // 1: başlatıcı (arabam-bekci-gizli.vbs) 1 dk sonra yeni kodla başlatır.
        process.exit(1);
      }
      await connectDB();
      if (day !== new Date().toDateString()) {
        day = new Date().toDateString();
        todayChecked = 0;
        todayArchived = 0;
      }

      // Aralık ±%25 oynar: sabit ritim bot izi bırakır.
      const pacing = getArabamPacingConfig();
      const currentBase = Number.isFinite(configuredGap) && configuredGap >= 3 ? configuredGap : pacing.baseGapSeconds;
      setArabamPageGap(pacing.minMs, pacing.spreadMs);
      await setBeat(
        "running",
        `Doğrulanıyor (${batchSize} ilanlık parti, ${pacing.isWeekend ? "hafta sonu 10-14" : "hafta içi 8-11.5"} sn dinamik)`,
        state.gapSeconds
      );
      const batchStarted = Date.now();
      const sleptBefore = sleepMeter.total();
      const res = await sweepAndCleanDeadListings({
        source: "arabam",
        limit: batchSize,
        concurrency: 1,
        maxDurationMs: 10 * 60 * 1000,
      });
      rounds++;
      const sleptMs = sleepMeter.total() - sleptBefore;
      const batchActiveMs = Math.max(0, Date.now() - batchStarted - sleptMs);
      if (sleptMs > 60_000) log(`  bilgisayar bu partide ~${Math.round(sleptMs / 60_000)} dk uykuda kaldı; süre çalışma süresine katılmadı.`);
      todayChecked += res.checked;
      todayArchived += res.archived;
      changeWindow.add(res.checked, res.archived + res.updated);
      const share = discoveryShare(changeWindow.rate());
      if (Math.abs(share - loggedShare) >= 0.05) {
        const rate = changeWindow.rate();
        log(`Keşif payı %${Math.round(share * 100)} oldu (son kontrollerde değişen ilan oranı %${rate === null ? "?" : (rate * 100).toFixed(1)}).`);
        loggedShare = share;
      }

      const blocked = res.details.filter((d) => d.status === "blocked").length;
      const plan = planNextStep(
        state,
        {
          checked: res.checked,
          blocked,
          errors: res.errors - blocked,
          paused: res.pausedSources.includes("arabam"),
        },
        currentBase
      );

      if (res.checked > 0) {
        const unverified = rounds % 5 === 1
          ? await Car.countDocuments({ sourceSite: "arabam", status: "active", lastVerifiedAt: { $exists: false } }).catch(() => -1)
          : -1;
        const lm = res.listMissing;
        log(
          `${res.checked} ilan: ${res.active} canlı, ${res.archived} arşive, ${res.errors} belirsiz (${blocked} engel) | ` +
            `bugün ${todayChecked} kontrol, ${todayArchived} arşiv | aralık ~${pacing.minSec}-${pacing.maxSec} sn (${pacing.isWeekend ? "hafta sonu" : "hafta içi"})` +
            (lm.checked ? ` | listede görünmeyen ${lm.checked} ilandan ${lm.archived} arşiv, ${lm.alive} canlı` : "") +
            (unverified >= 0 ? ` | hiç doğrulanmamış kalan: ${unverified.toLocaleString("tr-TR")}` : "")
        );
      }
      for (const b of res.breaker) log(`  güvenlik freni: ${b}`);
      if (plan.reason === "blocked-pause") log(`  Arabam engel verdi, ${plan.sleepMinutes} dk mola (ısrar edilmez).`);
      else if (plan.reason === "errors") log(`  parti çoğunlukla hata verdi (internet/tarayıcı?), ${plan.sleepMinutes} dk bekleniyor.`);
      else if (plan.reason === "idle") log(`  sırada kontrol edilecek ilan yok (hepsi yakın zamanda denendi), ${plan.sleepMinutes} dk bekleniyor.`);
      else if (plan.reason === "slow-down") log(`  engel görüldü, aralık ${plan.gapSeconds} sn'ye uzatıldı.`);

      state = { gapSeconds: plan.gapSeconds, pauseMinutes: plan.pauseMinutes };

      // İlan sonuçları kendi yanıt saatine, parti/engel özeti tamamlandığı saate yazılır.
      if (res.checked > 0 || plan.reason === "blocked-pause") {
        await recordWatcherBatch(
          {
            checked: res.checked,
            alive: res.active,
            archived: res.archived,
            updated: res.updated,
            blocked,
            uncertain: Math.max(0, res.errors - blocked),
            pauseMinutes: plan.reason === "blocked-pause" ? plan.sleepMinutes : 0,
            activeSeconds: batchActiveMs / 1000,
            startedAt: new Date(batchStarted),
            listMissing: res.listMissing,
            events: res.details.map((detail) => ({
              checkedAt: detail.checkedAt,
              status: detail.status as "active" | "archived" | "gone" | "redirected" | "blocked" | "error",
              archivedAt: detail.archivedAt,
              updatedAt: detail.updatedAt,
              updated: detail.updated,
            })),
          },
          new Date()
        );
      }
      if (singleRound) break;

      // Ayırılan aktif süre: keşif, kontrolün (ilan + liste sayfaları) toplam süresine göre taban %20 (kontrol verimsizleşirse
      // %50'ye kadar); liste taraması ilan sayfası süresinin 0,3-2,5 katı, liste sayfalarının son verimine göre. Hepsi aynı
      // kapı ve aralığı kullanır. Bilgisayarın kapalı/uykuda olduğu ve Cloudflare molası verilen zaman bütçeye girmez.
      const currentListShare = listShare(listYield.rate());
      if (Math.abs(currentListShare - loggedListShare) >= 0.3) {
        const y = listYield.rate();
        log(`Liste payı ilan sayfası süresinin ${currentListShare.toFixed(1)} katı oldu (son liste sayfalarında istek başına ${y === null ? "?" : y.toFixed(1)} kontrol bekleyen ilan).`);
        loggedListShare = currentListShare;
      }
      if (res.checked > 0) {
        discoveryCreditMs = Math.min(
          maxDiscoveryCreditMs,
          discoveryCreditMs + (batchActiveMs * share) / (1 - share)
        );
        listCreditMs = Math.min(maxListCreditMs, listCreditMs + batchActiveMs * currentListShare);
      }
      roundDiscovery = 0;
      const safeToDiscover = blocked === 0 && res.errors === 0 && (plan.sleepMinutes === 0 || plan.reason === "idle");
      if (safeToDiscover && discoveryCreditMs >= state.gapSeconds * 1000) {
        if (await isSitemapSyncDue()) {
          await setBeat("running", "Yeni ilan adayları için sitemap yenileniyor", state.gapSeconds);
          const sitemap = await syncArabamSitemap({ log });
          if (sitemap.status !== "ok") log(`Sitemap aday listesi yenilenemedi: ${sitemap.message}`);
        }

        let discoveredPages = 0;
        while (discoveryCreditMs >= state.gapSeconds * 1000 && discoveredPages < MAX_DISCOVERY_PAGES) {
          await setBeat("running", "Yeni ilan detayı güvenli aralıkla çekiliyor", state.gapSeconds);
          const discoveryStarted = Date.now();
          const found = await runSitemapDiscovery(1, { safeForWatcher: true });
          const discoveryDuration = Math.max(1, Date.now() - discoveryStarted);
          discoveryCreditMs = Math.max(0, discoveryCreditMs - discoveryDuration);

          if (found.blocked) {
            const slower = planNextStep(state, { checked: 1, blocked: 1, errors: 0, paused: false });
            state = { gapSeconds: slower.gapSeconds, pauseMinutes: slower.pauseMinutes };
            log(`${found.message} Yeni istek aralığı ${state.gapSeconds} sn oldu.`);
            await setBeat("running", "Yeni ilan çekiminde engel görüldü; hız azaltıldı", state.gapSeconds);
            break;
          }
          if (found.failed) {
            log(found.message);
            break;
          }
          if (found.picked === 0) {
            if (found.message !== "Keşif kuyruğu boş.") log(found.message);
            break;
          }

          discoveredPages += found.picked;
          roundDiscovery += found.picked;
          sessionInserted += found.inserted;
          await recordWatcherDiscovery(found.inserted);
          log(`${found.message} | bu çalıştırmada ${sessionInserted} yeni ilan eklendi.`);
        }
      }

      let roundListRequests = 0;
      if (safeToDiscover && listCreditMs >= state.gapSeconds * 1000) {
        let requests = 0;
        let matched = 0;
        let needed = 0;
        let corrected = 0;
        let missingMarked = 0;
        let missingSeen = 0;
        const listStarted = Date.now();
        const listSleptBefore = sleepMeter.total();
        while (listCreditMs >= state.gapSeconds * 1000 && requests < LIST_BUDGET.maxRequestsPerRound) {
          await setBeat("running", "Model liste sayfaları taranıyor (canlılık/vites/fiyat doğrulama)", state.gapSeconds);
          const stepStarted = Date.now();
          const step = await runListSweepStep();
          listCreditMs = Math.max(0, listCreditMs - Math.max(1, Date.now() - stepStarted));
          requests += step.requests;
          if (!step.picked) {
            // Verimli aile kalmadıysa süre ilan sayfası kontrolüne kalır.
            listCreditMs = 0;
            if (!listIdleLogged) log(step.message);
            listIdleLogged = true;
            break;
          }
          listIdleLogged = false;
          matched += step.matched;
          needed += step.needed;
          corrected += step.corrected;
          missingMarked += step.missingMarked;
          missingSeen += step.missingSeen;
          if (step.blocked) {
            const slower = planNextStep(state, { checked: 1, blocked: 1, errors: 0, paused: false });
            state = { gapSeconds: slower.gapSeconds, pauseMinutes: slower.pauseMinutes };
            log(`${step.message} Yeni istek aralığı ${state.gapSeconds} sn oldu.`);
            break;
          }
          log(step.message);
          if (step.failed) break;
        }
        if (requests > 0) {
          roundListRequests = requests;
          sessionListMatched += matched;
          sessionListCorrected += corrected;
          listYield.add(requests, needed);
          // Liste süresi de kontrol süresidir: keşif payı ona göre de birikir (yoksa liste payı büyüdükçe keşif payı fiilen küçülürdü).
          const listActiveMs = Math.max(0, Date.now() - listStarted - (sleepMeter.total() - listSleptBefore));
          discoveryCreditMs = Math.min(maxDiscoveryCreditMs, discoveryCreditMs + (listActiveMs * share) / (1 - share));
          await recordWatcherListSweep(requests, matched, corrected, new Date(), { needed, missingMarked, missingSeen });
          log(
            `  liste taraması: ${requests} sayfa, ${matched} ilan doğrulandı (${needed} kontrol bekliyordu, ${corrected} vites düzeltildi)` +
              (missingMarked ? `, ${missingMarked} ilan listede görünmedi (öne alındı)` : "") +
              ` | bu çalıştırmada ${sessionListMatched} ilan, ${sessionListCorrected} düzeltme`
          );
        }
      }
      if (res.checked > 0 || roundListRequests > 0 || roundDiscovery > 0) {
        log(`  tur dağılımı (istek): ilan sayfası ${res.checked} · liste ${roundListRequests} · yeni ilan ${roundDiscovery}`);
      }

      // Tarayıcı günlerce açık kalınca şişer: ~2.000 sayfada bir yenilenir.
      if (rounds % 100 === 0) await closeSharedBrowser();
      if (plan.reason === "blocked-pause") blockedPauses++;
      else if (res.checked > 0 && blocked === 0) blockedPauses = 0;
      // 5 Ara 2026: bekçi 12:13'ten itibaren her molada yeni tarayıcı açmasına rağmen engellendi, aynı bilgisayarda ayrı bir
      // süreçte açılan aynı sayfalar ise geçti. Engel sürece bağlı kalabiliyor: art arda molada süreç kendini kapatır,
      // başlatıcı 1 dk sonra temiz kopya açar, yeni kopya molanın bitişini bekler (dosyada).
      if (plan.reason === "blocked-pause" && blockedPauses >= RESTART_AFTER_BLOCKED_PAUSES && Date.now() - lastRestartAt > RESTART_COOLDOWN_MS) {
        const until = new Date(Date.now() + plan.sleepMinutes * 60 * 1000);
        const untilText = until.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
        const next: ResumeState = { notBefore: until.toISOString(), gapSeconds: state.gapSeconds, pauseMinutes: state.pauseMinutes, restartedAt: new Date().toISOString() };
        fs.writeFileSync(RESUME_FILE, JSON.stringify(next));
        log(`  ${blockedPauses} molada üst üste engel: süreç yenileniyor, temiz kopya ${untilText}'de devam edecek.`);
        await closeSharedBrowser().catch(() => {});
        clearInterval(watchdog);
        releaseLock();
        beat = { ...beat, status: "paused", phase: `Engel döngüsü: süreç yenileniyor (${untilText}'de devam)`, pausedUntil: until };
        await Promise.race([heartbeat(), sleep(3000)]);
        // 1 = hata: başlatıcı (arabam-bekci-gizli.vbs) 1 dk sonra yeniden başlatır.
        process.exit(1);
      }
      if (plan.sleepMinutes > 0) {
        // Molada tarayıcı boşuna bellek tutmasın; yönetici isteği sürüyorsa onun bitmesi beklenir (yarıda kesilmesin).
        while (requestBusy) await sleep(500);
        await closeSharedBrowser();
        const until = new Date(Date.now() + plan.sleepMinutes * 60 * 1000);
        const untilText = until.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
        const reasonText =
          plan.reason === "blocked-pause"
            ? `Cloudflare engel verdi: ${plan.sleepMinutes} dk mola (${untilText}'e kadar)`
            : plan.reason === "errors"
              ? `İnternet ya da tarayıcı sorunu: ${plan.sleepMinutes} dk bekleniyor (${untilText}'e kadar)`
              : `Sırada kontrol edilecek ilan yok: ${plan.sleepMinutes} dk bekleniyor (${untilText}'e kadar)`;
        await setBeat(plan.reason === "blocked-pause" ? "paused" : "running", reasonText, plan.gapSeconds, plan.reason === "blocked-pause" ? until : null, {
          lastBatchAt: new Date(),
        });
        quietUntil = until.getTime();
        await sleep(plan.sleepMinutes * 60 * 1000);
      } else {
        await heartbeat({ lastBatchAt: new Date() });
      }
    } catch (err) {
      log(`Beklenmeyen hata: ${err instanceof Error ? err.message : err} (5 dk sonra yeniden denenecek)`);
      if (singleRound) break;
      await closeSharedBrowser().catch(() => {});
      quietUntil = Date.now() + 5 * 60 * 1000;
      await sleep(5 * 60 * 1000);
    }
  }

  clearInterval(timer);
  await closeSharedBrowser();
  beat = { ...beat, status: "stopped", phase: "Tek tur bitti" };
  await heartbeat();
  const { default: mongoose } = await import("mongoose");
  await mongoose.disconnect().catch(() => {});
  releaseLock();
  log(`Tek tur bitti: ${todayChecked} ilan kontrol edildi.`);
  process.exit(0);
}

main().catch((err) => {
  log(`Kritik hata: ${err instanceof Error ? err.stack || err.message : err}`);
  releaseLock();
  process.exit(1);
});
