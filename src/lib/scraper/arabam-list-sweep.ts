import type { Types } from "mongoose";
import { Car } from "@/models/Car";
import { ArabamListSweep, ArabamListSweepDoc } from "@/models/ArabamListSweep";
import { modelFamily, modelFamilyKey, modelFamilyRegex } from "@/lib/model-family";
import { brandStorageAliases, normalizeBrand } from "@/lib/normalize-brand";
import { turkishSearchRegex } from "@/lib/utils";
import { normalizeBodyType, normalizeVehicleTransmission } from "@/lib/vehicle-attrs";
import { notifyFavoritePriceDrop } from "@/lib/price-alerts";
import { isAcceptableScrapedPrice } from "@/lib/scraper/price-guard";
import { fetchPageWithBrowser, isCloudflareChallenge } from "@/lib/scraper/browser-scrape";
import { waitForArabamTurn } from "@/lib/scraper/verify-listing";
import { ArabamCategoryNode, ArabamListDoc, ArabamListPage, dominantBodyType, parseArabamListPage } from "@/lib/scraper/arabam-list";
import { isPermanentRemoval, isUnknownFeature } from "@/lib/scraper/feature-merge";
import { classFromSourceCategory, outOfScopeReason } from "@/lib/vehicle-scope";

/**
 * BEKÇİ LİSTE TARAMASI
 *
 * İlan sayfası tek istekte tek ilanı doğrular. Model liste sayfası (`/ikinci-el/otomobil/chevrolet-captiva?page=N`,
 * robots.txt'e uygun) ise tek istekte 20 ilanın vitesini, yakıtını, rengini, km'sini ve fiyatını verir; bizde olanlar
 * "canlı" da işaretlenir. Ölçüm (2026-10-06): Captiva sayfasındaki 20 ilanın 7'si bizdeydi ve yedisinin vitesi
 * veritabanında "Manuel" (tahmin), gerçekte "Otomatik"ti. Kaynakta çok ilanı olan modellerde (Egea: 8.008 ilan,
 * bizde 532) bir sayfada bizden ilan çıkma ihtimali düşüktür; bu yüzden aileler "sayfa başına bizden kaç ilan çıkar"
 * oranına göre seçilir, ilan sayfası kontrolünden verimsiz olanlar taranmaz.
 *
 * Kasa tipi liste verisinde yoktur; modelin kasa tipi sayımı tek tipte toplanıyorsa (Captiva: 613 SUV, 1 Crossover)
 * o tip ailedeki ilanlarımıza yazılır.
 */

export const LIST_SWEEP = {
  /** Aile planı (doğrulanmamış ilan sayıları) bu sıklıkla yeniden hesaplanır. */
  replanMs: 12 * 60 * 60 * 1000,
  /**
   * Sayfa başına beklenen doğrulanmamış ilan oranı bunun altındaysa aile taranmaz. 0,1 = sayfa başına ~2 ilan:
   * ilan sayfası kontrolü (1 ilan, ama tüm özellikler ve ölü ilan tespiti) karşısında en az iki kat verim.
   * Ölçüm: Corolla 397/6.232 (%6) → 0 ilan; Sandero 353/1.208 (%29) → 7 ilan.
   */
  minRatio: 0.1,
  /** Kaynaktaki toplamı henüz bilinmeyen aile için varsayılan oran: önce bir kez bakılsın diye iyimser. */
  unknownRatio: 0.15,
  /** Bilinmeyen aileyi denemek için en az bu kadar doğrulanmamış ilanı olmalı. */
  minUnverifiedToProbe: 6,
  /** Tamamı gezilen ya da sayfası bulunamayan aileye bu kadar süre dönülmez. */
  revisitMs: 7 * 24 * 60 * 60 * 1000,
  notFoundRetryMs: 30 * 24 * 60 * 60 * 1000,
  /** Sayfası açılırken hata veren (art arda yönlendirme, 404…) aileye bu kadar süre dönülmez. */
  brokenPageRetryMs: 7 * 24 * 60 * 60 * 1000,
  /** Başka bir hatada (zaman aşımı vb.) kısa süre beklenir; sıra aynı aileye takılıp kalmasın. */
  errorRetryMs: 6 * 60 * 60 * 1000,
};

/**
 * Bir aile sayfası açılamayınca ne kadar bekletileceği. Eskiden hata alan aile bekletilmiyordu: oran puanı en yüksek aile
 * olarak her turda yeniden seçiliyor, bekçinin liste taraması aynı sayfada takılıp kalıyordu (Tesla Model Y art arda
 * yönlendirme veriyordu; 8 Eki 2026'da yaklaşık 10 saatte 100'den fazla boş istek).
 */
export function skipMsForError(reason: string): number {
  return /ERR_TOO_MANY_REDIRECTS|HTTP (404|410)\b/i.test(reason) ? LIST_SWEEP.brokenPageRetryMs : LIST_SWEEP.errorRetryMs;
}

/**
 * Kaynağın adres yazımı. Türkçe harfler dışındaki aksanlar da atılır: eskiden "C-Elysée" → "c-elys-e" oluyordu ve
 * Citroen C-Elysée ailesinin (185 ilan) liste sayfası hiç bulunamıyordu.
 */
