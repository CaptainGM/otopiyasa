import { buildDescDamage, descDamageOutdated } from "@/lib/damage-effective";
import os from "node:os";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { Car } from "@/models/Car";
import { computeListingFair } from "@/lib/market-fair";
import { isPlausibleListingPrice, isPlausibleMileage } from "@/lib/price-plausibility";
import { isAcceptableScrapedPrice } from "@/lib/scraper/price-guard";
import { loadPriceSanity } from "@/lib/price-sanity-data";
import { loadSegmentCap } from "@/lib/segment-cap-data";
import { isAboveSegmentCap } from "@/lib/segment-cap";
import {
  arabamAdapter,
  demoImportAdapter,
  otomerkeziAdapter,
  sahibindenAdapter,
  vavacarsAdapter,
  otoplusAdapter,
  carvakAdapter,
  otokocAdapter,
  dodAdapter,
  ikinciyeniAdapter,
  scrapeArabamForBrands,
  scrapeArabamForQuotas,
  scrapeArabamForMarketYears,
  refetchArabamDetails,
  fetchArabamByHrefs,
  collectRecentArabamHrefs,
  familyBaseUrl,
  type QuotaOutcome,
  createDetailFetchStats,
  arabamModelSlug,
  POPULAR_BRANDS,
  verifyKnownArabamListings,
} from "@/lib/scraper/adapters";
import { deadFamilyRetryDays, judgeAttempt, lastSlug, RETRY_DAYS, type AttemptReason } from "@/lib/scraper/model-page";
import { collectFamilyCandidates, type FamilySlugTarget } from "@/lib/scraper/sitemap-family";
import { reportEvent, reportProgress } from "@/lib/scraper/progress";
import { describeQueueMix, formatVerifyLine, titleFromHref, type QueueMix, type SaveDetail } from "@/lib/scraper/verify-line";
import { normalizeBrand, normalizeBrandModel } from "@/lib/normalize-brand";
import { notifyFavoritePriceDrop } from "@/lib/price-alerts";
import { checkSubscriptions } from "@/lib/subscriptions";
import { ScrapeAdapter, ScrapeJobResult, ScrapedListing, OnListing } from "@/lib/scraper/types";
import { LIFECYCLE, archiveListings, breakerTripped, markVerifyAttempt } from "@/lib/scraper/listing-lifecycle";
import { fetchDetailPatch, isDetailSource, mergeDetailIntoListing, shouldReplaceDetailDescription } from "@/lib/scraper/enrich-detail";
import { isPermanentRemoval, knownFeatureUpdates, PLATFORM_SCOPE_REASON } from "@/lib/scraper/feature-merge";
import { outOfScopeReason, vehicleClassOf } from "@/lib/vehicle-scope";
import { fuelWithTitleHint } from "@/lib/normalize-fuel";
import { normalizeCity } from "@/lib/normalize-city";
import { verifiedCityUpdate } from "@/lib/scraper/city-merge";
import { normalizeVehicleTransmission } from "@/lib/vehicle-attrs";
import { isIncompleteRemoval, lacksGallery } from "@/lib/scraper/listing-quality";
import { isPlaceholderDescription } from "@/lib/listing-content";
import { isDamagePartsUpgrade } from "@/lib/scraper/browser-scrape";
import { mergeSourceSpecs } from "@/lib/spec-fill";
import { ListingSource } from "@/types";
import { PUBLIC_LISTING_FILTER } from "@/lib/listing-visibility";
import { invalidateMarketSegments, SEGMENT_TARGET_SAMPLE, selectSparseMarketSegments } from "@/lib/market-price";
import { modelFamily, modelFamilyKey, modelFamilyRegex, modelNameKey } from "@/lib/model-family";
import { RareModelAttempt } from "@/models/RareModelAttempt";
import { ArabamCatalog, type ArabamCatalogDoc } from "@/models/ArabamCatalog";
import { DAY_MS, familyId, planRareLevel, selectRareFamilies, type SegmentCount } from "@/lib/scraper/rare-models";
import { planPopularRecent, RECENT_ROUND_CAP, recentAttemptRetryDays, type FamilyStanding } from "@/lib/scraper/popular-recent";
import { setArabamPace } from "@/lib/scraper/rate-limit";

/** Sunucu üzerinden yapılan Arabam taramalarında ilan arası temel bekleme (ms); bekçiyle aynı insansı ritim. */
const SERVER_ARABAM_PACE_MS = 6000;

function pickAdapters(source: "sahibinden" | "arabam" | "otomerkezi" | "vavacars" | "otoplus" | "carvak" | "otokoc" | "dod" | "ikinciyeni" | "all"): ScrapeAdapter[] {
  if (source === "sahibinden") return [sahibindenAdapter];
  if (source === "arabam") return [arabamAdapter];
  if (source === "otomerkezi") return [otomerkeziAdapter];
  if (source === "vavacars") return [vavacarsAdapter];
  if (source === "otoplus") return [otoplusAdapter];
  if (source === "carvak") return [carvakAdapter];
  if (source === "otokoc") return [otokocAdapter];
  if (source === "dod") return [dodAdapter];
  if (source === "ikinciyeni") return [ikinciyeniAdapter];

  // Dağıtık rotasyon: Hızlı ve temiz kurumsal kaynaklar (Otokoç, VavaCars, Otoplus, DOD vb.)
  // arasına yayılarak Arabam'a tek seferde aşırı yük binmesi ve Cloudflare tetiklenmesi önlenir.
  // İkinciyeni "hepsi"nde yok: kaynak boş veri döndürüyor ve erişimi reddediyor (7/24 motorda da kapalı). Yalnızca
  // açıkça istenirse (source: "ikinciyeni") denenir.
  return [
    otokocAdapter,
    vavacarsAdapter,
    otoplusAdapter,
    dodAdapter,
    otomerkeziAdapter,
    carvakAdapter,
    arabamAdapter,
  ];
}


function hasImages(listing: ScrapedListing): boolean {
  return Array.isArray(listing.images) && listing.images.length > 0;
}

export type SaveResult = "inserted" | "updated" | "reactivated" | "unchanged" | "skipped";

/** Değişmeyen ilanda "canlı görüldü" yazımını seyreltmek için (her keşif turunda yazmasın). */
const SEEN_WRITE_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Kaynakta görülen bir ilanı kaydeder. Kaynakta görüldüğü için ilan aynı zamanda
 * "canlı teyit edildi" sayılır (lastVerifiedAt). `markVerified: false` toplu
 * işaretleme yapan çağıranlar (envanter senkronu) içindir.
 */
