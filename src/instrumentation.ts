/**
 * Sunucu açılışında ağır uçları bir kez kendisi çağırır (önbellek ısıtma).
 *
 * Her yeni sürümde ya da Render sunucuyu yeniden başlattığında bellek önbelleği boş açılır. İlk gelen kullanıcı hem
 * veritabanı bağlantısını (yerelde ~3,5 sn) hem de analiz hesaplarını beklerdi: mobilde Analiz ve Değer Kaybı sekmeleri
 * 3-5 sn boş dönüyordu, Yakınımdaki ilanlar İstanbul'da ~8 sn bekletiyordu. Burada sunucu ayağa kalkınca aynı adresler
 * sırayla istenir; sonuçlar route'ların kendi önbellek anahtarlarına yazılır (web ve mobil aynı adresleri kullanır).
 */
const WARM_PATHS = [
  "/api/analytics/overview",
  // Mobil ana sayfadaki "En çok bakılanlar" şeridi (yeniden başlatma sonrası ilk istek canlıda 1,5 sn).
  "/api/trending",
  // Değer kaybı: marka/model listesi ve iki istemcinin de varsayılan seçimi (Renault Megane, tüm hasar ve km).
  "/api/analytics/model-breakdown?v=2",
  "/api/analytics/model-breakdown?v=2&brand=Renault&model=Megane",
  // Harita: ilçe kümeleri (yakınımdaki ilanlar da bunları kullanır) ve marka/şehir/yakıt seçenekleri (canlıda soğuk ~4,4 sn).
  "/api/map",
  // Yakınımdaki ilanlar: şehir başına ilan yerleşimi ilk istekte hesaplanır (canlıda İstanbul ~8 sn, İzmir ~2,3 sn); en çok
  // ilanı olan üç şehir önceden hazırlanır. İstanbul 50 km çevresindeki komşu illeri de kapsar.
  "/api/nearby?lat=41.01&lng=28.97&radiusKm=50&page=1&pageSize=20&sort=distance",
  "/api/nearby?lat=39.93&lng=32.85&radiusKm=25&page=1&pageSize=20&sort=distance",
  "/api/nearby?lat=38.42&lng=27.14&radiusKm=25&page=1&pageSize=20&sort=distance",
];

const START_DELAY_MS = 4000;
const RETRY_DELAY_MS = 3000;
const MAX_ATTEMPTS = 10;
const REQUEST_TIMEOUT_MS = 60_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms).unref?.());

async function warm(base: string) {
  for (const path of WARM_PATHS) {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const started = Date.now();
        const response = await fetch(base + path, {
          headers: { "user-agent": "otopiyasa-warmup" },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        await response.arrayBuffer();
        const ms = Date.now() - started;
        console.log(`[isitma] ${path} ${response.status} ${ms} ms`);
        // Açılış donmasının ısıtmadaki hangi adımla aynı pencereye düştüğü yönetici ucunda görünsün (bkz. runtime-stats.ts).
        (globalThis as { __otopiyasa_runtime_probe?: { note?: (label: string, ms: number) => void } }).__otopiyasa_runtime_probe?.note?.(`isitma ${path}`, ms);
        break;
      } catch {
        // Sunucu henüz dinlemiyor olabilir: biraz bekleyip yeniden dene.
        if (attempt === MAX_ATTEMPTS) console.warn(`[isitma] ${path} isitilamadi`);
        else await sleep(RETRY_DELAY_MS);
      }
    }
  }
}

export async function register() {
  // Node'a özgü içe aktarım bu bloğun içinde kalmalı: middleware için edge derlemesi de bu dosyayı derliyor (Next belgesindeki kalıp).
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (process.env.NODE_ENV !== "production" || process.env.NEXT_PHASE === "phase-production-build") return;
    // Olay döngüsü gecikmesi ve çöp toplama ölçeri (yönetici önbellek ucu): açılıştan itibaren, ısıtma kapalı olsa da.
    const { startRuntimeProbe } = await import("@/lib/runtime-stats");
    startRuntimeProbe();
    if (process.env.WARMUP_DISABLED === "1") return;
    const base = `http://127.0.0.1:${process.env.PORT || 3000}`;
    setTimeout(() => void warm(base), START_DELAY_MS).unref?.();
  }
}
