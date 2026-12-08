/**
 * Sunucu açılışında ağır uçları bir kez kendisi çağırır (önbellek ısıtma).
 *
 * Her yeni sürümde ya da Render sunucuyu yeniden başlattığında bellek önbelleği boş açılır. İlk gelen kullanıcı hem
 * veritabanı bağlantısını (yerelde ~3,5 sn) hem de analiz hesaplarını beklerdi: mobilde Analiz ve Değer Kaybı sekmeleri
 * 3-5 sn boş dönüyordu. Burada sunucu ayağa kalkınca aynı adresler sırayla istenir; sonuçlar route'ların kendi
 * önbellek anahtarlarına yazılır (web ve mobil aynı adresleri kullanır).
 */
const WARM_PATHS = [
  "/api/analytics/overview",
  // Değer kaybı: marka/model listesi ve iki istemcinin de varsayılan seçimi (Renault Megane, tüm hasar ve km).
  "/api/analytics/model-breakdown?v=2",
  "/api/analytics/model-breakdown?v=2&brand=Renault&model=Megane",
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
        console.log(`[isitma] ${path} ${response.status} ${Date.now() - started} ms`);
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
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NODE_ENV !== "production" || process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.WARMUP_DISABLED === "1") return;
  const base = `http://127.0.0.1:${process.env.PORT || 3000}`;
  setTimeout(() => void warm(base), START_DELAY_MS).unref?.();
}