export async function saveListing(
  listing: ScrapedListing,
  options: { markVerified?: boolean; onDetail?: (detail: SaveDetail) => void } = {}
): Promise<SaveResult> {
  const markVerified = options.markVerified !== false;
  // Kaynaklar marka/model, yakıt ve ili farklı yazıyor ("Mercedes" + "- Benz C 180", "Benzin & LPG",
  // "Elaziğ"...); tek yazımla saklanır.
  listing = {
    ...listing,
    ...normalizeBrandModel(listing.brand, listing.model),
    city: listing.city ? normalizeCity(listing.city) : listing.city,
    features: {
      ...listing.features,
      fuelType: fuelWithTitleHint(listing.features?.fuelType, listing.title, listing.model),
      transmission:
        normalizeVehicleTransmission(listing.features?.transmission, {
          brand: listing.brand,
          model: listing.model,
          title: listing.title,
          description: listing.description,
        }) || listing.features?.transmission,
    },
  };
  const now = new Date();
  const isPlaceholder = (value?: string | null) => {
    const normalized = (value || "").trim().toLocaleLowerCase("tr-TR").replace(/ı/g, "i");
    return !normalized || ["bilinmiyor", "belirtilmemis", "model", "-", "n/a"].includes(normalized);
  };
  const currentYear = new Date().getFullYear();
  const hasValidYear = Number.isInteger(listing.year) && listing.year >= 1950 && listing.year <= currentYear + 1;
  let existing = await Car.findOne({
    sourceSite: listing.sourceSite,
    externalId: listing.externalId,
  });
  let existingByAlias = false;
  if (listing.identityAliases?.length) {
    const aliases = await Car.find({
      sourceSite: listing.sourceSite,
      externalId: { $in: listing.identityAliases },
    })
      .select("_id externalId listingUrl")
      .limit(10)
      .lean<Array<{ _id: unknown; externalId: string; listingUrl?: string }>>();
    if (!existing && aliases.length > 0) {
      existing = await Car.findById(aliases[0]._id);
      existingByAlias = Boolean(existing);
    } else if (existing) {
      const duplicateIds = aliases
        .filter((alias) => alias.listingUrl === listing.listingUrl)
        .map((alias) => alias._id);
      if (duplicateIds.length > 0) {
        await archiveListings(duplicateIds as any[], listing.sourceSite + ": kaynak kimliği eşlendi; yinelenen kayıt", now);
      }
    }
  }

  // Platform kapsamı (bkz. vehicle-scope.ts): ATV/UTV, deniz/hava aracı, kiralık ve araç olmayan ilanlar hiçbir
  // kaynaktan eklenmez; daha önce eklenmişse arşive alınır. Kapsamdaki her ilanın bir araç tipi vardır.
  const scopeInput = {
    brand: listing.brand,
    model: listing.model,
    title: listing.title,
    bodyType: listing.features?.bodyType,
    sourceCategory: listing.sourceCategory,
  };
  const scope = outOfScopeReason(scopeInput);
  const vehicleClass = vehicleClassOf(scopeInput);
  if (scope) {
    if (existing && existing.status !== "removed") {
      await archiveListings([existing._id], `${listing.sourceSite}: ${PLATFORM_SCOPE_REASON} (${scope})`, now);
    }
    return "skipped";
  }

  if (existing) {
    // "Eksik" diye arşive alınmış ilanı, liste sayfası yine tek fotoğraf veriyorsa geri açma.
    if (existing.status === "removed" && isIncompleteRemoval(existing.removedReason) && lacksGallery(listing.sourceSite, listing.images)) {
      return "unchanged";
    }
    // Yöneticinin elle kaldırdığı ya da kapsam dışı diye arşivlenen ilan, kaynakta görülse de geri açılmaz.
    if (existing.status === "removed" && isPermanentRemoval(existing.removedReason)) {
      return "unchanged";
    }
    // Detayı ilan sayfasından tamamlanmış kurumsal ilanlarda liste sayfasındaki şablon açıklama,
    // tek fotoğraf ve "Belirtilmemiş" alanlar zengin veriyi ezmemeli (aksi hâlde her tarama
    // galeriyi ve açıklamayı geri siliyordu).
    const detailKept = isDetailSource(listing.sourceSite) && Boolean((existing as any).detailCheckedAt);

    const oldPrice = existing.price;
    const descSummaryBefore = (existing as any).descDamage?.summary as string | undefined;
    // Ayrıştırma koruması: fiyat ancak makul bir değişimse kabul edilir (iki fiyatın yan yana okunması 905999885999 gibi
    // devasa değerler üretmişti). Reddedilen fiyat hem ilanı hem fiyat geçmişini değiştirmez.
    const priceAccepted =
      listing.price > 0 && isAcceptableScrapedPrice(existing.price, existing.priceHistory?.[0]?.price, listing.price) && isPlausibleListingPrice(listing.price, vehicleClass);
    const newPrice = priceAccepted ? listing.price : existing.price;
    const priceChanged = existing.price !== newPrice;
    const mileageChanged = listing.mileage > 0 && Math.abs(existing.mileage - listing.mileage) > 50;
    const nextCity = verifiedCityUpdate(existing.city, listing.city, listing.cityVerified);
    // Açıklama: satıcının notu ilan sayfasından boşlukları sadeleştirilerek okunur (bkz. parseArabamDetailHtml), yani aynı metin her okumada
    // aynı çıkar; en küçük değişiklik de (aynı uzunlukta "var" → "yok", telefon numarası) değişiklik sayılır. Eskiden uzunluk farkı 5
    // karakterden azsa görmezden geliniyordu.
    const descChanged = Boolean(
      !detailKept &&
      listing.descriptionVerified === true &&
      listing.description !== existing.description &&
      !isPlaceholderDescription(listing.description, listing.title) &&
      shouldReplaceDetailDescription(existing.description, listing.description)
    );
    // Eski 6 parçalı şemanın 13 parçaya tamamlanması (okuma düzeltmesi) kaydedilir ama "hasar değişti" sayılmaz.
    const partsUpgrade = isDamagePartsUpgrade(existing.damageParts, listing.damageParts || []);
    const damageChanged = Boolean(
      listing.damageParts &&
      listing.damageParts.length > 0 &&
      listing.damageParts.length >= (existing.damageParts?.length ?? 0) &&
      JSON.stringify(listing.damageParts) !== JSON.stringify(existing.damageParts) &&
      !partsUpgrade
    );
    // Hasar kaydı bayrağı ve boya/değişen özeti: eskiden yalnızca başka bir alan da değiştiyse yazılıyordu (bayrak), boya
    // özeti hiç güncellenmiyordu; kaynakta sonradan düzelen ya da eklenen kayıt sitede eski hâliyle kalıyordu.
    // Bilinmeyen değer ("Belirtilmemiş") kayıtlı bilgiyi ezmez. Detay kaynaklarında (Otokoç, DOD, Otoplus, Carvak,
    // Otomerkezi) liste verisinin bayrağı yer tutucudur (sabit false; enrichListing de boşu false yapar): hasar bilgisi
    // yalnızca detay okuyucudan gelir, liste taraması onu tek başına değiştiremez.
    const listOwnsDamage = !isDetailSource(listing.sourceSite);
    const damageFlagChanged = listOwnsDamage && listing.damageFlag !== undefined && Boolean(existing.damageFlag) !== listing.damageFlag;
    const paintChanged = Boolean(
      listOwnsDamage &&
      listing.paintChange &&
      !/belirtilmemi[şs]/i.test(listing.paintChange) &&
      listing.paintChange !== existing.paintChange
    );
    const imagesEnriched = Boolean(
      hasImages(listing) &&
      (listing.images?.length || 0) >= (existing.images?.length || 0) &&
      JSON.stringify(listing.images) !== JSON.stringify(existing.images || [])
    );
    const statusReactivated = existing.status === "removed" && listing.price > 0;
    const identityChanged = existingByAlias && existing.externalId !== listing.externalId;
    // Kaynak adres formatını değiştirdiğinde (ör. VavaCars → tr.vava.cars) kayıt kendini onarsın.
    const urlChanged = Boolean(listing.listingUrl && listing.listingUrl !== existing.listingUrl);

    // Vites/yakıt/kasa/renk: kaynaklar artık yalnızca kendi verisinde yazan değeri ya da "Bilinmiyor" verir (tahmin
    // yok). Bilinen yeni değer yazılır; bilinmeyen değer kayıtlı bilgiyi asla ezmez (eskiden liste sayfasının
    // tahmini, ilan sayfasından okunmuş gerçek değerin üstüne her taramada yeniden yazılıyordu).
    const confirmedKeys = listing.confirmedFeatures || [];
    const storedFeatures = ((existing as any).features || {}) as Record<string, string | undefined>;
    const featureUpdates = knownFeatureUpdates(listing.features as Record<string, unknown>, storedFeatures);
    const featuresChanged = Object.keys(featureUpdates).length > 0;
    const storedVerified: string[] = (existing as any).verifiedFeatures || [];
    const needsVerifyFlag = confirmedKeys.some((key) => !storedVerified.includes(key));

    // Kaynağın kategorisi okunduysa (ilan/liste sayfası) tip kesindir; yoksa yalnızca boş tip doldurulur.
    const classChanged = listing.sourceCategory
      ? (existing as any).vehicleClass !== vehicleClass
      : !(existing as any).vehicleClass;

    const hasAnyChange =
      priceChanged || mileageChanged || descChanged || damageChanged || partsUpgrade || damageFlagChanged || paintChanged || imagesEnriched ||
      statusReactivated || urlChanged || featuresChanged || needsVerifyFlag || classChanged || identityChanged;
    const anyChange = hasAnyChange || Boolean(nextCity);

    // GERÇEKTE HİÇBİR ŞEY DEĞİŞMEDİYSE içerik yazılmaz (updatedAt oynamaz);
    // yalnızca "canlı görüldü" bilgisi seyrek olarak işlenir.
    if (!anyChange) {
      const lastSeen = existing.lastVerifiedAt ? new Date(existing.lastVerifiedAt).getTime() : 0;
      if (markVerified && (existing.missingSince || (existing as any).listMissingAt || now.getTime() - lastSeen > SEEN_WRITE_INTERVAL_MS)) {
        await Car.updateOne(
          { _id: existing._id },
          { $set: { lastVerifiedAt: now, lastVerifyAttemptAt: now }, $unset: { missingSince: 1, missingChecks: 1, verifyPriorityAt: 1, listMissingAt: 1 } },
          { timestamps: false }
        );
      }
      return "unchanged";
    }

    options.onDetail?.({
      priceFrom: priceChanged ? oldPrice : undefined,
      priceTo: priceChanged ? newPrice : undefined,
      mileageFrom: mileageChanged ? existing.mileage : undefined,
      mileageTo: mileageChanged ? listing.mileage : undefined,
      descChanged,
      damageChanged,
      imagesEnriched,
      featuresChanged,
    });

    // Yıl kaynakta okunamadıysa başlıktaki yıl tahmindir (güncel yıl): mevcut başlık korunur.
    if (listing.yearVerified !== false && !isPlaceholder(listing.title) && !/^bilinmiyor(?:\s|$)|^model(?:\s|$)/i.test(listing.title.trim())) existing.title = listing.title;
    if (!isPlaceholder(listing.brand)) existing.brand = listing.brand;
    if (!isPlaceholder(listing.model)) existing.model = listing.model;
    if (identityChanged) existing.externalId = listing.externalId;
    if (hasValidYear && listing.yearVerified !== false) existing.year = listing.year;
    existing.price = newPrice;
    // Fiyat değiştiyse segment tavanı yeniden denetlenir; tavanı aşan mevcut ilan gizlenir, silinmez.
    if (priceChanged) (existing as any).segmentSuspect = isAboveSegmentCap(newPrice, await loadSegmentCap(existing.brand, existing.model));
    if (listing.mileage > 0) existing.mileage = listing.mileage;
    if (nextCity) existing.city = nextCity;
    if (listing.address && listing.cityVerified === true) existing.address = listing.address;
    if (
      listing.descriptionVerified === true &&
      listing.description &&
      !isPlaceholderDescription(listing.description, listing.title) &&
      !detailKept &&
      shouldReplaceDetailDescription(existing.description, listing.description)
    ) {
      existing.description = listing.description;
      (existing as any).descDamage = buildDescDamage(listing.description);
    } else if (existing.description && descDamageOutdated((existing as any).descDamage)) {
      // Açıklamadan hasar okuması eski sürümle yapılmış (ya da hiç yapılmamış): kayıt zaten yazılıyorken tazelenir.
      (existing as any).descDamage = buildDescDamage(existing.description);
    }
    // Açıklamadaki hasar beyanı değiştiyse etkin hasar da değişir: adil değer ve fırsat bayrağı bir sonraki saatlik turda yenilenir.
    if (existing.isModified("descDamage") && (existing as any).descDamage?.summary !== descSummaryBefore) existing.set("market.fairAt", undefined);

    // Galeri hiçbir zaman küçülmez: liste sayfası tek fotoğraf verirken ilan sayfasından gelen galeri korunur.
    if (hasImages(listing) && (listing.images as string[]).length >= (existing.images?.length ?? 0)) {
      existing.images = listing.images as string[];
      existing.imageUrl = listing.imageUrl || (listing.images as string[])[0];
    }
    if (listing.damageFlag !== undefined && !detailKept) existing.damageFlag = listing.damageFlag;
    if (paintChanged) existing.paintChange = listing.paintChange;
    // Hasar durumu değiştiyse adil değer ve fırsat bayrağı 24 saati beklemeden bir sonraki saatlik turda yeniden hesaplanır.
    if (damageFlagChanged || paintChanged) existing.set("market.fairAt", undefined);

    if (
      listing.damageParts &&
      listing.damageParts.length > 0 &&
      listing.damageParts.length >= (existing.damageParts?.length ?? 0)
    ) {
      existing.damageParts = listing.damageParts;
    }
    if (listing.features) {
      for (const [key, value] of Object.entries(featureUpdates)) existing.set(`features.${key}`, value);
      // Motor bilgileri: detayı ilan sayfasından tamamlanmış kurumsal ilanda liste verisi ezmez.
      if (!detailKept || confirmedKeys.length > 0) {
        // Motor hacmi sürüm adına göre kanonikleşir, aralık beygir aralıktan doldurulmuş tam değeri ezmez, kaynağın gerçek
        // değeri doldurma işaretini siler (bkz. lib/spec-fill.ts).
        const lf = listing.features;
        const specs = mergeSourceSpecs(
          (existing as any).features,
          { engineSize: lf.engineSize, horsepower: lf.horsepower, horsepowerRange: lf.horsepowerRange, drivetrain: lf.drivetrain, fuelTank: lf.fuelTank },
          { title: listing.title || existing.title, model: listing.model || existing.model, sourceSite: listing.sourceSite }
        );
        for (const [path, value] of Object.entries(specs.set)) existing.set(path, value);
        for (const path of specs.unset) existing.set(path, undefined);
        if (lf.avgFuelConsumption) existing.set("features.avgFuelConsumption", lf.avgFuelConsumption);
      }
      if (listing.features.avgFuelConsumption) existing.set("features.avgFuelConsumptionSource", "listing");
    }
    existing.listingUrl = listing.listingUrl || existing.listingUrl;
    existing.source = listing.sourceSite;
    if (classChanged) (existing as any).vehicleClass = vehicleClass;
    if (confirmedKeys.length > 0) {
      (existing as any).featuresVerifiedAt = now;
      (existing as any).verifiedFeatures = [...new Set([...storedVerified, ...confirmedKeys])];
    }

    if (priceChanged) {
      existing.priceHistory.push({
        price: newPrice,
        recordedAt: new Date(),
      });
    }

    if (statusReactivated) {
      existing.status = "active";
      existing.removedAt = undefined;
      existing.removedReason = undefined;
      existing.needsRecheck = undefined;
    }
    if (markVerified) {
      existing.lastVerifiedAt = now;
      existing.lastVerifyAttemptAt = now;
      existing.missingSince = undefined;
      existing.missingChecks = undefined;
      (existing as any).verifyPriorityAt = undefined;
      (existing as any).listMissingAt = undefined;
    }

    const damageInfoChanged = damageChanged || damageFlagChanged || paintChanged;
    if (descChanged || mileageChanged || damageInfoChanged || imagesEnriched) {
      const changedParts: string[] = [];
      if (descChanged) changedParts.push("Açıklama");
      if (mileageChanged) changedParts.push("Kilometre");
      if (damageInfoChanged) changedParts.push("Hasar/Ekspertiz");
      if (imagesEnriched) changedParts.push("Fotoğraflar");

      (existing as any).lastDetailChange = {
        field: changedParts.join(", "),
        summary: `${changedParts.join(", ")} güncellendi`,
        changedAt: new Date(),
      };
    }

    if (priceChanged && newPrice < oldPrice) {
      try {
        await notifyFavoritePriceDrop(existing, oldPrice);
      } catch (error) {
        console.error("Fiyat düşüşü bildirimi başarısız:", error);
      }
    }

    try {
      await existing.save();
    } catch (error) {
      // Kimlik alias'ı başka bir paralel iş aynı anda kanonikleştirdiyse parti durmasın.
      if ((error as { code?: number })?.code === 11000) return "unchanged";
      throw error;
    }
    return statusReactivated ? "reactivated" : "updated";
  }

  if (!(listing.price > 0)) {
    return "skipped";
  }
  // Yazım hatası gibi fiyatlı yeni ilan eklenmez; mevcut ilanın fiyatı değişirse kanca bayrağı işaretler.
  if (!isPlausibleListingPrice(listing.price, vehicleClass)) return "skipped";
  if (!isPlausibleMileage(listing.mileage, vehicleClass)) return "skipped";
  // Segment tavanını aşan yeni ilan eklenmez (ör. aynı modelin normal fiyatının çok üstü).
  if (isAboveSegmentCap(listing.price, await loadSegmentCap(listing.brand, listing.model))) return "skipped";
  // Piyasa denetimi: aile ortalamasının çok altı ya da çok üstü fiyatla yeni ilan açılmaz (yanlış tutar, yazım hatası).
  const sanity = await loadPriceSanity({ brand: listing.brand, model: listing.model, year: listing.year, price: listing.price });
  if (sanity.status === "low" || sanity.status === "high") return "skipped";
  if (isPlaceholder(listing.brand) || isPlaceholder(listing.model) || isPlaceholder(listing.title)) return "skipped";
  // Kaynakta yıl bulunamadığında bazı adaptörler güncel yılı yalnızca placeholder olarak verir. Böyle bir
  // kayıt eklenmesin; mevcut araçta ise yukarıdaki doğrulanmış yıl korunur.
  if (!hasValidYear || listing.yearVerified === false) return "skipped";

  // Yeni Otokoç/Otoplus ilanı: liste sayfası tek fotoğraf ve şablon açıklama verir; galeri,
  // teknik bilgi ve tramer için ilan sayfası da okunur. Okunamazsa ilan yine eklenir ve
  // arka plan tamamlayıcısı (runDetailBackfill) sonra yeniden dener.
  let toCreate = listing;
  let detailCheckedAt: Date | undefined;
  if (isDetailSource(listing.sourceSite)) {
    try {
      const patch = await fetchDetailPatch(listing.sourceSite, listing.listingUrl, listing.externalId, listing.title);
      if (patch) {
        toCreate = mergeDetailIntoListing(listing, patch);
        detailCheckedAt = now;
      }
    } catch {
      // ilan sayfası okunamadı: liste verisiyle devam
    }
  }

  // Galeri şartı olan kaynakta detay BAŞARIYLA okunup yine de galeri çıkmadıysa yeni ilan yayına alınmaz.
  // Okuma başarısızsa (ağ, bot koruması) ilan eskisi gibi eklenir; arka plan tamamlayıcı yeniden dener ve
  // ancak ikinci başarısız okumada arşive alır. Aksi hâlde geçici bir engel yeni ilanların tamamını düşürürdü.
  if (detailCheckedAt && lacksGallery(toCreate.sourceSite, toCreate.images)) {
    return "skipped";
  }

  try {
    const created = await Car.create({
      ...toCreate,
      city: toCreate.cityVerified === true ? toCreate.city : "Türkiye",
      address: toCreate.cityVerified === true ? toCreate.address || "" : "",
      features: {
        ...toCreate.features,
        ...(toCreate.features.avgFuelConsumption ? { avgFuelConsumptionSource: "listing" as const } : {}),
      },
      source: listing.sourceSite,
      priceHistory: [{ price: listing.price, recordedAt: now }],
      lastVerifiedAt: now,
      lastVerifyAttemptAt: now,
      detailCheckedAt,
      featuresVerifiedAt: (listing.confirmedFeatures?.length ?? 0) > 0 ? now : undefined,
      verifiedFeatures: listing.confirmedFeatures?.length ? listing.confirmedFeatures : undefined,
      vehicleClass,
      // Açıklamadaki "2 boyalı, 1 değişen", "tramer 7 bin" beyanı (kaynak şeması boşsa etkin hasar buradan gelir).
      descDamage: buildDescDamage(toCreate.description),
    });
    // Adil değer hemen hesaplanır: kart saatlik tura kadar "veri az" demesin (emsal varsa). Arka planda; tarama beklemez.
    void computeListingFair(created._id).catch(() => {});
  } catch (error) {
    // Aynı ilan iki eşzamanlı taramada görünürse unique index yarışı işi tüm partiyle düşürmesin.
    if ((error as { code?: number })?.code === 11000) return "unchanged";
    throw error;
  }
  return "inserted";
}

