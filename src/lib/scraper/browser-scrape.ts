import * as cheerio from "cheerio";
import type { Route } from "playwright";
import { isNonCarBrand, normalizeBrand } from "@/lib/normalize-brand";
import { cityToCoords } from "@/lib/city-coords";
import { classFromSourceCategory } from "@/lib/vehicle-scope";
import { ScrapedListing } from "@/lib/scraper/types";
import { waitForSlot, withRetry } from "@/lib/scraper/rate-limit";
import { parseRangeText } from "@/lib/spec-fill";
import { isRealSellerNote } from "@/lib/listing-content";

const USER_AGENTS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
];

export function pickUserAgent() {
  return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
}


export function parseArabamLocation(text: string): { city: string; address: string } {
  const address = (text || "").replace(/\s+/g, " ").trim();
  const city = address.split(",").pop()?.trim() || "Türkiye";
  return { city, address };
}


const storageStateByHost = new Map<string, Awaited<ReturnType<import("playwright").BrowserContext["storageState"]>>>();

function parsePrice(raw: string) {
  const digits = raw.replace(/[^\d]/g, "");
  return digits ? Number(digits) : 0;
}

function guessBrandModel(title: string) {
  const parts = title.trim().split(/\s+/);
  const brand = parts[0] || "Bilinmiyor";
  const model = parts.slice(1, 3).join(" ") || "Model";
  return { brand, model };
}

function extractYear(title: string) {
  const match = title.match(/\b(19|20)\d{2}\b/);
  return match ? Number(match[0]) : new Date().getFullYear() - 3;
}

function extractMileage(text: string) {
  const match = text.match(/([\d.,]{3,})\s*km/i);
  if (!match) return 0;
  const digits = match[1].replace(/[^\d]/g, "");
  return digits ? Number(digits) : 0;
}

const FUEL_TYPES = ["Benzin", "Dizel", "LPG", "Elektrik", "Hibrit"];
const TRANSMISSIONS = ["Manuel", "Otomatik", "Yarı Otomatik"];
const COLORS = [
  "Beyaz", "Siyah", "Gri", "Gümüş Gri", "Kırmızı", "Mavi", "Yeşil",
  "Sarı", "Turuncu", "Kahverengi", "Bordo", "Lacivert", "Bej",
];

function extractFromKeywords(text: string, options: string[]) {
  const found = options.find((option) =>
    new RegExp(`\\b${option.replace(/\s+/g, "\\s+")}\\b`, "i").test(text)
  );
  return found || "Bilinmiyor";
}

let zenrowsKeyIndex = 0;
function getZenRowsKey(): string | null {
  const keysStr = process.env.ZENROWS_API_KEYS || process.env.ZENROWS_API_KEY || "";
  const keys = keysStr.split(",").map((k) => k.trim()).filter(Boolean);
  if (keys.length === 0) return null;
  const key = keys[zenrowsKeyIndex % keys.length];
  zenrowsKeyIndex++;
  return key;
}

let zenrowsCreditsExhausted = false;

export async function fetchWithZenRows(
  url: string
): Promise<{ ok: boolean; status: number; html: string; finalUrl: string } | null> {
  if (process.env.ENABLE_ZENROWS !== "true" || process.env.DISABLE_ZENROWS === "true" || zenrowsCreditsExhausted) {
    return null;
  }
  const apiKey = getZenRowsKey();
  if (!apiKey) return null;

  try {
    const zenUrl = `https://api.zenrows.com/v1/?apikey=${apiKey}&url=${encodeURIComponent(
      url
    )}&js_render=true&premium_proxy=true`;
    const res = await fetch(zenUrl, { signal: AbortSignal.timeout(45000) });
    if (!res.ok) {
      if (res.status === 402 || res.status === 401) {
        zenrowsCreditsExhausted = true;
        console.warn(`[ZenRows] Kredi tükendi veya anahtar geçersiz (HTTP ${res.status}). ZenRows devre dışı bırakıldı, tarama yerel/WARP IP ile devam ediyor.`);
      } else {
        console.warn(`[ZenRows] Yanıt başarısız: HTTP ${res.status}`);
      }
      return null;
    }
    const html = await res.text();
    return {
      ok: true,
      status: 200,
      html,
      finalUrl: url,
    };
  } catch (err) {
    console.warn(`[ZenRows] İstek hatası:`, err instanceof Error ? err.message : err);
    return null;
  }
}

let arabamSessionCookies = "";
let arabamCookiesExpiresAt = 0;