export const listSlug = (text: string) =>
  text
    .toLocaleLowerCase("tr-TR")
    .replace(/ç/g, "c").replace(/ğ/g, "g").replace(/ı/g, "i")
    .replace(/ö/g, "o").replace(/ş/g, "s").replace(/ü/g, "u")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
const slug = listSlug;

/** Araç tipine göre denenecek kaynak kategori yolları (model sayfası: "<kategori>/<marka>-<model>"). */
const LIST_CATEGORIES: Record<string, string[]> = {
  otomobil: ["otomobil", "arazi-suv-pick-up"],
  "suv-pickup": ["arazi-suv-pick-up", "otomobil"],
  "minivan-panelvan": ["minivan-panelvan", "otomobil"],
  motosiklet: ["motosiklet"],
};

/** Liste sayfasında görülmesi işe yarayan ilan: bu süreden uzun zamandır canlı teyit edilmemiş (ya da vitesi doğrulanmamış). */
export const LIST_STALE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Liste sayfasında görülmesi gereken ilan: vitesi ilan sayfasından da listeden de teyit edilmemiş YA DA 7 günden uzun süredir canlı
 * teyit edilmemiş. 5 Ara 2026: ölçüt yalnızca vitesti; kasım ortasında bütün vitesler doğrulanınca liste taraması "verimli model
 * kalmadı" deyip durmuştu (son tarama 24 Kas, 0 ilan). O sırada 49,5 bin aktif ilanın 46 bini 7+ gündür doğrulanmamıştı. Kaynakta
 * 25 sayfadan az ilanı olan 286 ailenin tamamını gezmek ~2.000 istek tutuyor ve bizdeki ~16 bin ilanı doğruluyor (ilan sayfası
 * kontrolünde istek başına 1 ilan). Canlı görülen ilan sıradan düşer; ilan sayfası kontrolü de görünmeyenlere (ölme ihtimali
 * yüksek olanlara) kalır.
 */
export function needsListCheckExpr(now: Date) {
  return {
    $or: [
      {
        $and: [
          { $not: [{ $ifNull: ["$featuresVerifiedAt", false] }] },
          { $not: [{ $in: ["transmission", { $ifNull: ["$verifiedFeatures", []] }] }] },
        ],
      },
      { $lt: [{ $ifNull: ["$lastVerifiedAt", new Date(0)] }, new Date(now.getTime() - LIST_STALE_MS)] },
    ],
  };
}