/** SaveResult'ları tek yerde sayar (her çağıran aynı sayacı tutuyordu). */
export function createSaveCounter() {
  const counts = { inserted: 0, updated: 0, reactivated: 0, unchanged: 0, saved: 0 };
  return {
    counts,
    add(result: SaveResult) {
      if (result === "inserted") counts.inserted += 1;
      if (result === "updated" || result === "reactivated") counts.updated += 1;
      if (result === "reactivated") counts.reactivated += 1;
      if (result === "unchanged") counts.unchanged += 1;
      if (result !== "skipped") counts.saved += 1;
    },
  };
}

export async function runScrapeJob(options: {
  source: "sahibinden" | "arabam" | "otomerkezi" | "vavacars" | "otoplus" | "carvak" | "otokoc" | "dod" | "ikinciyeni" | "all" | "demo";
  query: string;
  limit?: number;
  pageOffset?: number;
  knownPageTolerance?: number;
  refreshAfterDays?: number;
}): Promise<ScrapeJobResult> {
  const adapters =
    options.source === "demo"
      ? [demoImportAdapter]
      : pickAdapters(options.source);

  let inserted = 0;
  let updated = 0;
  let unchanged = 0;
  let reactivated = 0;
  const sources: ScrapeJobResult["sources"] = [];
  const errors: string[] = [];
  const sampleVehicles: NonNullable<ScrapeJobResult["sampleVehicles"]> = [];

  for (const adapter of adapters) {
    let saved = 0;
    let adapterInserted = 0;
    let adapterUpdated = 0;

    const onListing = async (listing: ScrapedListing) => {
      const result = await saveListing(listing);
      if (result === "inserted") {
        inserted += 1;
        adapterInserted += 1;
      }
      if (result === "updated" || result === "reactivated") {
        updated += 1;
        adapterUpdated += 1;
      }
      if (result === "reactivated") reactivated += 1;
      if (result === "unchanged") unchanged += 1;
      if (result !== "skipped" && result !== "unchanged") {
        saved += 1;
        if (sampleVehicles.length < 16) {
          sampleVehicles.push({
            brand: listing.brand,
            model: listing.model,
            year: listing.year,
            price: listing.price,
            source: listing.sourceSite,
            title: listing.title,
            imageUrl: listing.imageUrl || (listing.images && listing.images[0]),
          });
        }
      }
      // Arabam'ın tur bütçesi yalnızca yeni ilanları sayar (bkz. fetchAndSaveArabamDetails): sonucu geri ver.
      return result;
    };

    try {
      const { fetched } = await adapter.scrape(
        options.query,
        options.limit || 12,
        onListing,
        options.pageOffset,
        { knownPageTolerance: options.knownPageTolerance, refreshAfterDays: options.refreshAfterDays }
      );
      sources.push({ source: adapter.id as ListingSource, fetched, saved, inserted: adapterInserted, updated: adapterUpdated });
    } catch (error) {
      errors.push(
        `${adapter.label}: ${
          error instanceof Error ? error.message : "bilinmeyen hata"
        }`
      );

      if (saved > 0) {
        sources.push({ source: adapter.id as ListingSource, fetched: saved, saved, inserted: adapterInserted, updated: adapterUpdated });
      }
    }
  }

  if (sources.length === 0 && errors.length > 0) {
    throw new Error(errors.join(" | "));
  }


  if (inserted > 0 || updated > 0) {
    try {
      const { invalidateCache } = await import("@/lib/cache");
      invalidateCache("home:deals");
    } catch (_) {}
  }

  if (inserted > 0) {
    try {
      await checkSubscriptions();
    } catch (error) {
      console.error("Abonelik bildirimi kontrolü başarısız:", error);
    }
  }

  return {
    success: true,
    message:
      errors.length > 0
        ? `Kısmi başarı. ${errors.join(" | ")}`
        : "Scrape tamamlandı.",
    inserted,
    updated,
    unchanged,
    reactivated,
    sources,
    sampleVehicles,
  };
}