export async function getArabamSessionCookies(): Promise<string> {
  const now = Date.now();
  if (arabamSessionCookies && arabamCookiesExpiresAt > now) {
    return arabamSessionCookies;
  }
  try {
    const res = await fetch("https://www.arabam.com/", {
      headers: {
        "User-Agent": pickUserAgent(),
        "Accept-Language": "tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    const setCookies = res.headers.getSetCookie
      ? res.headers.getSetCookie()
      : res.headers.get("set-cookie")
      ? [res.headers.get("set-cookie")!]
      : [];

    if (setCookies.length > 0) {
      arabamSessionCookies = setCookies.map((c) => c.split(";")[0].trim()).join("; ");
      arabamCookiesExpiresAt = now + 15 * 60 * 1000; // 15 dakika geçerli
      return arabamSessionCookies;
    }
  } catch (err) {
    console.warn("Arabam session cookie alınamadı:", err);
  }
  return arabamSessionCookies;
}

export interface FetchPageOptions {
  /**
   * Yönlendirmeyi izleme: kaldırılmış bir Arabam ilanı model/kategori sayfasına yönleniyor; o sayfa (~1 MB, 20 ilanlı liste) boşuna
   * indiriliyordu. Doğrulamada her ölü ilan iki istek + büyük bir indirme demekti, yani isteklerin dörtte biri gereksiz yüktü. Yönlenilen
   * adres `finalUrl` olarak döner (html boş); aynı ilanın yeni adresine yönleniyorsa normal izlenir.
   */
  stopAtRedirect?: boolean;
}

export async function fetchPageHtml(url: string, options: FetchPageOptions = {}) {
  const hostname = new URL(url).hostname;
  await waitForSlot(hostname);

  const headers: Record<string, string> = {
    "User-Agent": pickUserAgent(),
    "Accept-Language": "tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7",
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "sec-ch-ua": '"Google Chrome";v="125", "Chromium";v="125", "Not.A/Brand";v="24"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"Windows"',
    "sec-fetch-dest": "document",
    "sec-fetch-mode": "navigate",
    "sec-fetch-site": "none",
    "sec-fetch-user": "?1",
    "upgrade-insecure-requests": "1",
  };

  if (hostname.includes("arabam.com")) {
    headers["Referer"] = "https://www.arabam.com/ikinci-el/otomobil";
    const cookies = await getArabamSessionCookies();
    if (cookies) {
      headers["Cookie"] = cookies;
    }
  }

  let response: Response;
  try {
    response = await withRetry(
      () =>
        fetch(url, {
          headers,
          cache: "no-store",
          redirect: options.stopAtRedirect ? "manual" : "follow",
          // Zaman aşımı olmayan istek 7/24 daemon'u sonsuza kadar kilitleyebiliyordu.
          signal: AbortSignal.timeout(20000),
        }),
      { label: `fetch ${hostname}`, retries: 1 }
    );
  } catch (err) {
    // Doğrudan istek ağ hatası verirse ve ZenRows açıksa ZenRows dene
    if (process.env.DISABLE_ZENROWS !== "true") {
      const zen = await fetchWithZenRows(url);
      if (zen && zen.ok) return zen;
    }
    throw err;
  }

  if (options.stopAtRedirect && response.status >= 300 && response.status < 400) {
    let target = "";
    try {
      const location = response.headers.get("location");
      if (location) target = new URL(location, url).toString();
    } catch {
      target = "";
    }
    if (target) {
      // Aynı ilanın yeni adresi (başlığı değişmiş): normal izlenir. Kategori/arama ya da ana sayfaya yönleniyorsa ilan sayfası
      // artık yoktur; hedef sayfa indirilmez, adresi yeter (bkz. isListingGone).
      if (/\/ilan\//.test(new URL(target).pathname)) return fetchPageHtml(target);
      return { ok: true, status: response.status, html: "", finalUrl: target };
    }
  }

  // Arabam'ın 403/429 gövdesi okunur: sert IP engeliyse çerez yenileme, yeniden deneme ve tarayıcı zinciri engeli yalnızca uzatır.
  let body: string | null = null;
  if ((response.status === 429 || response.status === 403) && hostname.includes("arabam.com")) {
    body = await response.text();
    if (isCloudflareHardBlock(body)) {
      return { ok: false, status: response.status, html: "", finalUrl: response.url || url };
    }
  }

  if (response.status === 429 || response.status === 403) {
    if (hostname.includes("arabam.com")) {
      // Çerezi sıfırla, taze oturum al ve bir kez daha dene
      arabamSessionCookies = "";
      arabamCookiesExpiresAt = 0;
      await new Promise((r) => setTimeout(r, 2500));
      const freshCookies = await getArabamSessionCookies();
      if (freshCookies) {
        headers["Cookie"] = freshCookies;
        try {
          const retryRes = await fetch(url, { headers, cache: "no-store", signal: AbortSignal.timeout(20000) });
          if (retryRes.ok) {
            return {
              ok: true,
              status: 200,
              html: await retryRes.text(),
              finalUrl: retryRes.url || url,
            };
          }
        } catch {}
      }
    }
    if (process.env.ENABLE_ZENROWS === "true" && process.env.DISABLE_ZENROWS !== "true") {
      console.log(`  🛡️ Arabam ${response.status} (Rate-limit) verdi -> ZenRows proxy deneniyor: ${url}`);
      const zen = await fetchWithZenRows(url);
      if (zen && zen.ok) return zen;
    }

    // 429 gerçek oran sınırı ise kısa 3sn nefes al, 403 ise (Cloudflare koruması) beklemeden hemen tarayıcı motoruna geç!
    if (response.status === 429) {
      console.log(`  ⏳ Arabam 429 (Hız sınırı) verdi. 3 sn dinlenip aşılıyor...`);
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }

    try {
      // Tarayıcının vardığı GERÇEK adres döndürülür: kaldırılmış bir Arabam ilanı
      // model kategori sayfasına yönlenir; adres kaybolursa ilan canlı sanılıyordu.
      const page = await fetchPageWithBrowser(url, true);
      if (isCloudflareChallenge(page.html)) {
        return { ok: false, status: 403, html: "", finalUrl: page.finalUrl };
      }
      if (page.html.length > 1000) {
        return { ok: page.status < 400, status: page.status, html: page.html, finalUrl: page.finalUrl };
      }
    } catch (browserErr: any) {
      console.warn(`  ⚠️ Yerel tarayıcı hatası:`, browserErr?.message || browserErr);
    }
  }

  const html = body ?? (await response.text());
  if (response.ok && isCloudflareChallenge(html)) {
    return { ok: false, status: 403, html: "", finalUrl: response.url || url };
  }
  return {
    ok: response.ok,
    status: response.status,
    html,
    finalUrl: response.url || url,
  };
}

/**
 * Cloudflare'in IP engeli sayfası ("Attention Required! | Cloudflare"): çerez de tarayıcı da bunu aşmaz, her ek istek engeli uzatır.
 * "Just a moment..." (JS sınaması) bundan ayrıdır.
 */
export function isCloudflareHardBlock(html: string): boolean {
  return !!html && /<title>\s*Attention Required/i.test(html.slice(0, 6000));
}

/** İlan görsellerinin depolama adresleri (galeri ve küçük resimler). */
const ARABAM_IMAGE_HOSTS = new Set(["arbstorage.mncdn.com", "arbimg1.mncdn.com"]);
/** Veri taşımayan ağır istek türleri: ilan bilgisi HTML'den okunur. */
const HEAVY_RESOURCE_TYPES = new Set(["image", "media", "font"]);

function isArabamUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return /(^|\.)arabam\.com$/.test(host) || ARABAM_IMAGE_HOSTS.has(host);
  } catch {
    return false;
  }
}

/**
 * Arabam sayfasının ağır, veri taşımayan istekleri (görsel, medya, yazı tipi) kesilir. Bir ilan sayfası bunlarla onlarca istek ve
 * yüzlerce KB demekti; trafik Cloudflare'in hacim engelini tetikliyordu (23 Eki 2026). Arabam dışındaki sayfalara dokunulmaz.
 */
export function isHeavyArabamRequest(requestUrl: string, resourceType: string, pageUrl: string): boolean {
  if (!HEAVY_RESOURCE_TYPES.has(resourceType)) return false;
  return isArabamUrl(pageUrl) || isArabamUrl(requestUrl);
}

/** Cloudflare "Just a moment..." / challenge sayfası mı? Bu sayfa asla ilan içeriği değildir. */
export function isCloudflareChallenge(html: string): boolean {
  if (!html) return false;
  const head = html.slice(0, 6000);
  return (
    /<title>\s*Just a moment/i.test(head) ||
    /<title>\s*Attention Required/i.test(head) ||
    head.includes("challenges.cloudflare.com") ||
    head.includes("cf-chl-") ||
    head.includes("_cf_chl_opt")
  );
}

let sharedBrowser: any = null;
let sharedContext: any = null;
let browserLaunchPromise: Promise<any> | null = null;

/** Paylaşılan tarayıcıyı kapatır; sonraki sayfa yeni bir tane açar (günlerce açık kalan arka plan işlerinde bellek şişmesin). */
export async function closeSharedBrowser(): Promise<void> {
  const browser = sharedBrowser;
  sharedBrowser = null;
  sharedContext = null;
  if (browser) await browser.close().catch(() => {});
}

async function getSharedContext(hostname: string) {
  if (sharedBrowser && sharedBrowser.isConnected() && sharedContext) {
    return sharedContext;
  }

  if (browserLaunchPromise) {
    return browserLaunchPromise;
  }

  browserLaunchPromise = (async () => {
    try {
      const { chromium } = await import("playwright");
      if (!sharedBrowser || !sharedBrowser.isConnected()) {
        sharedBrowser = await chromium.launch({
          headless: true,
          args: [
            "--disable-blink-features=AutomationControlled",
            "--no-sandbox",
            "--disable-dev-shm-usage",
            "--disable-gpu",
            "--disable-extensions",
          ],
        });
      }
      sharedContext = await sharedBrowser.newContext({
        userAgent: pickUserAgent(),
        locale: "tr-TR",
        viewport: { width: 1440, height: 900 },
        storageState: storageStateByHost.get(hostname),
        extraHTTPHeaders: {
          "Accept-Language": "tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7",
          "sec-ch-ua": '"Chromium";v="131", "Google Chrome";v="131", "Not_A Brand";v="24"',
          "sec-ch-ua-mobile": "?0",
          "sec-ch-ua-platform": '"Windows"',
        },
      });
      // Arabam sayfasının ağır istekleri kesilir (bkz. isHeavyArabamRequest); diğer sayfalar aynen geçer.
      await sharedContext.route("**/*", (route: Route) => {
        const request = route.request();
        let pageUrl = "";
        try {
          pageUrl = request.frame().page().url();
        } catch {
          // sayfa bilinmiyorsa yalnızca isteğin kendi adresine bakılır
        }
        return isHeavyArabamRequest(request.url(), request.resourceType(), pageUrl) ? route.abort() : route.continue();
      });
      await sharedContext.addInitScript(() => {
        Object.defineProperty(navigator, "webdriver", { get: () => undefined });
        // @ts-ignore
        window.chrome = { runtime: {}, loadTimes: () => {}, csi: () => {} };
        Object.defineProperty(navigator, "plugins", { get: () => [1, 2, 3, 4, 5] });
        Object.defineProperty(navigator, "languages", { get: () => ["tr-TR", "tr", "en-US", "en"] });
      });
      return sharedContext;
    } finally {
      browserLaunchPromise = null;
    }
  })();

  return browserLaunchPromise;
}

export async function fetchPageHtmlWithBrowser(url: string, skipWait = false) {
  return (await fetchPageWithBrowser(url, skipWait)).html;
}

/** Sonsuz yönlendirme döngüsü kararlıdır: tekrar denemek aynı döngüyü verir, art arda 20+ yönlendirme de Cloudflare doğrulamasını tetikler. */
export function isRedirectLoopError(error: unknown): boolean {
  return /ERR_TOO_MANY_REDIRECTS/.test(String((error as Error)?.message ?? error));
}

/** Sayfa açılamadığında hatayla birlikte o ana kadar gidilen adresler (yönlendirme zinciri) taşınır. */
export type BrowserFetchError = Error & { navigationUrls?: string[] };

/**
 * Sayfayı gerçek Chromium ile açar; HTML ile birlikte yönlendirme sonrası adresi, HTTP kodunu ve ana çerçevenin gittiği
 * adresleri (yönlendirme zinciri) döndürür. Zincir, döngüye giren sayfada da "ilan kaldırıldı" kanıtını görmeyi sağlar
 * (bkz. arabam-gone.ts removedByArabamRedirect).
 */
export async function fetchPageWithBrowser(
  url: string,
  skipWait = false
): Promise<{ html: string; finalUrl: string; status: number; navigationUrls: string[] }> {
  const hostname = new URL(url).hostname;
  if (!skipWait) {
    await waitForSlot(hostname);
  }

  return withRetry(
    async () => {
      const context = await getSharedContext(hostname);
      const page = await context.newPage();
      const navigationUrls: string[] = [];
      page.on("request", (request: import("playwright").Request) => {
        if (navigationUrls.length < 30 && request.isNavigationRequest() && request.frame() === page.mainFrame()) navigationUrls.push(request.url());
      });
      try {
        const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 25000 });
        // Sadece DOM'un oturması için kısa bir bekleme (500-900ms)
        await page.waitForTimeout(500 + Math.random() * 400);
        const html = await page.content();
        return { html, finalUrl: page.url() || url, status: response?.status() ?? 200, navigationUrls };
      } catch (err) {
        if (sharedBrowser && !sharedBrowser.isConnected()) {
          sharedBrowser = null;
          sharedContext = null;
        }
        if (err instanceof Error) (err as BrowserFetchError).navigationUrls = navigationUrls;
        throw err;
      } finally {
        await page.close().catch(() => {});
      }
    },
    { label: `browser fetch ${hostname}`, retries: 1, shouldRetry: (error) => !isRedirectLoopError(error) }
  );
}

