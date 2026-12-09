/**
 * Sunucu açılışında ağır uçları bir kez kendisi çağırır (önbellek ısıtma) ve bitince örneği "hazır" işaretler.
 *
 * Her yeni sürümde ya da Render sunucuyu yeniden başlattığında bellek önbelleği boş açılır. Render sağlık denetimi
 * `/api/ready` olarak ayarlandığında (bkz. lib/readiness.ts) trafik, aşağıdaki CORE adımları bitene kadar eski örnekte
 * kalır; kullanıcı soğuk örneğe hiç düşmez. Ağır özetler VM motorunun yazdığı kayıtlardan okunur (bkz. lib/snapshot-cache.ts),
 * bu yüzden ısıtma çoğunlukla veritabanı okumasıdır.
 */
const CORE_PATHS = [
  // Ana sayfa: marka/model, şehir, renk, pano ve Keşfet'in ilk dilimi (sayfa çizimi de ısınır).
  "/",
  "/api/analytics/overview",
  // Mobil ana sayfadaki "En çok bakılanlar" şeridi.
  "/api/trending",
  // Değer kaybı: marka/model listesi.
  "/api/analytics/model-breakdown?v=2",
  // Harita: ilçe kümeleri (yakınımdaki ilanlar da bunları kullanır) ve marka/şehir/yakıt seçenekleri.
  "/api/map",
];

/** Hazır işaretinden sonra ısıtılanlar: trafiği bekletmeye değmeyen ama ilk açılışta yavaş kalacak uçlar. */
const REST_PATHS = [
  "/api/analytics/model-breakdown?v=2&brand=Renault&model=Megane",
  // Yakınımdaki ilanlar: en çok ilanı olan üç şehir. İstanbul 50 km çevresindeki komşu illeri de kapsar.
  "/api/nearby?lat=41.01&lng=28.97&radiusKm=50&page=1&pageSize=20&sort=distance",
  "/api/nearby?lat=39.93&lng=32.85&radiusKm=25&page=1&pageSize=20&sort=distance",
  "/api/nearby?lat=38.42&lng=27.14&radiusKm=25&page=1&pageSize=20&sort=distance",
];

const RETRY_DELAY_MS = 1000;
const MAX_ATTEMPTS = 30;
const REQUEST_TIMEOUT_MS = 30_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms).unref?.());

async function warm(base: string, paths: string[]) {
  for (const path of paths) {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const started = Date.now();
        const response = await fetch(base + path, {
          headers: { "user-agent": "otopiyasa-warmup" },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        await response.arrayBuffer();
        const ms = Date.now() - started;
        console.log(`[isitma] ${path} ${response.status} ${ms} ms (surec ${Math.round(process.uptime())}. sn)`);
        // Açılış donmasının ısıtmadaki hangi adımla aynı pencereye düştüğü yönetici ucunda görünsün (bkz. runtime-stats.ts).
        (globalThis as { __otopiyasa_runtime_probe?: { note?: (label: string, ms: number) => void } }).__otopiyasa_runtime_probe?.note?.(`isitma ${path}`, ms);
        break;
      } catch {
        // Sunucu henüz dinlemiyor olabilir: kısa bekleyip yeniden dene.
        if (attempt === MAX_ATTEMPTS) console.warn(`[isitma] ${path} isitilamadi`);
        else await sleep(RETRY_DELAY_MS);
      }
    }
  }
}

export async function register() {
  // Node'a özgü içe aktarım bu bloğun içinde kalmalı: middleware için edge derlemesi de bu dosyayı derliyor (Next belgesindeki kalıp).
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (process.env.NEXT_PHASE === "phase-production-build") return;
    const { markReady } = await import("@/lib/readiness");
    if (process.env.NODE_ENV !== "production") {
      markReady("gelistirme");
      return;
    }
    // Olay döngüsü gecikmesi ve çöp toplama ölçeri (yönetici önbellek ucu): açılıştan itibaren, ısıtma kapalı olsa da.
    const { startRuntimeProbe } = await import("@/lib/runtime-stats");
    startRuntimeProbe();
    const { startIsrPrune } = await import("@/lib/isr-prune");
    startIsrPrune();
    if (process.env.WARMUP_DISABLED === "1") {
      markReady("isitma-kapali");
      return;
    }
    const base = `http://127.0.0.1:${process.env.PORT || 3000}`;
    // register() Next portu açmadan önce çalışır; ilk denemeler bağlantı hatası alıp saniyede bir yeniden dener.
    void (async () => {
      await warm(base, CORE_PATHS);
      markReady("isitma-bitti");
      console.log(`[isitma] hazir (surec ${Math.round(process.uptime())}. sn)`);
      await warm(base, REST_PATHS);
    })();
  }
}