export async function runRareBrandScrape(
  threshold = 40,
  perBrandPages = 12
): Promise<ScrapeJobResult> {
  const brandCounts = await Car.aggregate<{ _id: string; count: number }>([
    { $group: { _id: "$brand", count: { $sum: 1 } } },
  ]);
  const countMap = new Map<string, number>();
  for (const c of brandCounts) countMap.set(normalizeBrand(c._id || ""), c.count);


  const rareBrands = POPULAR_BRANDS.filter(
    (b) => (countMap.get(normalizeBrand(b)) || 0) < threshold
  );

  const counter = createSaveCounter();
  const onListing = async (listing: ScrapedListing) => {
    counter.add(await saveListing(listing));
  };
  const { counts } = counter;

  let fetched = 0;
  const errors: string[] = [];
  try {
    fetched = await scrapeArabamForBrands(rareBrands, perBrandPages, onListing);
  } catch (error) {
    errors.push(error instanceof Error ? error.message : "bilinmeyen hata");
  }

  if (counts.inserted > 0) {
    try {
      await checkSubscriptions();
    } catch (error) {
      console.error("Abonelik bildirimi kontrolü başarısız:", error);
    }
  }

  return {
    success: true,
    message:
      `Nadir-marka taraması: ${rareBrands.length} marka tarandı` +
      (errors.length > 0 ? ` (hata: ${errors.join(" | ")})` : "."),
    inserted: counts.inserted,
    updated: counts.updated,
    reactivated: counts.reactivated,
    sources: [{ source: "arabam", fetched, saved: counts.saved }],
  };
}


/** Aile başına en çok bu kadar liste sayfası (~20 ilan/sayfa); zaten kayıtlı ilanların detayı yeniden çekilmez. */
const RARE_MODEL_PAGES = 2;

/** Bu kadar ya da daha çok ilanı olan aileler nadir sayılmaz; kademeli ilerleme için geniş bir tavan (sabit hedef yok). */
const RARE_MODEL_CEILING = 100;

const RARE_MODEL_LIMIT = 120;

const RARE_MODEL_MAX_LISTINGS = 1500;

interface SitemapFill extends FamilySlugTarget {
  brand: string;
  model: string;
  familyKey: string;
}

/** Ailenin son denemesini (sonuç gerekçesi ve kaç gün sonra yeniden aranacağı) yazar. */
async function recordRareAttempt(
  brand: string,
  familyKey: string,
  model: string,
  verdict: { reason: AttemptReason; retryDays: number },
  facts: { found: number; added: number; before: number; after: number }
): Promise<void> {
  await RareModelAttempt.updateOne(
    { brand, familyKey },
    {
      $set: {
        model,
        attemptedAt: new Date(),
        found: facts.found,
        retryAfterDays: verdict.retryDays,
        reason: verdict.reason,
        added: facts.added,
        before: facts.before,
        after: facts.after,
      },
    },
    { upsert: true }
  ).catch(() => {});
}

/**
 * Kaynakta model sayfası olmayan ailelerin bizde olmayan ilanlarını site haritasından bulup detay sayfasından okur (bkz. sitemap-family.ts).
 * Site haritası tek seferde okunur (~2-3 dk), Cloudflare doğrulaması yoktur.
 */
async function fillUnavailableFromSitemap(
  targets: SitemapFill[],
  budget: number,
  catalogSlugs: string[],
  onListing: OnListing
): Promise<{ added: number; families: number }> {
  // Bizdeki ilan numaraları imleçle okunur: bütün kayıtları tek dizide toplamak, site haritası
  // okunurken (2-3 dk) gereksiz bellek baskısı yaratıyordu.
  const known = new Set<string>();
  const idCursor = Car.find({ sourceSite: "arabam" }, { externalId: 1 })
    .lean<Array<{ externalId?: string }>>()
    .cursor();
  for await (const doc of idCursor) {
    const id = String(doc.externalId || "").replace(/^arabam-/, "");
    if (id) known.add(id);
  }
  const candidates = await collectFamilyCandidates(targets, catalogSlugs, known, (done, total, entries) =>
    reportProgress(`Site haritası okunuyor (${done}/${total} dosya, ${entries.toLocaleString("tr-TR")} adres)`, done, total)
  );

  let added = 0;
  let families = 0;
  for (const [index, t] of targets.entries()) {
    if (added >= budget) break;
    const list = candidates.get(t.id) ?? [];
    reportProgress(`Site haritasından: ${t.brand} ${t.model} (${list.length} aday)`, index + 1, targets.length);
    const countFamily = () =>
      Car.countDocuments({ brand: t.brand, model: modelFamilyRegex(t.model, t.brand), status: "active" }).catch(() => undefined);
    const before = await countFamily();
    const hrefs = list.slice(0, Math.min(t.quota, budget - added)).map((c) => c.href);
    const got = hrefs.length > 0 ? await fetchArabamByHrefs(hrefs, onListing) : 0;
    added += got;
    const after = before === undefined ? undefined : await countFamily();
    if (got > 0) {
      families += 1;
      reportEvent({ label: `${t.brand} ${t.model}`, before, after, added: got });
    }
    const mismatch = got > 0 && before !== undefined && after !== undefined && after - before < got * 0.5;
    await recordRareAttempt(
      t.brand,
      t.familyKey,
      t.model,
      { reason: mismatch ? "mismatch" : "sitemap", retryDays: mismatch ? RETRY_DAYS.mismatch : got >= t.quota ? 0 : RETRY_DAYS.sitemap },
      { found: list.length, added: got, before: before ?? 0, after: after ?? 0 }
    );
  }
  return { added, families };
}

/**
 * Az ilanlı model AİLELERİNİ kaynakta arar. Amaç her marka-modelden en az [threshold] ilan olması; kaynakta yoksa olan çekilir ve
 * aile bırakılır. Sayım aile düzeyindedir, popüler markaların az ilanlı modelleri önce gelir, kaynakta tükenmiş aileler uzun süre
 * atlanır (bkz. rare-models.ts).
 */