/** Ailelerdeki aktif ve liste sayfasında görülmesi gereken ilan sayılarını yeniler (bekçinin taranan sayfa durumu korunur). */
export async function refreshListSweepPlan(now = new Date()): Promise<number> {
  const rows = await Car.aggregate<{ _id: { b: string; m: string; c?: string }; n: number; u: number }>([
    { $match: { sourceSite: "arabam", status: "active" } },
    {
      $group: {
        _id: { b: "$brand", m: "$model", c: "$vehicleClass" },
        n: { $sum: 1 },
        // "Listede görünmedi" diye öne alınmış ilan sayılmaz: onu ilan sayfası kontrolü çözer; sayılsaydı ailenin oranı
        // yüksek kalır ve 7 gün sonra aynı aile boşuna yeniden gezilirdi.
        u: { $sum: { $cond: [{ $and: [needsListCheckExpr(now), { $not: [{ $ifNull: ["$listMissingAt", false] }] }] }, 1, 0] } },
      },
    },
  ]).option({ maxTimeMS: 30000 });

  const families = new Map<
    string,
    { brand: string; model: string; ours: number; unverified: number; classes: Map<string, number> }
  >();
  for (const row of rows) {
    const brand = normalizeBrand(row._id.b || "");
    const key = modelFamilyKey(row._id.m, brand);
    if (!brand || !key) continue;
    // Kapsam dışı (ATV vb.) modellerin liste sayfası gezilmez; bu ilanlar zaten arşive alınır.
    if (outOfScopeReason({ brand, model: row._id.m })) continue;
    const k = `${slug(brand)}|${key}`;
    const f = families.get(k) || { brand, model: modelFamily(row._id.m, brand), ours: 0, unverified: 0, classes: new Map() };
    f.ours += row.n;
    f.unverified += row.u;
    const cls = row._id.c || "otomobil";
    f.classes.set(cls, (f.classes.get(cls) || 0) + row.n);
    families.set(k, f);
  }

  const ops = [...families.entries()].map(([key, f]) => ({
    updateOne: {
      filter: { key },
      update: {
        $set: {
          brand: f.brand,
          model: f.model,
          ours: f.ours,
          unverified: f.unverified,
          vehicleClass: [...f.classes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "otomobil",
        },
        $setOnInsert: { key, nextPage: 1, pagesFetched: 0, matched: 0 },
      },
      upsert: true,
    },
  }));
  // Artık aktif ilanımız olmayan aileler seçilmesin.
  await ArabamListSweep.updateMany({ key: { $nin: [...families.keys()] } }, { $set: { unverified: 0, ours: 0 } });
  for (let i = 0; i < ops.length; i += 500) await ArabamListSweep.bulkWrite(ops.slice(i, i + 500), { ordered: false });
  await ArabamListSweep.updateOne({ key: "__plan__" }, { $set: { brand: "-", model: "-", lastFetchedAt: now } }, { upsert: true });
  return families.size;
}

/** Sayfa başına beklenen doğrulanmamış ilan oranı (seçim puanı). */
export function sweepRatio(f: Pick<ArabamListSweepDoc, "unverified" | "total">): number {
  if (!(f.unverified > 0)) return 0;
  if (f.total === null || f.total === undefined) return LIST_SWEEP.unknownRatio;
  return f.total > 0 ? Math.min(1, f.unverified / f.total) : 0;
}

/** Yarıda kalmış tur: başladıktan sonra bu süre içinde bitirilirse "listede görünmeyen" hükmü verilebilir. */
export const SWEEP_MAX_SPAN_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * Sıradaki aile. Yarıda kalmış ve yakında başlamış tur önce bitirilir: tur ne kadar kısa sürede biterse sayfalar arası
 * kayma o kadar az olur ve "listede görünmeyen" hükmü o kadar güvenilir olur. Sonra oranı en yüksek aile; oranı eşiğin
 * altındaki ve bekleme süresindeki aileler seçilmez.
 */
export function pickFamily<T extends ArabamListSweepDoc>(families: T[], now: Date): T | null {
  let best: T | null = null;
  let bestScore = 0;
  let resume: T | null = null;
  for (const f of families) {
    if (f.key === "__plan__") continue;
    if (f.skipUntil && new Date(f.skipUntil).getTime() > now.getTime()) continue;
    const startedAt = f.sweepStartedAt ? new Date(f.sweepStartedAt).getTime() : 0;
    if (f.path && (f.nextPage || 1) > 1 && startedAt && now.getTime() - startedAt < SWEEP_MAX_SPAN_MS) {
      if (!resume || startedAt < new Date(resume.sweepStartedAt as Date).getTime()) resume = f;
      continue;
    }
    if (f.total == null && f.unverified < LIST_SWEEP.minUnverifiedToProbe) continue;
    const ratio = sweepRatio(f);
    if (ratio < LIST_SWEEP.minRatio) continue;
    // Eşit oranda doğrulanmamış ilanı çok olan önce.
    const score = ratio * 1000 + Math.min(f.unverified, 999) / 1000;
    if (score > bestScore) {
      best = f;
      bestScore = score;
    }
  }
  return resume || best;
}

type FetchOutcome = { kind: "ok"; page: ArabamListPage } | { kind: "blocked" | "error"; reason: string };

async function fetchListPage(url: string): Promise<FetchOutcome> {
  try {
    await waitForArabamTurn();
    const res = await fetchPageWithBrowser(url, true);
    if (isCloudflareChallenge(res.html) || res.status === 403 || res.status === 429) {
      return { kind: "blocked", reason: `Cloudflare/hız sınırı (HTTP ${res.status})` };
    }
    return { kind: "ok", page: parseArabamListPage(res.html) };
  } catch (err) {
    return { kind: "error", reason: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Kaynağın kategori ağaçları (kategori sayfası → markalar, marka sayfası → modeller) süreç boyunca saklanır: aynı markanın
 * birkaç ailesi (DS'nin beş modeli gibi) aynı sayfayı yeniden istemesin. Bekçi her yeni sürümde yeniden başladığı için
 * bellekte tutmak yeterli.
 */
const treeCache = new Map<string, { at: number; tree: ArabamCategoryNode[]; absolutePath: string | null }>();
const TREE_TTL_MS = 12 * 60 * 60 * 1000;
/** Testler için. */
export const clearCategoryTreeCache = () => treeCache.clear();

/** Sayfanın ağacını hem istenen adresle hem sayfanın kendi yoluyla saklar (yönlenen adres tekrar istenmesin). */
function rememberTree(page: ArabamListPage, requested?: string): void {
  const entry = { at: Date.now(), tree: page.categoryTree || [], absolutePath: page.absolutePath ?? null };
  if (requested) treeCache.set(requested, entry);
  if (entry.absolutePath && entry.tree.length) treeCache.set(entry.absolutePath, entry);
}

type TreeOutcome = { kind: "ok"; tree: ArabamCategoryNode[]; absolutePath: string | null } | { kind: "blocked" | "error"; reason: string };

async function fetchTree(path: string, counter: { requests: number }): Promise<TreeOutcome> {
  const hit = treeCache.get(path);
  if (hit && Date.now() - hit.at < TREE_TTL_MS) return { kind: "ok", tree: hit.tree, absolutePath: hit.absolutePath };
  const res = await fetchListPage(`https://www.arabam.com/ikinci-el/${path}`);
  counter.requests++;
  if (res.kind !== "ok") return res;
  rememberTree(res.page, path);
  return { kind: "ok", tree: res.page.categoryTree || [], absolutePath: res.page.absolutePath ?? null };
}

/**
 * Markanın bu kategorideki modelleri: tahmini marka adresinin ağacı, artı kategori sayfasında markaya karşılık gelen diğer
 * düğümlerin ağaçları (adı farklı yazılmış marka, ör. "DS Automobiles"; ya da eski/yeni adla iki ayrı marka).
 */
async function brandModels(category: string, brand: string, counter: { requests: number }): Promise<TreeOutcome> {
  const guess = `${category}/${slug(brand)}`;
  const inCategory = (tree: ArabamCategoryNode[]) => tree.filter((n) => n.level === 3 && n.path.startsWith(`${category}/`));
  const first = await fetchTree(guess, counter);
  if (first.kind !== "ok") return first;
  const models = first.absolutePath === guess ? inCategory(first.tree) : [];
  const root = await fetchTree(category, counter);
  if (root.kind !== "ok") return root;
  for (const node of findBrandNodes(root.tree, brand)) {
    if (node.path === guess) continue;
    const brandPage = await fetchTree(node.path, counter);
    if (brandPage.kind !== "ok") return brandPage;
    if (brandPage.absolutePath === node.path) models.push(...inCategory(brandPage.tree));
  }
  return { kind: "ok", tree: models, absolutePath: null };
}

/**
 * Tahmini adres tutmayınca ailenin model sayfasını kaynağın kendi kategori ağacından bulur. Marka ya da model adı
 * kaynakta farklı yazılmış olabilir ("DS" → "DS Automobiles", "Countryman" → "Cooper Countryman"). Kategoriler sırayla
 * aranır; "sonu bizim ad" kuralı yalnızca hiçbir kategoride aynı ad yoksa ve tüm kategorilerde tek aday varsa uygulanır.
 */
export async function resolveFromCategoryTree(
  family: Pick<ArabamListSweepDoc, "brand" | "model">,
  categories: string[],
  counter: { requests: number }
): Promise<{ kind: "ok"; node: ArabamCategoryNode | null } | { kind: "blocked" | "error"; reason: string }> {
  const union: ArabamCategoryNode[] = [];
  for (const category of categories) {
    const models = await brandModels(category, family.brand, counter);
    if (models.kind !== "ok") return models;
    const node = findModelNode(models.tree, family.brand, family.model);
    if (node) return { kind: "ok", node };
    union.push(...models.tree);
  }
  return { kind: "ok", node: findModelNode(union, family.brand, family.model, { allowSuffix: true }) };
}

/** Sayfadaki ilanların hepsi tek model yolundaysa ve aranan aileye aitse o yolu döndürür. */
export function matchModelPath(page: ArabamListPage, brand: string, model: string): string | null {
  const paths = new Set(page.docs.map((d) => d.modelPath).filter((p): p is string => Boolean(p)));
  if (page.docs.length === 0 || paths.size !== 1) return null;
  const path = [...paths][0];
  const last = path.split("/").pop() || "";
  const brandSlug = slug(brand);
  const wanted = `${brandSlug}-${slug(model)}`;
  if (!last.startsWith(`${brandSlug}-`)) return null;
  // Kaynak yalnızca "serisi" ekini kısaltıyor ("mercedes-benz-c-serisi" → "mercedes-benz-c"). Başka kısaltma
  // kabul edilmez: "toyota-corolla-cross" isteği "toyota-corolla" sayfasına düşerse Corolla'nın kasa tipi
  // (sedan) Corolla Cross ilanlarına yazılırdı.
  return last === wanted || wanted === `${last}-serisi` ? path : null;
}

/** Ad karşılaştırması için kelimeler: aksan, harf ve tire farkı yok; sondaki "serisi/series/class" atılır ("G Serisi" = "G"). */
const nameTokens = (text: string) => slug(text).replace(/-(serisi|series|class)$/, "").split("-").filter(Boolean);
const nameKey = (text: string) => nameTokens(text).join("");

/**
 * Kaynağın kategori ağacında markanın düğümleri: aynı ad (bizdeki takma adlarıyla birlikte; kaynak eski ve yeni adı ayrı
 * listeleyebilir, ör. SsangYong ve KG Mobility); yoksa kaynağın adı bizim adımızla başlıyor ve tek adaysa ("DS" →
 * "DS Automobiles"). Emin değilse boş.
 */
export function findBrandNodes(tree: ArabamCategoryNode[], brand: string): ArabamCategoryNode[] {
  const brands = tree.filter((n) => n.level === 2);
  const keys = new Set([brand, ...brandStorageAliases(brand)].map(nameKey).filter(Boolean));
  const exact = brands.filter((n) => keys.has(nameKey(n.name)));
  if (exact.length) return exact.slice(0, 3);
  const ours = nameTokens(brand);
  const starts = brands.filter((n) => {
    const t = nameTokens(n.name);
    return ours.length > 0 && t.length > ours.length && ours.every((w, i) => t[i] === w);
  });
  return starts.length === 1 ? starts : [];
}

/**
 * Kaynağın kategori ağacında (marka sayfası) ailenin model düğümü; emin değilse null:
 *  1. aynı ad ("C-Elysée", "G Serisi" = "G"),
 *  2. ad marka ön ekiyle yazılmış ("7 Crossback" = "DS 7 Crossback"),
 *  3. (allowSuffix) bizim ad kaynağın adının SONU ve tek aday ("Countryman" = "Cooper Countryman"). Sonuna kelime
 *     eklenmiş ad kabul edilmez: "Corolla Cross" ve "Ioniq 5" başka araçtır.
 */
export function findModelNode(
  tree: ArabamCategoryNode[],
  brand: string,
  model: string,
  options: { allowSuffix?: boolean } = {}
): ArabamCategoryNode | null {
  const models = tree.filter((n) => n.level === 3);
  const wanted = nameKey(model);
  const brandKey = nameKey(brand);
  if (!wanted || wanted === brandKey) return null;
  const only = (list: ArabamCategoryNode[]) => (list.length === 1 ? list[0] : null);
  const exact = models.filter((n) => nameKey(n.name) === wanted);
  if (exact.length) return only(exact);
  const prefixed = models.filter((n) => nameKey(n.name) === brandKey + wanted || brandKey + nameKey(n.name) === wanted);
  if (prefixed.length) return only(prefixed);
  if (!options.allowSuffix) return null;
  const ours = nameTokens(model);
  return only(
    models.filter((n) => {
      const t = nameTokens(n.name);
      return t.length > ours.length && ours.every((w, i) => t[t.length - ours.length + i] === w);
    })
  );
}

export interface ListApplyResult {
  matched: number;
  /**
   * Bulunanlardan gerçekten kontrol bekleyenler (7+ gündür canlı teyit edilmemiş ya da vitesi doğrulanmamış). Liste
   * taramasının verimi budur: yakında teyit edilmiş ilanı yeniden görmek tazelik kazandırmaz.
   */
  needed: number;
  /** Daha önce "listede görünmedi" diye öne alınmış ama bu sayfada görülen ilanlar (o işaretin yanılma ölçüsü). */
  missingSeen: number;
  /** Vitesi veritabanındakinden farklı çıkan (tahmini yanlış olan) ilanlar. */
  corrected: number;
  priceChanged: number;
  /** Bizde arşivde olup kaynakta yayında görünenler: ilan sayfasından yeniden kontrol edilecek. */
  recheck: number;
}

/** Liste sayfasında görülen ilan kontrol bekliyor muydu? (needsListCheckExpr ile aynı ölçüt, belge üstünde.) */
export function neededListCheck(
  car: { lastVerifiedAt?: Date | null; featuresVerifiedAt?: Date | null; verifiedFeatures?: string[] | null },
  now: Date
): boolean {
  const gearUnverified = !car.featuresVerifiedAt && !(car.verifiedFeatures || []).includes("transmission");
  const seenAt = car.lastVerifiedAt ? new Date(car.lastVerifiedAt).getTime() : 0;
  return gearUnverified || seenAt < now.getTime() - LIST_STALE_MS;
}

/** Sayfadaki bizde olan ilanlara gerçek vites/yakıt/renk/km/fiyatı yazar ve onları "canlı" işaretler. */
export async function applyListDocs(docs: ArabamListDoc[], now = new Date()): Promise<ListApplyResult> {
  const out: ListApplyResult = { matched: 0, needed: 0, missingSeen: 0, corrected: 0, priceChanged: 0, recheck: 0 };
  if (docs.length === 0) return out;
  const byExternal = new Map(docs.map((d) => [`arabam-${d.id}`, d]));
  const cars = await Car.find({ sourceSite: "arabam", externalId: { $in: [...byExternal.keys()] } })
    .select(
      "_id externalId status removedReason price mileage brand model title description features.transmission priceHistory " +
        "lastVerifiedAt featuresVerifiedAt verifiedFeatures listMissingAt"
    )
    .lean<
      Array<{
        _id: Types.ObjectId;
        externalId: string;
        status: string;
        removedReason?: string;
        price: number;
        mileage: number;
        brand?: string;
        model?: string;
        title?: string;
        description?: string;
        features?: { transmission?: string };
        priceHistory?: Array<{ price: number }>;
        lastVerifiedAt?: Date;
        featuresVerifiedAt?: Date;
        verifiedFeatures?: string[];
        listMissingAt?: Date;
      }>
    >();

  const ops: any[] = [];
  const priceUpdates: Array<{ id: Types.ObjectId; price: number; oldPrice: number }> = [];
  const recheckIds: Types.ObjectId[] = [];
  for (const car of cars) {
    const doc = byExternal.get(car.externalId);
    if (!doc) continue;
    if (car.status === "removed") {
      // Yalnızca otomatik arşivlenen (yönetici, şikâyet ya da kapsam dışı diye kaldırılmamış) ilan yeniden kontrole alınır.
      if (/^arabam/i.test(car.removedReason || "") && !isPermanentRemoval(car.removedReason)) recheckIds.push(car._id);
      continue;
    }
    if (car.status !== "active") continue;
    out.matched++;
    if (neededListCheck(car, now)) out.needed++;
    if (car.listMissingAt) out.missingSeen++;

    const set: Record<string, unknown> = { lastVerifiedAt: now, lastVerifyAttemptAt: now };
    const keys: string[] = [];
    if (doc.transmission) {
      // Başlıktaki DSG/DCT/EDC gibi adlar liste verisindeki "yarı otomatik" yazımını otomatiğe çevirir (bkz. normalizeVehicleTransmission).
      set["features.transmission"] = normalizeVehicleTransmission(doc.transmission, { brand: car.brand, model: car.model, title: car.title, description: car.description }) ?? doc.transmission;
      keys.push("transmission");
      // Düzeltme: kayıtlı (bilinen) değer farklıydı. Bilinmiyordu ise yalnızca doğrulanmış sayılır.
      if (!isUnknownFeature(car.features?.transmission) && doc.transmission !== car.features?.transmission) out.corrected++;
    }
    if (doc.fuelType) {
      set["features.fuelType"] = doc.fuelType;
      keys.push("fuelType");
    }
    if (doc.color) {
      set["features.color"] = doc.color;
      keys.push("color");
    }
    if (doc.mileage && doc.mileage < 2_000_000 && Math.abs(doc.mileage - (car.mileage || 0)) > 50) set.mileage = doc.mileage;
    const cls = classFromSourceCategory(doc.modelPath);
    if (cls && cls !== "excluded") set.vehicleClass = cls;
    // Fiyat ayrıştırma hatasına karşı aynı alt/üst sınır (bkz. verify-listing sanitizeRefresh).
    if (doc.price && car.price > 0 && doc.price !== car.price && isAcceptableScrapedPrice(car.price, car.priceHistory?.[0]?.price, doc.price)) {
      priceUpdates.push({ id: car._id, price: doc.price, oldPrice: car.price });
    }
    ops.push({
      updateOne: {
        filter: { _id: car._id },
        update: {
          $set: set,
          $unset: { missingSince: 1, missingChecks: 1, lastVerifyStatus: 1, verifyPriorityAt: 1, listMissingAt: 1 },
          ...(keys.length ? { $addToSet: { verifiedFeatures: { $each: keys } } } : {}),
        },
        timestamps: false,
      },
    });
  }

  if (ops.length) await Car.bulkWrite(ops, { ordered: false });
  if (recheckIds.length) {
    await Car.updateMany({ _id: { $in: recheckIds } }, { $set: { needsRecheck: true } }, { timestamps: false });
    out.recheck = recheckIds.length;
  }
  // Fiyat değişimi fiyat geçmişine ve favori bildirimine de işlenir (saveListing ile aynı davranış).
  for (const u of priceUpdates) {
    try {
      const car = await Car.findById(u.id);
      if (!car || car.price !== u.oldPrice) continue;
      car.price = u.price;
      car.priceHistory.push({ price: u.price, recordedAt: now });
      await car.save();
      out.priceChanged++;
      if (u.price < u.oldPrice) await notifyFavoritePriceDrop(car, u.oldPrice).catch(() => {});
    } catch {
      // tek ilanın fiyatı yazılamazsa diğerleri devam eder
    }
  }
  return out;
}

/** Modelin kasa tipi tek tipse ailedeki ilanlarımıza yazar. */
async function applyFamilyBodyType(family: ArabamListSweepDoc, page: ArabamListPage): Promise<string | null> {
  const label = dominantBodyType(page.bodyTypes, normalizeBodyType);
  if (!label) return null;
  await Car.updateMany(
    {
      sourceSite: "arabam",
      status: "active",
      brand: { $in: brandStorageAliases(family.brand).map((b) => new RegExp(`^${turkishSearchRegex(b)}$`, "i")) },
      model: modelFamilyRegex(family.model, family.brand),
    },
    { $set: { "features.bodyType": label }, $addToSet: { verifiedFeatures: "bodyType" } },
    { timestamps: false }
  );
  return label;
}

/** Sayfası açılamayan aileyi bekletir (engel değil, sayfaya özgü hata) ki sıra aynı aileye takılmasın. */
async function deferFamily(key: string, reason: string, now: Date): Promise<void> {
  const firstLine = reason.split("\n")[0].slice(0, 160);
  await ArabamListSweep.updateOne(
    { key },
    { $set: { skipUntil: new Date(now.getTime() + skipMsForError(reason)), note: `Sayfa açılamadı: ${firstLine}` } }
  );
}

/**
 * Tur baştan sona gezildi mi? Hüküm (listede görünmeyen ilanı öne alma) yalnızca eksiksiz turda verilir: tur 1. sayfadan
 * başlamış, kaynağın bildirdiği toplamın en az %90'ı görülmüş (kaynak sayfa sınırı koyarsa ya da sayfa atlanırsa toplam
 * tutmaz) ve tur 3 günden kısa sürmüş olmalı (uzun turda ilanlar sayfalar arasında kayar).
 */
export function sweepCompleteForMissing(sweep: { startedAt?: Date | null; seen: number; total?: number | null }, now: Date): boolean {
  if (!sweep.startedAt || !(sweep.total && sweep.total > 0) || sweep.seen <= 0) return false;
  if (now.getTime() - new Date(sweep.startedAt).getTime() > SWEEP_MAX_SPAN_MS) return false;
  return sweep.seen >= sweep.total * 0.9;
}

/** Ailenin anahtarı (refreshListSweepPlan ile aynı: "marka|model-ailesi"). */
export function familyKeyOf(brand?: string | null, model?: string | null): string | null {
  const b = normalizeBrand(brand || "");
  const key = modelFamilyKey(model, b);
  return b && key ? `${slug(b)}|${key}` : null;
}

type MissingCandidate = { _id: Types.ObjectId; brand?: string; model?: string; vehicleClass?: string };

/**
 * Tur boyunca liste sayfalarında görünmeyen aile ilanları. Aile üyeliği plandaki anahtarla birebir aynı ölçütle seçilir
 * (adı benzeyen başka model, ör. Corolla/Corolla Cross, karışmaz); kaynak modeli başka bir üst kategoride listeliyorsa
 * (otomobil ↔ arazi-suv) o ilanlar hüküm dışı kalır.
 */
export function pickListMissing(rows: MissingCandidate[], familyKey: string, pathClass: string): Types.ObjectId[] {
  return rows.filter((r) => r.vehicleClass === pathClass && familyKeyOf(r.brand, r.model) === familyKey).map((r) => r._id);
}

/**
 * Eksiksiz bir turun sonunda, tur başladıktan sonra hiçbir yoldan (liste sayfası, ilan sayfası) canlı görülmemiş aile
 * ilanlarını "listede görünmedi" diye işaretler. Arşivlemez: işaret bekçinin ilan sayfası kontrolünü bu ilanlara yöneltir
 * (rastgele en eski ilan yerine satılmış olma ihtimali yüksek olanlar). Sitemap'te görünmemek bu kadar güçlü değildi
 * (20 ilandan 16'sı canlıydı); liste sayfası ise aynı modelin yayındaki bütün ilanlarını sayfa sayfa gösterir.
 */
async function markListMissing(family: ArabamListSweepDoc, path: string, startedAt: Date, now: Date): Promise<number> {
  const pathClass = classFromSourceCategory(path);
  if (!pathClass || pathClass === "excluded") return 0;
  const rows = await Car.find({
    sourceSite: "arabam",
    status: "active",
    brand: { $in: brandStorageAliases(family.brand).map((b) => new RegExp(`^${turkishSearchRegex(b)}$`, "i")) },
    vehicleClass: pathClass,
    createdAt: { $lt: startedAt },
    $or: [{ lastVerifiedAt: { $exists: false } }, { lastVerifiedAt: { $lt: startedAt } }],
    listMissingAt: { $exists: false },
  })
    .select("_id brand model vehicleClass")
    .maxTimeMS(15000)
    .lean<MissingCandidate[]>();
  const ids = pickListMissing(rows, family.key, pathClass);
  if (ids.length === 0) return 0;
  const res = await Car.updateMany(
    { _id: { $in: ids }, status: "active", listMissingAt: { $exists: false } },
    { $set: { listMissingAt: now } },
    { timestamps: false }
  );
  return res.modifiedCount || 0;
}

export interface ListSweepStepResult {
  /** Bir sayfa çekildi mi (çekilecek uygun aile yoksa false). */
  picked: boolean;
  blocked: boolean;
  failed: boolean;
  requests: number;
  matched: number;
  /** Bulunanlardan kontrol bekleyenler (verim ölçüsü, bkz. ListApplyResult.needed). */
  needed: number;
  corrected: number;
  /** Tur bittiyse listede görünmeyip kontrol sırasında öne alınan ilan sayısı. */
  missingMarked: number;
  /** Önceden "listede görünmedi" denip bu sayfada görülen ilanlar. */
  missingSeen: number;
  message: string;
}

/**
 * Bekçinin bir adımı: sıradaki ailenin bir sonraki liste sayfasını çeker ve işler. Model sayfasının yolu ilk kez
 * aranıyorsa önce tahmini adres (en fazla iki kategori), tutmazsa kaynağın kategori ağacı denenir.
 */
export async function runListSweepStep(now = new Date()): Promise<ListSweepStepResult> {
  const base: ListSweepStepResult = {
    picked: false,
    blocked: false,
    failed: false,
    requests: 0,
    matched: 0,
    needed: 0,
    corrected: 0,
    missingMarked: 0,
    missingSeen: 0,
    message: "",
  };

  const plan = await ArabamListSweep.findOne({ key: "__plan__" }).select("lastFetchedAt").lean<{ lastFetchedAt?: Date }>();
  if (!plan?.lastFetchedAt || now.getTime() - new Date(plan.lastFetchedAt).getTime() > LIST_SWEEP.replanMs) {
    await refreshListSweepPlan(now);
  }

  // Yarıda kalmış tur, ailede doğrulanmamış ilan kalmasa da bitirilir (bkz. pickFamily).
  const families = await ArabamListSweep.find({ $or: [{ unverified: { $gt: 0 } }, { sweepStartedAt: { $ne: null } }] }).lean<ArabamListSweepDoc[]>();
  const family = pickFamily(families, now);
  if (!family) return { ...base, message: "Liste taraması için verimli model kalmadı." };
  const label = `${family.brand} ${family.model}`;

  let path = family.path || null;
  let page: ArabamListPage | null = null;
  let pageNo = family.nextPage || 1;
  let requests = 0;
  let resolvedByTree = false;

  if (!path) {
    pageNo = 1;
    const familySlug = `${slug(family.brand)}-${slug(family.model)}`;
    const categories = LIST_CATEGORIES[family.vehicleClass || "otomobil"] || [];
    if (categories.length === 0) {
      await ArabamListSweep.updateOne(
        { key: family.key },
        { $set: { skipUntil: new Date(now.getTime() + LIST_SWEEP.notFoundRetryMs), note: "Bu araç tipinde model liste sayfası taranmıyor" } }
      );
      return { ...base, picked: true, message: `${label}: bu araç tipinde liste taraması yok, atlandı.` };
    }
    for (const category of categories) {
      const requested = `${category}/${familySlug}`;
      const res = await fetchListPage(`https://www.arabam.com/ikinci-el/${requested}`);
      requests++;
      if (res.kind !== "ok") {
        if (res.kind === "error") await deferFamily(family.key, res.reason, now);
        return { ...base, picked: true, requests, blocked: res.kind === "blocked", failed: res.kind === "error", message: `${label}: ${res.reason}` };
      }
      rememberTree(res.page, requested);
      // Kaynak sayfanın kendi yolunu söylüyor: istenen yolsa sayfa o modelindir (sessizce markaya düşmediyse).
      const found = res.page.absolutePath === requested ? requested : matchModelPath(res.page, family.brand, family.model);
      if (found) {
        path = found;
        page = res.page;
        break;
      }
    }
    if (!path) {
      const counter = { requests: 0 };
      const resolved = await resolveFromCategoryTree(family, categories, counter);
      requests += counter.requests;
      if (resolved.kind !== "ok") {
        if (resolved.kind === "error") await deferFamily(family.key, resolved.reason, now);
        return { ...base, picked: true, requests, blocked: resolved.kind === "blocked", failed: resolved.kind === "error", message: `${label}: ${resolved.reason}` };
      }
      if (resolved.node) {
        path = resolved.node.path;
        resolvedByTree = true;
      }
    }
    if (!path) {
      await ArabamListSweep.updateOne(
        { key: family.key },
        { $set: { skipUntil: new Date(now.getTime() + LIST_SWEEP.notFoundRetryMs), note: "Kaynakta model sayfası bulunamadı" } }
      );
      return { ...base, picked: true, requests, message: `${label}: kaynakta model sayfası bulunamadı, 30 gün atlanacak.` };
    }
  }

  if (!page) {
    const res = await fetchListPage(`https://www.arabam.com/ikinci-el/${path}${pageNo > 1 ? `?page=${pageNo}` : ""}`);
    requests++;
    if (res.kind !== "ok") {
      if (res.kind === "error") await deferFamily(family.key, res.reason, now);
      return { ...base, picked: true, requests, blocked: res.kind === "blocked", failed: res.kind === "error", message: `${label} s.${pageNo}: ${res.reason}` };
    }
    page = res.page;
  }

  const applied = await applyListDocs(page.docs, now);
  const bodyType = pageNo === 1 && page.bodyTypes.length ? await applyFamilyBodyType(family, page) : null;

  const totalPages = page.totalPages ?? family.totalPages ?? null;
  const done = page.docs.length === 0 || (totalPages !== null && pageNo >= totalPages);

  // Tur takibi: 1. sayfa turu başlatır; görülen ilanlar toplanır, tur bitince eksiksizse görünmeyenler öne alınır.
  const first = pageNo === 1;
  const sweepStartedAt = first ? now : family.sweepStartedAt ? new Date(family.sweepStartedAt) : null;
  const sweepSeen = (first ? 0 : family.sweepSeen || 0) + page.docs.length;
  const sweepTotal = first ? page.total : family.sweepTotal ?? null;
  let missingMarked = 0;
  if (done && sweepStartedAt && sweepCompleteForMissing({ startedAt: sweepStartedAt, seen: sweepSeen, total: sweepTotal }, now)) {
    missingMarked = await markListMissing(family, path, sweepStartedAt, now).catch(() => 0);
  }

  await ArabamListSweep.updateOne(
    { key: family.key },
    {
      $set: {
        path,
        total: page.total ?? family.total ?? null,
        totalPages,
        nextPage: done ? 1 : pageNo + 1,
        lastFetchedAt: now,
        sweepStartedAt: done ? null : sweepStartedAt,
        sweepSeen: done ? 0 : sweepSeen,
        sweepTotal: done ? null : sweepTotal,
        ...(done ? { lastMissingMarked: missingMarked } : {}),
        ...(bodyType ? { bodyType } : {}),
        ...(done ? { skipUntil: new Date(now.getTime() + LIST_SWEEP.revisitMs), note: "Tüm sayfalar gezildi" } : { note: "" }),
      },
      // Yalnızca kontrol bekleyen ilanlar düşülür: yakında teyit edilmişi yeniden görmek ailenin oranını düşürmemeli.
      $inc: { pagesFetched: 1, matched: applied.matched, unverified: -Math.min(applied.needed, family.unverified) },
    }
  );

  const ratioText = page.total ? ` (kaynakta ${page.total.toLocaleString("tr-TR")} ilan)` : "";
  return {
    ...base,
    picked: true,
    requests,
    matched: applied.matched,
    needed: applied.needed,
    corrected: applied.corrected,
    missingMarked,
    missingSeen: applied.missingSeen,
    message:
      `Liste: ${label} s.${pageNo}${totalPages ? `/${totalPages}` : ""}${ratioText}: ${page.docs.length} ilandan ${applied.matched} bizde ` +
      `(${applied.needed} kontrol bekliyordu), ${applied.corrected} vites düzeltildi` +
      (resolvedByTree ? `, model sayfası kaynağın kategori ağacından bulundu (${path})` : "") +
      (applied.priceChanged ? `, ${applied.priceChanged} fiyat güncellendi` : "") +
      (applied.recheck ? `, ${applied.recheck} arşivdeki ilan yeniden kontrole alındı` : "") +
      (applied.missingSeen ? `, ${applied.missingSeen} "listede yok" işaretli ilan görüldü` : "") +
      (bodyType ? `, kasa tipi ${bodyType} yazıldı` : "") +
      (done && missingMarked ? ` | tur bitti: ${missingMarked} ilan listede görünmedi, kontrol sırasında öne alındı` : ""),
  };
}