export function parseSahibindenHtml(html: string, limit = 12): ScrapedListing[] {
  const $ = cheerio.load(html);
  const listings: ScrapedListing[] = [];

  $("tr[data-id]").each((_, el) => {
    if (listings.length >= limit) return false;

    const row = $(el);
    const id = row.attr("data-id");
    const link = row.find('a[href^="/ilan/"]').first();
    const href = link.attr("href");
    const title =
      row.find(".classifiedTitle").first().attr("title")?.trim() ||
      link.attr("title")?.trim() ||
      link.text().trim();
    const priceText = row.find(".searchResultsPriceValue").first().text();
    const blockText = row.text();

    if (!id || !href || !title || !priceText) return;

    const imageUrl =
      row.find("img").first().attr("data-src") ||
      row.find("img").first().attr("src") ||
      "";
    const images = row
      .find("img")
      .map((__, img) => $(img).attr("data-src") || $(img).attr("src"))
      .get()
      .filter((src): src is string => !!src && /^https?:\/\//.test(src));

    listings.push({
      externalId: `sahibinden-${id}`,
      sourceSite: "sahibinden",
      listingUrl: `https://www.sahibinden.com${href}`,
      title,
      brand: guessBrandModel(title).brand,
      model: guessBrandModel(title).model,
      year: extractYear(title),
      yearVerified: /\b(19|20)\d{2}\b/.test(title),
      price: parsePrice(priceText),
      mileage: extractMileage(blockText),
      city: "Türkiye",
      cityVerified: false,
      description: `${title} - Sahibinden ilanı`,
      imageUrl: imageUrl || "",
      images: images.length ? Array.from(new Set([imageUrl, ...images])) : undefined,
      damageFlag: /hasar|kaza|hasarlı/i.test(blockText),
      features: {
        fuelType: extractFromKeywords(blockText, FUEL_TYPES),
        transmission: extractFromKeywords(blockText, TRANSMISSIONS),
        bodyType: "Otomobil",
        color: extractFromKeywords(blockText, COLORS),
      },
    });
  });

  return listings;
}

/**
 * Arama sonucundaki küçük thumbnail'leri tam çözünürlük varyantına yükseltir.
 *
 * DİKKAT: CDN her ilan için 1920x1080 varyantı ÜRETMİYOR — eski/düşük çözünürlüklü
 * ilanlarda bu adres 404 döner (ölçüldü: bozuk bir ilanın 49 fotoğrafının tamamı
 * 1920x1080'de 404, 800x600'de 200). Bu yüzden yükseltme "iyimser" kabul edilir;
 * arayüz tarafında `lib/image-url.ts` bozuk boyutu tespit edip 800x600'e düşer.
 * Zaten yeterince büyük olan (≥1280 genişlik) adreslere dokunulmaz.
 */
function upgradeArabamImageQuality(urls: string[]): string[] {
  return urls.map((url) =>
    url.replace(
      /_(\d{2,4})x(\d{2,4})(\.(?:jpe?g|png|webp))(\?.*)?$/i,
      (match, width: string, _height: string, ext: string, query = "") =>
        Number(width) >= 1280 ? match : `_1920x1080${ext}${query}`
    )
  );
}

/** Bozuk sayfalara karşı üst sınır; ölçülen en büyük gerçek galeri 71 fotoğraf. */
export const ARABAM_MAX_GALLERY = 80;

/** Aynı fotoğrafın farklı boyut/sunucu varyantları için ortak anahtar. */
const arabamPhotoKey = (url: string) =>
  url
    .replace(/^https?:\/\/[^/]+/i, "")
    .replace(/\?.*$/, "")
    .replace(/_\d{2,4}x\d{2,4}(\.\w+)$/i, "$1")
    .toLowerCase();

/**
 * Sayfadan toplanan fotoğraf adreslerini galeriye çevirir. Sayfa aynı fotoğrafı birkaç
 * boyutta (küçük resim, 800x600, 1920x1080) içeriyor; eskiden adresler yükseltmeden ÖNCE
 * tekilleştirildiği için her fotoğraf 2-3 kez kaydediliyordu (400 ilanlık örnekte 27.043
 * adresin yalnızca 10.098'i farklı fotoğraftı). Ayrıca benzer ilanların fotoğrafları,
 * "noImage" yer tutucuları ve kaçış karakteriyle biten bozuk adresler ayıklanır.
 */
export function normalizeArabamGallery(urls: string[], listingId?: string): string[] {
  const cleaned = urls
    // "_{0}.jpg": sayfadaki JS şablonundan boyutu doldurulmamış adres; boyut yerine konur
    // (aynı fotoğrafın gerçek adresi de varsa aşağıda tekilleşir).
    .map((u) => (typeof u === "string" ? u.trim().replace(/[\\'"),]+$/, "").replace(/_(?:\{0\}|%7B0%7D)(\.\w+)$/i, "_1920x1080$1") : ""))
    .filter((u) => /^https?:\/\//i.test(u) && !/\/noimage/i.test(u) && !/[{}]|%7B|%7D/i.test(u));
  const own = listingId ? cleaned.filter((u) => u.includes(`/${listingId}/`)) : [];
  const pool = own.length > 0 ? own : cleaned;

  const seen = new Set<string>();
  const out: string[] = [];
  for (const url of upgradeArabamImageQuality(pool)) {
    const key = arabamPhotoKey(url);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(url);
    if (out.length >= ARABAM_MAX_GALLERY) break;
  }
  return out;
}

/**
 * İlan detay sayfasından galerideki tüm gerçek fotoğrafları çeker (arama sonucundaki
 * küçük thumbnail yerine). ld+json Product/Car şeması varsa oradan, yoksa slider
 * img etiketlerinden toplar; CDN'in desteklediği en yüksek çözünürlük varyantına yükseltir.
 */
/**
 * PARÇA BAZLI boya/değişen durumu.
 *
 * Kaynak sayfada araç şeması gömülü bir SVG olarak duruyor ve her parça kendi
 * durumunu taşıyor:
 *   <path id="B01001" uib-tooltip="Boyanmış"><title>Motor Kaputu</title></path>
 *
 * NEDEN GEREKLİ: `Boya-değişen` özet alanı yalnızca SAYI veriyor
 * ("1 değişen, 3 boyalı") — hangi parçanın boyandığını söylemiyor. Şemayı
 * gerçek anlamda çizebilmek için parça adı + durum çiftleri lazım.
 *
 * DİKKAT — yapı ilanlara göre değişiyor: kimi ilanda 13 parça, kimisinde 6,
 * kimisinde hiç yok (ölçüldü). Bu yüzden bulunamaması HATA DEĞİL; boş dizi
 * dönerse arayüz eski özet görünümüne düşer.
 */
export interface DamagePart {
  name: string;
  /** "Orijinal" | "Boyanmış" | "Değişmiş" | "Lokal Boyanmış" | "Belirtilmemiş" */
  state: string;
}

/**
 * Şemadaki parça kodları (sayfanın "ExpertiseDetails" verisinden, 5 Ara 2026). SVG'de 13 parçanın hepsi `id` ve
 * `uib-tooltip` taşıyor ama yalnızca 6'sının <title>'ı var; eskiden yalnız <title>'lı 6 parça okunuyordu ve kapılarla
 * ön/sol çamurluklar hiç görünmüyordu ("4 boyalı" ilanın 4 boyalı parçası da sol taraftaysa şema boş kalıyordu).
 */
const ARABAM_PART_CODES: Record<string, string> = {
  B0101: "Sağ Arka Çamurluk",
  B0201: "Arka Kaput",
  B0301: "Sol Arka Çamurluk",
  B0401: "Sağ Arka Kapı",
  B0501: "Sağ Ön Kapı",
  B0601: "Tavan",
  B0701: "Sol Arka Kapı",
  B0801: "Sol Ön Kapı",
  B0901: "Sağ Ön Çamurluk",
  B01001: "Motor Kaputu",
  B01101: "Sol Ön Çamurluk",
  B01201: "Ön Tampon",
  B01301: "Arka Tampon",
};

/** JSON metnindeki "\\u011f" gibi kaçışları çözer (sayfa veriyi kaçışlı da basabilir). */
const unescapeJson = (value: string) => {
  try {
    return JSON.parse(`"${value}"`) as string;
  } catch {
    return value;
  }
};

/** Şema durum adı; "Ön Tampon: Boyanmış" gibi başlıktaki durum eki parça adından ayrılır. */
export const cleanPartName = (name: string) => name.replace(/\s+/g, " ").replace(/\s*:\s*(Orijinal|Boyanmış|Lokal Boyanmış|Değişmiş|Belirtilmemiş)\s*$/i, "").trim();

/**
 * Eski 6 parçalı şema kaydının 13 parçalıya tamamlanması mı? Eski parçaların hepsi aynı durumla yenisinde varsa bu
 * satıcının yaptığı bir değişiklik değil, okuma düzeltmesidir: "Hasar/Ekspertiz güncellendi" kaydı düşülmez.
 */
export function isDamagePartsUpgrade(oldParts: readonly DamagePart[] | undefined | null, newParts: readonly DamagePart[]): boolean {
  const old = oldParts || [];
  if (old.length === 0 || newParts.length <= old.length) return false;
  const next = new Set(newParts.map((p) => `${cleanPartName(p.name)}=${p.state}`));
  return old.every((p) => next.has(`${cleanPartName(p.name)}=${p.state}`));
}

export function extractArabamDamageParts(html: string): DamagePart[] {
  const parts: DamagePart[] = [];
  const seen = new Set<string>();
  const add = (rawName: string, rawState: string) => {
    const name = cleanPartName(rawName);
    const state = rawState.trim();
    if (!name || !state || seen.has(name)) return;
    seen.add(name);
    parts.push({ name, state });
  };

  // 1) Sayfanın kendi verisi: {"Code":"B0101","Name":"Sağ Arka Çamurluk","Value":"1",…,"ValueDescription":"Orijinal",…}
  const jsonRe = /\{"Code":"(B\d+)","Name":"([^"]+)"[^{}]*?"ValueDescription":"([^"]*)"/g;
  for (const m of html.matchAll(jsonRe)) add(unescapeJson(m[2]), unescapeJson(m[3]));
  if (parts.length > 0) return parts;

  // 2) Veri yoksa SVG: her parça `id` + `uib-tooltip`; ad kendi <title>'ından ya da koddan.
  const pathRe = /<path\b([^>]*?)>(\s*<title>([^<]*)<\/title>)?/g;
  for (const m of html.matchAll(pathRe)) {
    const attrs = m[1];
    const state = attrs.match(/uib-tooltip="([^"]*)"/)?.[1];
    if (state === undefined) continue;
    const code = attrs.match(/\bid="(B\d+)"/)?.[1];
    add(m[3] || (code ? ARABAM_PART_CODES[code] : "") || "", state);
  }
  return parts;
}

export function extractArabamGalleryImages(html: string, listingId?: string): string[] {
  const $ = cheerio.load(html);
  const collected: string[] = [];

  // 1. ld+json bloklarından gelenler (eğer dizi ise)
  const ldJsonBlocks = $('script[type="application/ld+json"]')
    .map((_, el) => $(el).text())
    .get();

  for (const raw of ldJsonBlocks) {
    try {
      const data = JSON.parse(raw);
      const list = Array.isArray(data) ? data : [data];
      for (const item of list) {
        if (item["@type"] === "Car" || item["@type"] === "Vehicle" || item["@type"] === "Product") {
          const imgs = Array.isArray(item.image) ? item.image : typeof item.image === "string" ? [item.image] : [];
          collected.push(...imgs);
        }
      }
    } catch {
      continue;
    }
  }

  // 2. Sayfadaki TÜM img ve a etiketlerindeki ilan fotoğrafları
  $("img").each((_, el) => {
    const src = $(el).attr("src") || $(el).attr("data-src") || "";
    if (src.includes("ilanfotograflari")) collected.push(src);
  });
  $("a[href*='ilanfotograflari']").each((_, el) => {
    const href = $(el).attr("href") || "";
    if (href) collected.push(href);
  });

  // 3. Script içindeki fotoğraf bağlantıları
  $("script").each((_, el) => {
    const txt = $(el).text();
    const matches = txt.match(/https?:\/\/[^"'\s]+ilanfotograflari[^"'\s]+/g);
    if (matches) collected.push(...matches);
  });

  return normalizeArabamGallery(collected, listingId);
}

/** Arama sonuç sayfasından sadece ilan linklerini toplar; alan verileri detay sayfasından okunur. */
export function extractArabamListingHrefs(html: string, limit = 12): string[] {
  const $ = cheerio.load(html);
  const hrefs = new Set<string>();

  $('a[href^="/ilan/"]').each((_, el) => {
    if (hrefs.size >= limit) return false;
    const href = $(el).attr("href");
    if (href) hrefs.add(href);
  });

  return Array.from(hrefs);
}

const ARABAM_PROPERTY_LABELS = [
  "İlan Tarihi",
  "Vites Tipi",
  "Yakıt Tipi",
  "Kasa Tipi",
  "Renk",
  "Motor Hacmi",
  "Motor Gücü",
  "Çekiş",
  "Ort. Yakıt Tüketimi",
  "Yakıt Deposu",
  "Ağır Hasarlı",
  "Boya-değişen",
  "Kimden",
];

/**
 * Arabam ilan detay sayfasını parse eder. Arama sonuç tablosu sık değişen, sınıf adı
 * olmayan hücrelerden oluştuğu için (bkz. site yapısı notları) marka/model/yıl/km/fiyat
 * gibi kritik alanları sayfanın schema.org Car (ld+json) bloğundan, yakıt/vites/kasa/hasar
 * gibi alanları ise özellik listesinden (.property-item) okur — ikisi de arama sonucu
 * tablosundaki class'sız hücrelere göre çok daha kararlı.
 */
/**
 * Bir detay sayfa yanıtının (HTML veya yönlendirilmiş URL) yayından kaldırılmış
 * ya da silinmiş bir ilan olup olmadığını tespit eder.
 */
export function isListingGone(html: string, finalUrl = ""): boolean {
  if (finalUrl) {
    // /ilan/ linki kategori/arama sayfasına yönlendiyse ilan kaldırılmıştır
    // (Arabam kaldırılan ilanı model kategorisine yönlendiriyor, ölçüldü).
    // Ana sayfaya yönlendirme ise KANIT DEĞİLDİR: bot/bölge filtresi de aynı şeyi yapar.
    let path = "";
    try {
      path = new URL(finalUrl).pathname;
    } catch {
      path = "";
    }
    const isRoot = path === "" || path === "/";
    const isSearchRedirect =
      !isRoot &&
      !/\/ilan\//.test(finalUrl) &&
      /\/(ikinci-el|vasita|arac-arama|satilik-araba)(\/|\?|$)/.test(finalUrl);
    if (isSearchRedirect) return true;

    // A live listing can contain generic "not found" text in a shared shell/footer.
    // Parsed listing data is stronger evidence than a page-wide text match.
    if (/\/ilan\//.test(path) && parseArabamDetailHtml(html, finalUrl)) return false;
  }
  const text = (html || "").toLocaleLowerCase("tr-TR");
  return (
    text.includes("bu ilan yayında değildir") ||
    text.includes("ilan yayından kaldırılmıştır") ||
    text.includes("böyle bir ilan bulunamadı") ||
    text.includes("aradığınız ilan bulunamamıştır") ||
    text.includes("aradığınız ilan artık aktif değildir") ||
    text.includes("ilanın süresi dolmuştur") ||
    text.includes("araç satılmıştır") ||
    text.includes("bu araç satıldı") ||
    text.includes("araç satıldı") ||
    text.includes("sayfa bulunamadı")
  );
}

/** İlan sayfasının gezinme yolundaki kategori adresleri ("otomobil", "motosiklet/yamaha", "karavan-motokaravan"...). */
export function arabamCategoriesFromHtml(html: string): string[] {
  const start = html.indexOf('"BreadcrumbList"');
  if (start < 0) return [];
  const crumb = html.slice(start, start + 4000);
  return [...crumb.matchAll(/"@id"\s*:\s*"https:\/\/www\.arabam\.com\/ikinci-el\/([a-z0-9/-]+)"/g)].map((m) => m[1]);
}

/**
 * Platform kapsamı dışında bir ilan mı (ATV/UTV, deniz/hava aracı, kiralık, "taksi hat & plaka"...)? Sitemap'teki
 * ilan adresleri kategori taşımıyor; kategori ilan sayfasının gezinme yolundan okunur. Motosiklet, ticari araç ve
 * karavan kapsamdadır (bkz. vehicle-scope.ts).
 */
export function isNonCarArabamPage(html: string): boolean {
  return arabamCategoriesFromHtml(html).some((path) => classFromSourceCategory(path) === "excluded");
}

export function parseArabamDetailHtml(
  html: string,
  listingUrl: string
): ScrapedListing | null {
  if (isNonCarArabamPage(html)) return null;
  const $ = cheerio.load(html);

  interface ArabamCarLd {
    brand?: string;
    model?: string;
    name?: string;
    vehicleTransmission?: string;
    color?: string;
    productionDate?: number | string;
    mileageFromOdometer?: { value?: number };
    offers?: { price?: number };
  }

  let found: ArabamCarLd | null = null;

  $('script[type="application/ld+json"]').each((_, el) => {
    if (found) return;
    try {
      const data = JSON.parse($(el).text());
      if (data["@type"] === "Car") found = data;
    } catch {
      
    }
  });

   
  const carData = found as ArabamCarLd | null;
  if (!carData) return null;

  const props: Record<string, string> = {};
  $(".property-item").each((_, el) => {
    const text = $(el).text().replace(/\s+/g, " ").trim();
    // Arabam etiket yazımını değiştirdi ("Vites Tipi" → "Vites tipi"); eşleşme büyük/küçük harf duyarsız olmalı,
    // yoksa kasa tipi hiç okunmuyor, yakıt ise sayfadaki rastgele kelimelerden tahmin ediliyordu.
    const lower = text.toLocaleLowerCase("tr-TR");
    const label = ARABAM_PROPERTY_LABELS.find((candidate) => lower.startsWith(candidate.toLocaleLowerCase("tr-TR")));
    if (label) props[label] = text.slice(label.length).trim();
  });

  const externalIdMatch = listingUrl.match(/(\d+)\/?$/);
  const externalId = externalIdMatch ? externalIdMatch[1] : listingUrl;

  const headline = $(".listing-title-lines").first().text().trim();
  const rawTitle =
    headline ||
    carData.name?.split(" | ")[0]?.trim() ||
    `${carData.brand || "Bilinmiyor"} ${carData.model || ""}`.trim();

  const title = rawTitle.replace(/\s*-\s*\d+$/, "").trim();

  const locationText = $("[class*='location']").first().text().trim();
  const { city, address } = parseArabamLocation(locationText);

  
  const sellerNote = $("#tab-description").find("h5").remove().end().text().replace(/\s+/g, " ").trim();
  // Kısa ama gerçek notlar da ("Temiz araç", "Acil satılık") açıklamadır; eskiden 20 karakterin altı atılıp yer tutucu
  // yazılıyordu ve ilan ekranda açıklamasız görünüyordu. Yer tutucu yalnızca not gerçekten boşsa yazılır (bkz. listing-content.ts).
  const hasSellerNote = isRealSellerNote(sellerNote);
  const description = hasSellerNote ? sellerNote.slice(0, 4000) : `${title} - Arabam ilanı`;

   
  const engineSizeCcMatch = (props["Motor Hacmi"] || "").match(/[\d.,]+/);
  const engineSizeCc = engineSizeCcMatch
    ? Number(engineSizeCcMatch[0].replace(/\./g, "").replace(",", "."))
    : undefined;
  const horsepowerText = props["Motor Gücü"] || "";
  const horsepowerMatch = horsepowerText.match(/[\d.,]+/);
  // Kimi ilanda motor gücü aralık ("101 - 125 HP", "50 HP'ye kadar"): ilk sayı tam değer değildir, aralık ayrıca saklanır
  // (bkz. lib/spec-fill.ts; eşdeğer ilanlar aralık içinden tam değeri seçebilir).
  const horsepowerRange = parseRangeText(horsepowerText);
  const transmissionRaw = carData.vehicleTransmission || props["Vites Tipi"] || "";
  const transmission =
    transmissionRaw === "Düz" ? "Manuel" : transmissionRaw || "Bilinmiyor";

  const images = extractArabamGalleryImages(html, externalIdMatch ? externalIdMatch[1] : undefined);

  const damageFlag =
    props["Ağır Hasarlı"] === "Var" || props["Ağır Hasarlı"] === "Evet";

  const brand = normalizeBrand(carData.brand || guessBrandModel(title).brand);
  
  if (isNonCarBrand(brand)) return null;

  const confirmedFeatures: NonNullable<ScrapedListing["confirmedFeatures"]> = [];
  if (carData.vehicleTransmission || props["Vites Tipi"]) confirmedFeatures.push("transmission");
  if (props["Yakıt Tipi"]) confirmedFeatures.push("fuelType");
  if (props["Kasa Tipi"]) confirmedFeatures.push("bodyType");
  if (carData.color || props["Renk"]) confirmedFeatures.push("color");

  const domPriceText = $("[class*='price']").first().text();
  const domPrice = parsePrice(domPriceText);
  const price = Number(carData.offers?.price) || domPrice || 0;

  return {
    externalId: `arabam-${externalId}`,
    sourceSite: "arabam",
    listingUrl,
    title,
    brand,
    model: carData.model || guessBrandModel(title).model,
    year: Number(carData.productionDate) || extractYear(title),
    yearVerified: Number(carData.productionDate) > 0 || /\b(19|20)\d{2}\b/.test(title),
    price,
    mileage: Number(carData.mileageFromOdometer?.value) || 0,
    city,
    cityVerified: city !== "Türkiye" && Boolean(cityToCoords(city)),
    address,
    description,
    descriptionVerified: hasSellerNote,
    imageUrl: images[0] || "",
    images,
    damageFlag,
    listingDate: props["İlan Tarihi"] || undefined,
    sellerType: props["Kimden"] || undefined,
    paintChange: props["Boya-değişen"] || undefined,
    
    damageParts: extractArabamDamageParts(html),
    confirmedFeatures,
    sourceCategory: arabamCategoriesFromHtml(html)[0],
    features: {
      // Sayfada yazmayan yakıt/renk tahmin edilmez: eskiden sayfanın tamamında (menüler, öneri kartları) geçen ilk
      // yakıt/renk kelimesi alınıyordu.
      fuelType: props["Yakıt Tipi"] || "Bilinmiyor",
      transmission,
      bodyType: (props["Kasa Tipi"] || "Belirtilmemiş").split("/")[0].trim(),
      color: carData.color || props["Renk"] || "Belirtilmemiş",
      engineSize: engineSizeCc ? Math.round((engineSizeCc / 1000) * 10) / 10 : undefined,
      horsepower: horsepowerMatch ? Number(horsepowerMatch[0].replace(/\D/g, "")) : undefined,
      horsepowerRange: horsepowerRange ?? undefined,
      drivetrain: props["Çekiş"] || undefined,
      avgFuelConsumption: props["Ort. Yakıt Tüketimi"] || undefined,
      fuelTank: props["Yakıt Deposu"] || undefined,
    },
  };
}