export async function runRareModelScrape(
  threshold = RARE_MODEL_CEILING,
  perModelPages = RARE_MODEL_PAGES,
  maxSegments = RARE_MODEL_LIMIT,
  maxListings = RARE_MODEL_MAX_LISTINGS,
  verifyLeftover = false
): Promise<ScrapeJobResult> {
  setArabamPace(SERVER_ARABAM_PACE_MS);
  // Kaynağın kendi model listesi: bizde hiç ilanı olmayan modeller de sıraya girer (sayıları 0). Yalnızca ad olarak kendi ailesini
  // veren satırlar alınır (donanım yazımları aileyi bölmesin).
  const catalogDocs = await ArabamCatalog.find().lean<ArabamCatalogDoc[]>();
  const catalogSegments: SegmentCount[] = [];
  for (const doc of catalogDocs) {
    const brand = normalizeBrand(doc.brand);
    for (const m of doc.models) {
      if (modelNameKey(modelFamily(m.name, brand)) !== modelNameKey(m.name)) continue;
      catalogSegments.push({ brand, model: m.name, count: 0, path: `${doc.category}/${m.slug}` });
    }
  }
  const catalogAgeDays = catalogDocs.length
    ? Math.floor((Date.now() - Math.max(...catalogDocs.map((d) => new Date(d.fetchedAt).getTime()))) / DAY_MS)
    : null;

  const counter = createSaveCounter();
  const { counts } = counter;
  const sampleVehicles: NonNullable<ScrapeJobResult["sampleVehicles"]> = [];
  const onListing = async (listing: ScrapedListing) => {
    const result = await saveListing(listing);
    counter.add(result);
    if (result !== "skipped") {
      if (sampleVehicles.length < 16) {
        sampleVehicles.push({
          brand: listing.brand,
          model: listing.model,
          year: listing.year,
          price: listing.price,
          source: listing.sourceSite,
          title: listing.title,
          imageUrl: listing.imageUrl || (listing.images && listing.images[0]),
        });
      }
    }
    // Çağıran, eklenen (yeni ya da arşivden geri açılan) ilanları ayırt edebilsin diye sonucu döndürür.
    return result;
  };

  let fetched = 0;
  let processed = 0;
  let waiting = 0;
  let blocked = false;
  const levels: Array<{ level: number; models: number; added: number }> = [];
  const errors: string[] = [];
  // Kaynakta model sayfası olmayan (markanın sayfasına yönlenen) aileler: tur sonunda site haritasından aranır.
  const unavailable = new Map<string, SitemapFill>();
  // Bu turda işlenen aileler: bütçe yeni ilanla dolmazsa kalan kısım bunların bizde olan ilanlarını kontrol eder.
  const touchedFamilies = new Map<string, { brand: string; model: string }>();

  // Bütçe bitene ya da uygun model kalmayana kadar kademe kademe ilerler: 5'in altındakiler 5'e çıkınca aynı tur 10. kademeye geçer.
  // Her taranan model ya kademesine ulaşır ya da bekleme listesine girer, bu yüzden her tur ilerleme sağlar.
  for (let round = 0; round < 40 && fetched < maxListings && !blocked; round++) {
    // Sayım, sitede görünen (aktif) ilanlar üzerinden: arşivdeki ilanlar bir modeli "yeterli" göstermemeli.
    const rows = await Car.aggregate<{ _id: { brand: string; model: string }; count: number }>([
      { $match: { status: "active" } },
      { $group: { _id: { brand: "$brand", model: "$model" }, count: { $sum: 1 } } },
      // 40 tura kadar her turda çalışır; koleksiyon büyüdükçe $group 100 MB'lık bellek sınırına
      // takılmasın diye diske taşmaya izin verilir.
    ]).option({ allowDiskUse: true });
    const attempts = await RareModelAttempt.find({}, { brand: 1, familyKey: 1, attemptedAt: 1, retryAfterDays: 1 }).lean<
      Array<{ brand: string; familyKey: string; attemptedAt: Date; retryAfterDays?: number }>
    >();
    // Denenen aile not alınır; kota dolduysa beklemez, kaynakta tükenmişse 14, daha fazlası varsa 3 gün sonra yeniden denenir.
    const blockedUntil = new Map(
      attempts.map((a) => [familyId(a.brand, a.familyKey), a.attemptedAt.getTime() + (a.retryAfterDays ?? 3) * DAY_MS])
    );
    const nowMs = Date.now();
    waiting = [...blockedUntil.values()].filter((until) => until > nowMs).length;

    const eligible = selectRareFamilies(
      [...rows.map((r) => ({ brand: r._id?.brand || "", model: r._id?.model || "", count: r.count })), ...catalogSegments],
      threshold,
      Number.MAX_SAFE_INTEGER,
      blockedUntil,
      nowMs
    );
    const plan = planRareLevel(eligible, threshold, maxSegments);
    if (!plan) break;

    const targets = plan.targets;
    for (const t of targets) touchedFamilies.set(`${t.brand}::${t.model}`, { brand: t.brand, model: t.model });
    const familyKeyOf = new Map(targets.map((t) => [familyId(t.brand, t.model), t.familyKey]));
    let processedThisRound = 0;
    let roundFetched = 0;
    try {
      roundFetched = await scrapeArabamForQuotas(
        targets.map((t) => ({ brand: t.brand, model: t.model, quota: t.quota, path: t.path })),
        onListing,
        maxListings - fetched,
        {
          maxPages: Math.min(15, Math.max(perModelPages, Math.ceil(plan.level / 10) + 2)),
          onBlocked: () => {
            blocked = true;
          },
          onSegment: async (segment, result) => {
            const familyKey = familyKeyOf.get(familyId(segment.brand, segment.model));
            if (!familyKey) return;
            processedThisRound += 1;
            processed += 1;
            // Bekleme süresi sayfanın nasıl bittiğine göre (bkz. judgeAttempt): kademe dolduysa beklemez, kaynakta tükendiyse 14 gün, daha
            // fazlası varsa 3 gün; sayfa okunamadıysa 1 gün, model sayfası yoksa 7 gün (site haritasından aranır). Eklenenler aile sayısını
            // artırmıyorsa (başka model adıyla kaydoluyor) 14 gün.
            const verdict = judgeAttempt({
              outcome: result.outcome,
              added: result.added,
              fresh: result.fresh,
              before: result.before,
              after: result.after,
            });
            // Aile gerçekten tükenmiş/boşsa (sayfa güvenilir okundu, bu denemede hiç ilan eklenmedi) normalden çok
            // daha uzun beklemeye alınır (bkz. deadFamilyRetryDays) — yoksa her birkaç haftada bir aynı maliyetli
            // taramayı boşuna tekrarlar.
            const retryDays = deadFamilyRetryDays(verdict.reason, verdict.retryDays, result.added);
            await recordRareAttempt(segment.brand, familyKey, segment.model, { reason: verdict.reason, retryDays }, {
              found: result.found,
              added: result.added,
              before: result.before ?? 0,
              after: result.after ?? 0,
            });
            if (result.outcome === "unavailable") {
              const id = familyId(segment.brand, familyKey);
              if (!unavailable.has(id)) {
                const slug = segment.path ? lastSlug(segment.path) : arabamModelSlug(segment.brand, segment.model);
                unavailable.set(id, { id, brand: segment.brand, model: segment.model, familyKey, slug, quota: segment.quota });
              }
            }
          },
        }
      );
    } catch (error) {
      errors.push(error instanceof Error ? error.message : "bilinmeyen hata");
      break;
    }
    fetched += roundFetched;
    levels.push({ level: plan.level, models: processedThisRound, added: roundFetched });
    if (processedThisRound === 0) break;
  }

  // Yeni ilan bütçesi dolmadıysa kalanı bizde olan ilanların kontrolüne harcanır (yalnız zamanlı modda).
  let verifiedKnown = 0;
  if (verifyLeftover && !blocked && fetched < maxListings) {
    try {
      verifiedKnown = await verifyKnownArabamListings([...touchedFamilies.values()], maxListings - fetched, onListing);
    } catch (error) {
      errors.push(`kontrol: ${error instanceof Error ? error.message : "bilinmeyen hata"}`);
    }
  }

  // Model sayfası olmayan ailelerin ilanları site haritasından (ilan adresindeki marka-model adıyla) bulunur.
  let sitemapNote = "";
  if (unavailable.size > 0 && !blocked) {
    try {
      // Site haritasını okumanın sabit bir maliyeti var (~2-3 dk); ana bütçe bitmiş olsa bile bu aileler için küçük bir pay ayrılır.
      const filled = await fillUnavailableFromSitemap(
        [...unavailable.values()].sort((a, b) => a.quota - b.quota),
        Math.max(maxListings - fetched, Math.min(60, unavailable.size * 4)),
        catalogDocs.flatMap((doc) => doc.models.map((m) => m.slug)),
        onListing
      );
      fetched += filled.added;
      sitemapNote = ` Model sayfası olmayan ${unavailable.size} aile site haritasından arandı: +${filled.added} ilan, ${filled.families} ailede.`;
    } catch (error) {
      sitemapNote = ` Model sayfası olmayan ${unavailable.size} aile için site haritası okunamadı (${error instanceof Error ? error.message : "hata"}).`;
    }
  } else if (unavailable.size > 0) {
    sitemapNote = ` Model sayfası olmayan ${unavailable.size} aile var; site haritası araması bir sonraki çalıştırmaya kaldı.`;
  }

  if (counts.inserted > 0) {
    try {
      await checkSubscriptions();
    } catch (error) {
      console.error("Abonelik bildirimi kontrolü başarısız:", error);
    }
  }

  const levelText = levels.length
    ? levels.map((l) => `${l.level} ilan kademesi: ${l.models} model, +${l.added}`).join("; ")
    : "taranacak uygun model kalmadı";
  return {
    success: true,
    message:
      `Nadir-model taraması (en azdan başlayıp kademe kademe): ${levelText}` +
      (verifiedKnown > 0 ? ` Bütçenin kalanıyla bizde olan ${verifiedKnown} ilan kontrol edildi.` : "") +
      sitemapNote +
      (waiting > 0 ? ` (${waiting} aile bekleme süresinde: kaynakta yeni ilan çıkmış olabilir diye 1-14 gün sonra yeniden denenir)` : "") +
      (blocked ? " Kaynak hız sınırı koydu, tur erken durduruldu; hiçbir model 'tükendi' diye işaretlenmedi, biraz sonra yeniden çalıştırın." : "") +
      (catalogAgeDays !== null && catalogAgeDays > 14 ? ` Model kataloğu ${catalogAgeDays} gün önce okundu; scrape.bat 22 ile yenileyin.` : "") +
      (catalogAgeDays === null ? " Model kataloğu yok: scrape.bat 22 ile okuyun (kaynakta olup bizde hiç olmayan modeller bundan bulunur)." : "") +
      (errors.length > 0 ? ` (hata: ${errors.join(" | ")})` : ""),
    inserted: counts.inserted,
    updated: counts.updated,
    reactivated: counts.reactivated,
    sources: [{ source: "arabam", fetched, saved: counts.saved }],
    sampleVehicles,
  };
}

/**
 * POPÜLER AİLELER (bkz. popular-recent.ts): 100+ ilanı olan ailelerin minYear ve sonrası ilanlarını hedefe kadar tamamlar. Yıl liste
 * sayfasından okunur, eski ilanların detayı açılmaz. Her aile bir kez denenir; sonuca göre yeniden denemesi 0–14 gün sonra olur.
 */
export async function runPopularRecentScrape(
  minYear = 2020,
  targetRecent = 150,
  maxListings = 1200,
  maxFamilies = 80,
  roundCap = RECENT_ROUND_CAP
): Promise<ScrapeJobResult> {
  setArabamPace(SERVER_ARABAM_PACE_MS);
  const [cars, catalogDocs, attempts] = await Promise.all([
    Car.find({ status: "active", sourceSite: "arabam" }, { brand: 1, model: 1, year: 1 }).lean<
      Array<{ brand: string; model: string; year: number }>
    >(),
    ArabamCatalog.find().lean<ArabamCatalogDoc[]>(),
    RareModelAttempt.find({ familyKey: /::recent$/ }, { brand: 1, familyKey: 1, attemptedAt: 1, retryAfterDays: 1 }).lean<
      Array<{ brand: string; familyKey: string; attemptedAt: Date; retryAfterDays?: number }>
    >(),
  ]);

  const standings = new Map<string, FamilyStanding>();
  for (const car of cars) {
    const brand = (car.brand || "").trim();
    const familyKey = modelFamilyKey(car.model, brand);
    if (!brand || !familyKey) continue;
    const id = familyId(brand, familyKey);
    const entry = standings.get(id) ?? { brand, familyKey, label: modelFamily(car.model, brand), total: 0, recent: 0 };
    entry.total += 1;
    if (car.year >= minYear) entry.recent += 1;
    standings.set(id, entry);
  }
  // Katalogdaki model sayfası adresi (ad çözümünden daha kesin): yalnızca kendi ailesinin adını taşıyan satırlar.
  for (const doc of catalogDocs) {
    const brand = normalizeBrand(doc.brand);
    for (const m of doc.models) {
      if (modelNameKey(modelFamily(m.name, brand)) !== modelNameKey(m.name)) continue;
      const entry = standings.get(familyId(brand, modelFamilyKey(m.name, brand)));
      if (entry && !entry.path) entry.path = `${doc.category}/${m.slug}`;
    }
  }
  // Katalogda olup hiç ilanı olmayan aileler de hedeflenir (ör. Hyundai IONIQ 5N hiç yoksa önce o gelir).
  for (const doc of catalogDocs) {
    const brand = normalizeBrand(doc.brand);
    for (const m of doc.models) {
      if (modelNameKey(modelFamily(m.name, brand)) !== modelNameKey(m.name)) continue;
      const familyKey = modelFamilyKey(m.name, brand);
      const id = familyId(brand, familyKey);
      if (!standings.has(id)) {
        standings.set(id, { brand, familyKey, label: modelFamily(m.name, brand), total: 0, recent: 0, path: `${doc.category}/${m.slug}` });
      }
    }
  }

  const now = Date.now();
  const blocked = new Set(
    attempts
      .filter((a) => a.attemptedAt.getTime() + (a.retryAfterDays ?? 1) * DAY_MS > now)
      .map((a) => familyId(a.brand, a.familyKey.slice(0, -"::recent".length)))
  );
  const plan = planPopularRecent([...standings.values()], targetRecent, maxFamilies, blocked, roundCap);

  const counter = createSaveCounter();
  const { counts } = counter;
  const onListing = async (listing: ScrapedListing) => {
    const result = await saveListing(listing);
    counter.add(result);
    return result;
  };
  let saved = 0;
  let stoppedByBlock = false;
  const done: string[] = [];

  for (const target of plan) {
    if (saved >= maxListings || stoppedByBlock) break;
    reportProgress(`Popüler aile: ${target.brand} ${target.label} (hedef ${targetRecent}, şu an ${target.recent})`, done.length + 1, plan.length);

    let base: string | null = target.path ? `https://www.arabam.com/ikinci-el/${target.path}` : null;
    try {
      base = base ?? (await familyBaseUrl(target.brand, target.label));
    } catch (error) {
      if (error instanceof Error && /hız sınırı|Cloudflare/i.test(error.message)) {
        stoppedByBlock = true;
        break;
      }
    }

    let outcome: QuotaOutcome = "unavailable";
    let found = 0;
    let fresh: string[] = [];
    if (base) {
      try {
        const res = await collectRecentArabamHrefs(
          base,
          Math.min(target.quota, maxListings - saved),
          40,
          minYear,
          target.path ? lastSlug(target.path) : undefined
        );
        outcome = res.outcome;
        found = res.seen;
        fresh = res.fresh;
      } catch (error) {
        if (error instanceof Error && /hız sınırı|Cloudflare/i.test(error.message)) {
          stoppedByBlock = true;
          break;
        }
        outcome = "unknown";
      }
    }

    let gained = 0;
    if (fresh.length > 0) {
      const countGain: OnListing = async (listing) => {
        const result = await onListing(listing);
        if (result !== "skipped" && result !== "unchanged") gained += 1;
        return result;
      };
      await refetchArabamDetails(fresh, countGain, undefined, 0, fresh.length);
    }
    saved += gained;
    done.push(`${target.label} +${gained}`);

    const verdict = judgeAttempt({ outcome, added: gained, fresh: fresh.length });
    // Aile önceden de şimdi de hiç 2020+ ilan bulamadıysa (muhtemelen kaynakta gerçekten yok) normalden çok daha uzun beklemeye alınır;
    // yoksa her birkaç günde bir aynı maliyetli taramayı boşuna tekrarlar (bkz. recentAttemptRetryDays).
    const retryDays = recentAttemptRetryDays(verdict.retryDays, target.recent, gained);
    await recordRareAttempt(
      target.brand,
      `${target.familyKey}::recent`,
      target.label,
      { reason: verdict.reason, retryDays },
      { found, added: gained, before: target.recent, after: target.recent + gained }
    );
  }

  if (counts.inserted > 0) {
    try {
      await checkSubscriptions();
    } catch (error) {
      console.error("Abonelik bildirimi kontrolü başarısız:", error);
    }
  }

  return {
    success: true,
    message:
      `Popüler aileler (${minYear} ve sonrası, aile başına hedef ${targetRecent}): ${plan.length} aile sırada, ${done.length} işlendi, +${saved} yeni ilan.` +
      (done.length > 0 ? ` ${done.slice(0, 12).join(", ")}` : "") +
      (stoppedByBlock ? " Kaynak hız sınırı koydu; biraz sonra yeniden çalıştırın." : ""),
    inserted: counts.inserted,
    updated: counts.updated,
    reactivated: counts.reactivated,
    sources: [{ source: "arabam", fetched: saved, saved: counts.saved }],
  };
}

/** Aykırı değer temizliğinden sonra üçten az emsali kalan marka/model/yıl segmentlerini tamamlar. */
export async function runSparseMarketSegmentScrape(
  maxSegments = 100,
  pagesPerYear = 4,
  maxListings = 500,
  verifyLeftover = false
): Promise<ScrapeJobResult> {
  const groups = await Car.aggregate<{
    _id: { brand: string; model: string; year: number; vehicleClass: string };
    prices: number[];
  }>([
    {
      $match: {
        ...PUBLIC_LISTING_FILTER,
        brand: { $type: "string", $ne: "" },
        model: { $type: "string", $nin: ["", "Model", "Bilinmiyor"] },
        year: { $type: "number", $gte: 1900 },
      },
    },
    {
      $group: {
        _id: { brand: "$brand", model: "$model", year: "$year", vehicleClass: { $ifNull: ["$vehicleClass", "otomobil"] } },
        prices: { $push: "$price" },
      },
    },
    // Fiyatları dizi olarak topladığı için $group burada daha çok bellek ister (bkz. aynı
    // gerekçe runRareModelScrape): sınır yerine diske taşma tercih edilir.
  ]).option({ allowDiskUse: true });

  // Sonuç vermeyen segmentler (bkz. aşağıda) bir hafta beklemeye alınır; yoksa her turda aynı ölü segmentler seçilir.
  const sparseAttempts = await RareModelAttempt.find({ familyKey: /::sparse::/ }, { brand: 1, familyKey: 1, attemptedAt: 1, retryAfterDays: 1 }).lean<
    Array<{ brand: string; familyKey: string; attemptedAt: Date; retryAfterDays?: number }>
  >();
  const sparseNow = Date.now();
  const sparseBlocked = new Set(
    sparseAttempts
      .filter((attempt) => attempt.attemptedAt.getTime() + (attempt.retryAfterDays ?? 1) * DAY_MS > sparseNow)
      .map((attempt) => {
        const [familyKey, year] = attempt.familyKey.split("::sparse::");
        return `${attempt.brand}::${familyKey}::${year}`;
      })
  );
  const sparseSegments = selectSparseMarketSegments(
    groups.map((group) => ({ ...group._id, prices: group.prices || [] })),
    maxSegments,
    SEGMENT_TARGET_SAMPLE,
    sparseBlocked
  );

  if (sparseSegments.length === 0) {
    return {
      success: true,
      message: "Aykırı değer temizliğinden sonra tüm donanımlarıyla bile 12'den az emsali kalan marka/model ailesi/yıl segmenti bulunamadı.",
      inserted: 0,
      updated: 0,
      sources: [{ source: "arabam", fetched: 0, saved: 0 }],
    };
  }

  // Arama model AİLESİ sayfasında yapılır ("toyota-corolla" + yıl filtresi). Eskiden donanım adıyla
  // ("toyota-corolla-1-6-vision") arandığı için sayfa çözülmüyor ve çoğu segment için hiç ilan gelmiyordu.
  const familyTargets = new Map<string, { brand: string; model: string; vehicleClass: string; years: Set<number> }>();
  const allowedSegmentKeys = new Set<string>();
  const segmentsForInvalidation: Array<{ brand: string; model: string; year: number; vehicleClass: string }> = [];
  for (const segment of sparseSegments) {
    const targetKey = `${segment.brand}::${segment.familyKey}`;
    const existing = familyTargets.get(targetKey) || {
      brand: segment.brand,
      model: segment.model,
      vehicleClass: segment.vehicleClass,
      years: new Set<number>(),
    };
    existing.years.add(segment.year);
    familyTargets.set(targetKey, existing);
    allowedSegmentKeys.add(`${segment.brand}::${segment.familyKey}::${segment.year}`);
    segmentsForInvalidation.push(segment);
  }
  // Bu turda her segmentte kaç yeni ilan eklendi (eklenmeyenler sonda deneme kaydı alır).
  const sparseGained = new Map<string, number>();

  const counter = createSaveCounter();
  const { counts } = counter;
  const sampleVehicles: NonNullable<ScrapeJobResult["sampleVehicles"]> = [];
  const onListing = async (listing: ScrapedListing) => {
    const normalized = normalizeBrandModel(listing.brand, listing.model);
    const familyKey = modelFamilyKey(normalized.model, normalized.brand);
    // Araç sınıfı liste ilanında (kaynak kategorisine göre) ve veritabanında farklı olabiliyor (Audi Q2 2026: hem
    // 'otomobil' hem 'suv-pickup'); eşleşme yalnız marka, aile ve yıl ile yapılır. Kapsam dışı ilanları saveListing eler.
    const segmentKey = `${normalized.brand}::${familyKey}::${listing.year}`;
    if (!allowedSegmentKeys.has(segmentKey)) return "skipped";
    const result = await saveListing(listing);
    counter.add(result);
    if (result === "inserted" || result === "reactivated") sparseGained.set(segmentKey, (sparseGained.get(segmentKey) ?? 0) + 1);
    if (result !== "skipped" && sampleVehicles.length < 20) {
      sampleVehicles.push({
        brand: normalized.brand,
        model: normalized.model,
        year: listing.year,
        price: listing.price,
        source: listing.sourceSite,
        title: listing.title,
        imageUrl: listing.imageUrl || listing.images?.[0],
      });
    }
    return result;
  };

  let fetched = 0;
  let verifiedKnown = 0;
  const errors: string[] = [];
  try {
    fetched = await scrapeArabamForMarketYears(
      [...familyTargets.values()].map((target) => ({ ...target, years: [...target.years] })),
      pagesPerYear,
      onListing,
      maxListings
    );
    // Yeni ilan bütçesi dolmadıysa kalanı bu ailelerin bizde olan ilanlarını kontrol etmeye harcanır (yalnız zamanlı modda).
    if (verifyLeftover && fetched < maxListings) {
      const families = [...familyTargets.values()].map((target) => ({
        brand: target.brand,
        model: target.model,
        years: [...target.years],
      }));
      verifiedKnown = await verifyKnownArabamListings(families, maxListings - fetched, async (listing) => {
        const result = await saveListing(listing);
        counter.add(result);
        return result;
      });
    }
  } catch (error) {
    errors.push(error instanceof Error ? error.message : "bilinmeyen hata");
  }

  // Bütçe dolmadan tüm aileler tarandıysa, hiç ilan eklenmeyen segmentler uzun süre beklemeye alınır (bütçe dolduysa
  // bu segmentlere hiç bakılmamış olabilir, o yüzden kayıt yazılmaz). deadFamilyRetryDays ile aynı 60 günlük süre:
  // o marka/model/yıl kombinasyonu kaynakta genelde büyümüyor, her turda aynı maliyetli taramayı boşuna tekrarlamasın.
  if (errors.length === 0 && fetched < maxListings) {
    for (const segment of sparseSegments) {
      if ((sparseGained.get(`${segment.brand}::${segment.familyKey}::${segment.year}`) ?? 0) > 0) continue;
      const verdict = judgeAttempt({ outcome: "empty", added: 0, fresh: 0 });
      await recordRareAttempt(
        segment.brand,
        `${segment.familyKey}::sparse::${segment.year}`,
        segment.model,
        { reason: verdict.reason, retryDays: deadFamilyRetryDays(verdict.reason, verdict.retryDays, 0) },
        { found: 0, added: 0, before: segment.listingCount, after: segment.listingCount }
      );
    }
  }
  invalidateMarketSegments(segmentsForInvalidation);
  if (counts.inserted > 0) {
    try {
      await checkSubscriptions();
    } catch (error) {
      console.error("Abonelik bildirimi kontrolü başarısız:", error);
    }
  }

  return {
    success: true,
    message:
      `Seyrek fiyat taraması: 12'den az emsali kalan ${sparseSegments.length} marka/model ailesi/yıl segmenti, ${familyTargets.size} model ailesi tarandı` +
      (verifiedKnown > 0 ? `; bütçenin kalanıyla bizde olan ${verifiedKnown} ilan kontrol edildi` : "") +
      (errors.length > 0 ? ` (hata: ${errors.join(" | ")})` : "."),
    inserted: counts.inserted,
    updated: counts.updated,
    reactivated: counts.reactivated,
    unchanged: counts.unchanged,
    sources: [{ source: "arabam", fetched, saved: counts.saved }],
    sampleVehicles,
  };
}

export async function arabamRefreshStatus(): Promise<{
  total: number;
  missingDamageParts: number;
  needsRecheck: number;
  neverVerified: number;
}> {
  const [total, missingDamageParts, needsRecheck, neverVerified] = await Promise.all([
    Car.countDocuments({ sourceSite: "arabam", status: { $ne: "removed" } }),
    Car.countDocuments({ sourceSite: "arabam", status: { $ne: "removed" }, "damageParts.0": { $exists: false } }),
    Car.countDocuments({ sourceSite: "arabam", status: "removed", needsRecheck: true }),
    Car.countDocuments({ sourceSite: "arabam", status: "active", lastVerifiedAt: { $exists: false } }),
  ]);
  return { total, missingDamageParts, needsRecheck, neverVerified };
}

type QueueRow = {
  _id: mongoose.Types.ObjectId;
  listingUrl: string;
  status?: string;
  lastVerifiedAt?: Date;
  /** Hangi havuzdan geldi: arşivden yeniden kontrol / sitemap'te görünmeyen / en uzun süredir doğrulanmayan. */
  pool?: "recheck" | "missing" | "stale";
};

/**
 * Arabam detay taraması için sıradaki ilanlar, önem sırasıyla:
 *  1. Arşivde olup kaynakta hâlâ yayında görünenler (yanlış arşivlenmiş olabilir),
 *  2. Sitemap'te görünmeyen aktif ilanlar (ölme ihtimali yüksek; ölçümde ~1/3'ü ölü),
 *  3. En uzun süredir doğrulanmamış aktif ilanlar.
 * Son 6 saatte denenmiş (ör. engellenmiş) ilanlar atlanır ki kuyruk takılmasın.
 */
export interface QueueClaim {
  /** Bu makine/süreç: aynı anda çalışan başka bir doğrulayıcı (ör. laptop) bu partiyi alamaz. */
  by: string;
  /** Çökme/kapanma durumunda kilidin kendiliğinden düşeceği süre. */
  leaseMs: number;
}

/** Bu süreç için kuyruk kilidi kimliği: "makine adı:süreç numarası". */
export const verifyClaimId = () => `${os.hostname()}:${process.pid}`;

/** Bu süreçte alınmış kuyruk kilitlerini bırakır (parti bitince, Ctrl+C'de). */
export async function releaseVerifyClaims(by: string, processClaims = false): Promise<void> {
  const ownerFilter = processClaims
    ? { $regex: `^${by.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?::|$)` }
    : by;
  await Car.updateMany({ verifyClaimBy: ownerFilter }, { $unset: { verifyClaimUntil: 1, verifyClaimBy: 1 } }, { timestamps: false }).catch(() => {});
}

export async function pickArabamRefreshQueue(limit: number, now = new Date(), claim?: QueueClaim): Promise<QueueRow[]> {
  const targetLimit = Math.max(0, Math.min(10_000, Math.floor(Number.isFinite(limit) ? limit : 0)));
  if (targetLimit === 0) return [];
  const cooldown = new Date(now.getTime() - LIFECYCLE.attemptCooldownMs);
  const picked: QueueRow[] = [];
  const take = async (pool: QueueRow["pool"], conditions: Record<string, unknown>[], sort: Record<string, 1 | -1>, max: number) => {
    if (max <= 0) return;
    const queueSort = { ...sort, _id: 1 as const };
    while (picked.filter((row) => row.pool === pool).length < max) {
      const filter = {
        $and: [
          { sourceSite: "arabam", listingUrl: { $nin: ["", null] } },
          { $or: [{ lastVerifyAttemptAt: { $exists: false } }, { lastVerifyAttemptAt: { $lt: cooldown } }] },
          // Başka bir doğrulayıcının (süresi dolmamış) kilitli ilanlarını alma.
          { $or: [{ verifyClaimUntil: { $exists: false } }, { verifyClaimUntil: null }, { verifyClaimUntil: { $lt: now } }] },
          { _id: { $nin: picked.map((row) => row._id) } },
          ...conditions,
        ],
      };
      let row: QueueRow | null;
      if (claim) {
        // Sıralı bulma ve kilitleme tek MongoDB işleminde: iki süreç aynı adayı okuyup
        // birbirinin lease'ini ezemez. Kilit yarışını kaybeden süreç sonraki adaya geçer.
        row = await Car.findOneAndUpdate(
          filter,
          { $set: { verifyClaimUntil: new Date(now.getTime() + claim.leaseMs), verifyClaimBy: claim.by } },
          { sort: queueSort, new: true, timestamps: false }
        )
          .select("_id listingUrl status lastVerifiedAt")
          .lean<QueueRow | null>();
      } else {
        const rows = await Car.find(filter)
          .sort(queueSort)
          .limit(1)
          .select("_id listingUrl status lastVerifiedAt")
          .lean<QueueRow[]>();
        row = rows[0] || null;
      }
      if (!row) break;
      picked.push({ ...row, pool });
    }
  };

  await take("recheck", [{ status: "removed" }, { needsRecheck: true }], { removedAt: -1 }, Math.min(targetLimit, Math.ceil(targetLimit * 0.25)));
  await take(
    "missing",
    [
      { status: "active" },
      { sitemapMissingSince: { $exists: true } },
      { $expr: { $lt: [{ $ifNull: ["$lastVerifiedAt", new Date(0)] }, "$sitemapMissingSince"] } },
    ],
    { lastVerifiedAt: 1 },
    Math.min(targetLimit - picked.length, Math.ceil(targetLimit * 0.25))
  );
  await take("stale", [{ status: "active" }], { lastVerifiedAt: 1 }, targetLimit - picked.length);
  return picked;
}

/** Sıradaki partinin içeriği: kaç ilan hiç doğrulanmamış, kaçı arşivden yeniden kontrol... (terminalde gösterilir). */
export function queueMix(queue: QueueRow[]): QueueMix {
  const mix: QueueMix = { recheck: 0, missing: 0, never: 0, stale: 0 };
  for (const row of queue) {
    if (row.pool === "recheck") mix.recheck += 1;
    else if (row.pool === "missing") mix.missing += 1;
    else if (row.lastVerifiedAt) mix.stale += 1;
    else mix.never += 1;
  }
  return mix;
}

export interface PriceRefreshOptions {
  /** Her ilan için okunur bir satır (canlı mı, fiyat/km değişti mi, kaldırılmış mı, engel mi) verilir; verilmezse sessiz çalışır. */
  onLine?: (line: string) => void;
}

export async function runPriceRefresh(
  limit = 500,
  progressOffset?: number,
  progressTotal?: number,
  options: PriceRefreshOptions = {}
): Promise<ScrapeJobResult> {
  // Parti boyunca bu ilanlar bu süreç adına kilitlenir: başka bir makinede (ör. laptop) aynı anda çalışan doğrulayıcı aynı ilanları almaz.
  const by = `${verifyClaimId()}:${randomUUID()}`;
  const queue = await pickArabamRefreshQueue(limit, new Date(), { by, leaseMs: Math.max(30 * 60_000, limit * 15_000) });
  try {
    options.onLine?.(`  📋 Bu partinin sırası (${queue.length} ilan): ${describeQueueMix(queueMix(queue))}`);
    const { result, aliveIds, goneIds, attemptedIds, blockedIds } = await refetchByUrls(
      queue,
      "Fiyat taraması",
      progressOffset,
      progressTotal,
      options.onLine
    );

    // Yalnızca gerçekten denenenler "denendi" olur (engelle yarıda bırakılan partinin kalanı kuyrukta başta kalır); engellenenler
    // "blocked" damgası alır ve 6 saat dinlendirilir.
    const blocked = new Set(blockedIds.map(String));
    await markVerifyAttempt(attemptedIds.filter((id) => !blocked.has(String(id))));
    await markVerifyAttempt(blockedIds, new Date(), "blocked");
    // Yeniden kontrol bayrağını yalnızca KESİN sonuç alınan arşiv kayıtlarında kaldır;
    // engellenen denemeler bir sonraki turda tekrar sıraya girsin.
    const decided = new Set([...aliveIds, ...goneIds].map(String));
    const settledRechecks = queue.filter((d) => d.status === "removed" && decided.has(String(d._id))).map((d) => d._id);
    if (settledRechecks.length > 0) {
      await Car.updateMany({ _id: { $in: settledRechecks } }, { $unset: { needsRecheck: 1 } }, { timestamps: false });
    }

    return result;
  } finally {
    await releaseVerifyClaims(by);
  }
}


export async function runAddressBackfill(limit = 2000): Promise<ScrapeJobResult> {
  const missing = await Car.find({
    sourceSite: "arabam",
    listingUrl: { $nin: ["", null] },
    $or: [{ address: "" }, { address: null }, { address: { $exists: false } }],
  })
    .limit(limit)
    .select("listingUrl")
    .lean<{ listingUrl: string }[]>();

  return (await refetchByUrls(missing, "Adres tamamlama")).result;
}


async function refetchByUrls(
  docs: { listingUrl: string; _id?: mongoose.Types.ObjectId }[],
  label: string,
  progressOffset?: number,
  progressTotal?: number,
  onLine?: (line: string) => void
): Promise<{
  result: ScrapeJobResult;
  aliveIds: mongoose.Types.ObjectId[];
  goneIds: mongoose.Types.ObjectId[];
  attemptedIds: mongoose.Types.ObjectId[];
  blockedIds: mongoose.Types.ObjectId[];
}> {
  const hrefToId = new Map<string, mongoose.Types.ObjectId>();
  // Adresi bozuk kayıtlar hiç denenemez; yine de "denendi" sayılır ki kuyruğun başında takılı kalmasınlar.
  const unparsableIds: mongoose.Types.ObjectId[] = [];
  const hrefs = docs
    .map((c) => {
      try {
        const href = new URL(c.listingUrl).pathname;
        if (c._id) hrefToId.set(href, c._id);
        return href;
      } catch {
        if (c._id) unparsableIds.push(c._id);
        return null;
      }
    })
    .filter((h): h is string => !!h);

  const counter = createSaveCounter();
  const { counts } = counter;
  const aliveIds: mongoose.Types.ObjectId[] = [];
  const onListing = async (listing: ScrapedListing) => {
    let detail: SaveDetail | undefined;
    const result = await saveListing(listing, { onDetail: onLine ? (d) => (detail = d) : undefined });
    counter.add(result);
    if (onLine) {
      const kind = result === "reactivated" ? "reactivated" : result === "updated" ? "changed" : result === "skipped" ? "skipped" : "alive";
      onLine(formatVerifyLine({ kind, title: listing.title || titleFromHref(listing.listingUrl), detail }));
    }
    try {
      const id = hrefToId.get(new URL(listing.listingUrl).pathname);
      if (id) aliveIds.push(id);
    } catch {
      // geçersiz URL: sayaç yine de işlendi
    }
  };

  const goneIds: mongoose.Types.ObjectId[] = [];
  const onGone = (href: string) => {
    const id = hrefToId.get(href);
    if (id) goneIds.push(id);
    onLine?.(formatVerifyLine({ kind: "gone", title: titleFromHref(href) }));
  };

  let fetched = 0;
  const errors: string[] = [];
  const stats = createDetailFetchStats();
  if (onLine) {
    stats.onBlocked = (href) => onLine(formatVerifyLine({ kind: "blocked", title: titleFromHref(href) }));
    stats.onUnparsed = (href) => onLine(formatVerifyLine({ kind: "unparsed", title: titleFromHref(href) }));
  }
  try {
    fetched = await refetchArabamDetails(hrefs, onListing, onGone, progressOffset, progressTotal, stats);
  } catch (error) {
    errors.push(error instanceof Error ? error.message : "bilinmeyen hata");
  }
  const idsOf = (set: Set<string>) => [...set].map((href) => hrefToId.get(href)).filter((id): id is mongoose.Types.ObjectId => !!id);
  const attemptedIds = [...idsOf(stats.attempted), ...unparsableIds];
  const blockedIds = idsOf(stats.blocked);

  // Arşivleme: ilan sayfası 404/410 verdi, kategori sayfasına yönlendi ya da
  // "yayında değil" yazıyor (güçlü kanıt). Yine de partinin büyük kısmı ölü
  // görünüyorsa bu bir engel/site değişikliğidir; hiçbir şey arşivlenmez.
  let archived = 0;
  let breakerNote = "";
  if (breakerTripped(fetched + goneIds.length, goneIds.length)) {
    breakerNote = ` DEVRE KESİCİ: ${goneIds.length}/${fetched + goneIds.length} ilan ölü göründü, arşivleme yapılmadı.`;
  } else {
    archived = await archiveListings(goneIds, "arabam: ilan sayfası kaldırılmış / kategoriye yönlendirilmiş");
  }

  return {
    aliveIds,
    goneIds: breakerNote ? [] : goneIds,
    attemptedIds,
    blockedIds,
    result: {
      success: true,
      checked: stats.attempted.size,
      blocked: stats.blocked.size,
      aborted: stats.aborted,
      message:
        `${label}: ${stats.attempted.size} ilan kontrol edildi` +
        (stats.blocked.size > 0 ? ` (${stats.blocked.size} tanesi engel yüzünden okunamadı${stats.aborted ? ", parti erken bırakıldı" : ""})` : "") +
        `, ${counts.updated} güncellendi` +
        (counts.reactivated > 0 ? `, ${counts.reactivated} arşivden geri alındı` : "") +
        (archived > 0 ? `, ${archived} kaynaktan kaldırılmış olarak arşivlendi` : "") +
        breakerNote +
        (errors.length > 0 ? ` (hata: ${errors.join(" | ")})` : "."),
      inserted: counts.inserted,
      updated: counts.updated,
      reactivated: counts.reactivated,
      deleted: archived,
      sources: [{ source: "arabam", fetched, saved: counts.saved }],
    },
  };
}
