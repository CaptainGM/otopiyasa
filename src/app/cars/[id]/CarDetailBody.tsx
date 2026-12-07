import Link from "next/link";
import type { ReactNode } from "react";
import { displayTransmission } from "@/lib/transmission-label";

import { User } from "@/models/User";
import { maskName } from "@/lib/form-options";
import { DamageDiagram } from "@/components/DamageDiagram";
import { BuyerChecklistCard } from "@/components/BuyerChecklistCard";
import { buildBuyerChecklist } from "@/lib/buyer-checklist";
import { buildShareSummary } from "@/lib/share-summary";
import { appBaseUrl } from "@/lib/app-url";
import { heavyDamageRecord } from "@/lib/damage-effective";
import { CarGallery } from "@/components/CarGallery";
import { RecentlyViewedTracker } from "@/components/RecentlyViewedTracker";
import { ScrollToTop } from "@/components/ScrollToTop";
import { CompareButton } from "@/components/CompareButton";
import { CarPriceHistoryChart } from "@/components/CarPriceHistoryChart";
import { PriceHistogram } from "@/components/PriceHistogram";
import { PricePredictionBadge } from "@/components/PricePredictionBadge";
import { getSimilarCarIds, loadCarsInOrder, SIMILAR_PAGE_SIZE } from "@/lib/recommendations";
import { CarCard } from "@/components/CarCard";
import { SimilarListingsMore } from "@/components/SimilarListingsMore";
import { serializeCarListItem } from "@/lib/serialize-car-list-item";
import { SourceBadge } from "@/components/SourceBadge";
import { Icon } from "@/components/Icon";
import { MarketGauge } from "@/components/MarketGauge";
import { PriceScaleCard } from "@/components/PriceScaleCard";
import { ListingQualityBadge } from "@/components/ListingQualityBadge";
import { listingCompleteness, showsListingQuality } from "@/lib/listing-completeness";
import { loadPriceScale } from "@/lib/price-scale-data";
import { evaluateListingsEquipment } from "@/lib/package-equipment";
import { MarketTempoCard } from "@/components/MarketTempoCard";
import { carHeadline } from "@/lib/car-headline";
import { ShareButton } from "@/components/ShareButton";
import { ValuationReportModal } from "@/components/ValuationReportModal";
import { resolveTechnicalSpecs } from "@/lib/catalog/specs-catalog";
import { horsepowerText, isCertainSpec, type TechSpecFieldName } from "@/lib/certainty";
import { connectDB } from "@/lib/mongodb";
import { Car } from "@/models/Car";
import { getMarketMap, segmentKey } from "@/lib/market-price";
import { liveFairValue } from "@/lib/market-fair";
import { intervalScale, priceRange, rangeFactorsFromScale } from "@/lib/price-interval";
import { detectPriceAnomaly } from "@/lib/anomaly";
import { formatNumber, formatPrice, formatRelativeTr } from "@/lib/utils";
import { featureChips } from "@/lib/feature-chips";
import { PENDING_FEATURE_LABEL } from "@/lib/scraper/feature-merge";
import { isLeanCarDoc, serializeCar } from "@/lib/serialize-car";
import { MiniMap } from "@/components/MiniMap";
import { FuelCostCard } from "@/components/FuelCostCard";
import { ListingDescription } from "@/components/ListingDescription";
import { formatListingDescription } from "@/lib/listing-description";
import { mentionsPrepayment, sanitizeListingDescription } from "@/lib/description-safety";
import { assignColumns, checklistHeight, FUEL_CARD, leftBaseHeight, MAP_BLOCK, rightBaseHeight, specsHeight } from "@/lib/detail-layout";
import { getFuelCostForCar } from "@/lib/fuel-cost-data";
import { resolvePlacement } from "@/lib/district-coords";
import { isManualArchive, publicRemovedReason } from "@/lib/archive-reason";
import {
  AdminListingPanel,
  AdminPriceScaleIsland,
  FavoriteOrLogin,
  SellerPhoneNote,
  ViewCounter,
  ViewerOfferBox,
  ViewerQuestions,
  ViewerReportButton,
} from "@/components/ListingViewerIslands";
import { cached, CACHE_TTL } from "@/lib/cache";
import { PUBLIC_LISTING_FILTER } from "@/lib/listing-visibility";
import { enrichArabamCarIfNeeded } from "@/lib/scraper/enrich-arabam";
import { LIFECYCLE } from "@/lib/scraper/listing-lifecycle";

/** Kaynaktaki son kontrol, açılınca öncelik verilecek kadar eski mi (bkz. requestPriorityVerify). */
function isStaleCheck(lastChecked?: string | Date | null): boolean {
  if (!lastChecked) return true;
  return Date.now() - new Date(lastChecked).getTime() > LIFECYCLE.priorityStaleMs;
}

/** Fiyat dağılımı için segment fiyatları: önce marka+model, az ise yalnız marka. */
async function loadSegmentPrices(
  brand: string,
  model: string,
  vehicleClass?: string
): Promise<{ label: string; prices: number[] }> {
  const classFilter = vehicleClass ? { vehicleClass: vehicleClass === "otomobil" ? { $in: ["otomobil", null] } : vehicleClass } : {};
  const mm = (
    await Car.find({ brand, model, ...classFilter, ...PUBLIC_LISTING_FILTER }).select("price").limit(200).lean()
  ).map((doc) => doc.price as number);
  if (mm.length >= 5) return { label: `${brand} ${model}`, prices: mm };
  const b = (
    await Car.find({ brand, ...classFilter, ...PUBLIC_LISTING_FILTER }).select("price").limit(200).lean()
  ).map((doc) => doc.price as number);
  return { label: brand, prices: b };
}

export async function CarDetailBody({ carDoc }: { carDoc: any }) {
  // Arabam ilanıysa ve henüz tüm fotoğrafları / açıklaması çekilmemişse zenginleştir. Vercel'de çalışmaz:
  // Arabam Cloudflare ile yurt dışı sunucuları engelliyor, istek her seferinde boşa 600 ms bekletiyordu.
  // Arabam zenginleştirmesi web isteğinde bekletilmez (bekçi arka planda yapar)
  const isInactive = carDoc.status === "removed" || carDoc.status === "sold";
  const status = carDoc.moderationStatus;

  const { brand, model, year } = carDoc;
  // Fiyat skalası kartı yalnızca yöneticiye gösterilir (kullanıcı için bilgi katmaz); fiyat analizindeki emsal medyanı herkese açık kalır.



  // Tek ölçü: üstteki gösterge, fiyat analizi ve listelerdeki kart aynı adil değere bakar (bkz. lib/market-fair.ts;
  // anlık sonuç kayıttan farklıysa ilanın üstüne yazılır).
  // Fiyat skalası ve ilan sahibi de aynı grupta: ardışık beklemek soğuk sunucuda saniyeleri ekliyordu.
  const [marketMap, { prediction, fields: fair }, segment, favoriteCount, fuelCost, priceScale, owner, similar, equipment] = await Promise.all([
    getMarketMap([{ brand, model, year, vehicleClass: carDoc.vehicleClass }]),
    liveFairValue(carDoc),
    cached(`segment:${brand}|${model}|${carDoc.vehicleClass || "otomobil"}`, CACHE_TTL.medium, () => loadSegmentPrices(brand, model, carDoc.vehicleClass)),
    cached(`favCount:${carDoc._id}`, CACHE_TTL.short, () => Promise.race([User.countDocuments({ favorites: carDoc._id }), new Promise<number>((r) => setTimeout(() => r(0), 400))])),
    // Yakıt maliyeti hesaplanamazsa (fiyat kaynağına ulaşılamadı, tüketim bilinmiyor) kart gösterilmez.
    Promise.race([getFuelCostForCar(carDoc).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 800))]),
    // Fiyat skalası: emsallerin yıl, km, hasar ve donanım kademelerine göre medyanı. Ortalama satırı bu kademeyi gösterir.
    loadPriceScale(carDoc._id.toString(), carDoc),
    // Üye ilanına özel: ilanı veren kişinin adı. Derlenen (arabam/otomerkezi) ilanlarda karşılığı yok, sorgu çalıştırılmaz.
    carDoc.sourceSite === "user" && carDoc.ownerId ? User.findById(carDoc.ownerId).select("name").lean<{ name?: string }>() : Promise.resolve(null),
    // Benzer ilanlar: ilk sayfa HTML'de, devamı "Daha fazlasını gör" ile /api/cars/[id]/similar'dan (aynı sıralama).
    cached(`similar:v2:${carDoc._id.toString()}|${brand}|${model}|${year}|${carDoc.mileage}`, CACHE_TTL.medium, async () => {
      const ids = await getSimilarCarIds(
        carDoc._id.toString(),
        { brand, model, year: carDoc.year, mileage: carDoc.mileage, vehicleClass: carDoc.vehicleClass },
        carDoc
      );
      return { total: ids.length, cars: await loadCarsInOrder(ids.slice(0, SIMILAR_PAGE_SIZE)) };
    }),
    // Değerleme raporundaki donanım matrisi: karşılaştırma ekranıyla aynı hesap (aynı paketteki ilanların payı dahil). Gecikirse
    // rapor yalnızca metin ve kurallarla kendisi hesaplar.
    Promise.race([
      evaluateListingsEquipment([
        {
          brand,
          model,
          year,
          vehicleClass: carDoc.vehicleClass,
          title: carDoc.title,
          description: carDoc.description,
          features: carDoc.features,
          sourceSite: carDoc.sourceSite,
          listingUrl: carDoc.listingUrl,
        },
      ])
        .then((r) => r[0] ?? null)
        .catch(() => null),
      new Promise<null>((r) => setTimeout(() => r(null), 800)),
    ]),
  ]);
  const similarCars = similar.cars;

  const market = marketMap.get(segmentKey(brand, model, year, carDoc.vehicleClass));
  // Ortalama yalnızca dar bir kademeden (aynı yıl, km, hasar ya da donanım) gösterilir; aile genelinden gösterilmez.
  const scaleTier =
    priceScale?.chosen && priceScale.chosen !== "aile" ? priceScale.tiers.find((t) => t.key === priceScale.chosen) ?? null : null;
  const car = serializeCar(carDoc, market);
  // Olası fiyat aralığı: kayıtlı adil değerle saklanan ölçekten (market.fs); anlık hesaplandıysa tahminin kendisinden. Merkez fiyat
  // analizindeki adil değerle aynı (bkz. lib/price-interval.ts).
  const fairScale = (fair as { "market.fs"?: number } | null)?.["market.fs"] ?? intervalScale(prediction, carDoc.year);
  const fairRange = priceRange(prediction.predictedPrice, rangeFactorsFromScale(fairScale, prediction.sampleSize, "ilan"));

  // Hiç yeniden doğrulanmamış ilanda son kontrol, ilanın kaynakta ilk görüldüğü andır.
  const lastChecked = car.lastVerifiedAt || car.createdAt;
  // Kaydedilmiş scraper koordinatları il merkezidir; tam konum sayılmaz. Adres varsa ilçe,
  // yoksa il merkezi tahmini gösterilir.
  const mapPoint = resolvePlacement(car.city || "", car.address, 0, car.description);

  /**
   * Üye ilanına özel veri: ilanı veren kişinin adı (sorgusu yukarıdaki paralel grupta).
   */
  let sellerName = "Üye";
  if (carDoc.sourceSite === "user" && carDoc.ownerId) {
    /**
     * GİZLİLİK: ilan sayfası herkese açık. Satıcının tam adı ve telefonu
     * burada dururken teklif/mesaj akışının anlamı kalmaz, üstelik bu
     * bilgiler toplu olarak kazınabilir. Ad maskelenir ("B**** Ş****"),
     * telefon HİÇ gönderilmez — alıcı ancak teklifi KABUL EDİLİNCE
     * sohbette görür (bkz. api/offers/[id] serializeOffer).
     * İşletme adı ticari unvandır, maskelenmez.
     */
    sellerName = carDoc.businessName || maskName(owner?.name || "");
  }

  const segmentLabel = segment.label;
  const segmentPrices = segment.prices;
  const anomaly = detectPriceAnomaly(car.price, segmentPrices);

  const chartData = car.priceHistory.map((point) => ({
    date: new Date(point.recordedAt).toLocaleDateString("tr-TR", { timeZone: "Europe/Istanbul" }),
    price: point.price,
  }));

  const techSpecs = resolveTechnicalSpecs({
    brand: car.brand,
    model: car.model,
    year: car.year,
    vehicleClass: carDoc.vehicleClass,
    title: car.title,
    sourceSite: carDoc.sourceSite,
    features: car.features,
  });

  const f = car.features;
  // Kesinlik değer başına (lib/certainty.ts): ilanın kendi değeri, eşdeğer ilanlardan doldurulmuş değer ve resmi veri düz;
  // katalog/türetilmiş tahmin "~" (eskiden bagaj, boş ağırlık ve tahmini depo "~"suz yazılıyordu).
  const mark = (field: TechSpecFieldName) => (isCertainSpec(techSpecs, field) ? "" : "~");
  const hpText = horsepowerText(f, carDoc.sourceSite);
  const specGroups: { title: string; rows: { label: string; value: string }[] }[] = [
    {
      title: "Genel",
      rows: [
        { label: "Marka", value: car.brand },
        { label: "Model", value: car.model },
        { label: "Yıl", value: String(car.year) },
        { label: "Kilometre", value: `${formatNumber(car.mileage)} km` },
        { label: "Renk", value: f.color },
        { label: "Kasa tipi", value: f.bodyType },
      ],
    },
    {
      title: "Motor & performans",
      rows: [
        f.engineSize ? { label: "Motor hacmi", value: `${f.engineSize} L` } : null,
        hpText ? { label: "Motor gücü", value: hpText } : null,
        techSpecs.torque ? { label: "Tork", value: `${mark("torque")}${techSpecs.torque} Nm` } : null,
        techSpecs.topSpeed ? { label: "Maksimum hız", value: `${mark("topSpeed")}${techSpecs.topSpeed} km/s` } : null,
        techSpecs.acceleration ? { label: "0-100 km/s", value: `${mark("acceleration")}${techSpecs.acceleration} sn` } : null,
        { label: "Yakıt", value: f.fuelType },
        { label: "Vites", value: displayTransmission(f.transmission) },
        f.drivetrain ? { label: "Çekiş", value: f.drivetrain } : null,
        f.avgFuelConsumption ? { label: "Ort. yakıt tüketimi", value: f.avgFuelConsumption } : null,
        techSpecs.fuelTank ? { label: "Yakıt deposu", value: `${mark("fuelTank")}${techSpecs.fuelTank}` } : null,
        techSpecs.trunkCapacity ? { label: "Bagaj hacmi", value: `${mark("trunkCapacity")}${techSpecs.trunkCapacity} L` } : null,
        techSpecs.curbWeight ? { label: "Boş ağırlık", value: `${mark("curbWeight")}${techSpecs.curbWeight} kg` } : null,
      ].filter((r): r is { label: string; value: string } => r !== null),
    },
    {
      title: "İlan bilgileri",
      rows: [
        { label: "Konum", value: car.address?.trim() || car.city },
        car.listingDate ? { label: "İlan tarihi", value: car.listingDate } : null,
        car.sellerType ? { label: "Satıcı", value: car.sellerType } : null,
        car.paintChange ? { label: "Boya / değişen", value: car.paintChange } : null,
        // Üye ilanında boya bilgisi girildiyse hasar kaydı da bilinir: "Belirtilmemiş" yanlış görünürdü.
        // Hasar bayrağının anlamı kaynağa göre değişir: Arabam'da "ağır hasarlı", kurumsal kaynaklarda her tramer kaydı (bkz. heavyDamageRecord).
        {
          label: "Hasar durumu",
          value: car.damageFlag
            ? heavyDamageRecord(car)
              ? car.sourceSite === "user"
                ? "Hasar kaydı var (tramer ya da ağır hasar)"
                : "Ağır hasar kaydı var"
              : "Hasar kaydı (tramer) var"
            : car.sourceSite === "user" && car.paintChange
              ? "Hasar kaydı yok"
              : "Belirtilmemiş",
        },
        { label: "Görüntülenme", value: formatNumber(car.viewCount || 0) },
        { label: "Favori sayısı", value: formatNumber(favoriteCount) },
      ].filter((r): r is { label: string; value: string } => r !== null),
    },
  ];

  // Satıcıya / eksperde sorulacaklar: yalnızca yayındaki ilanda (arşivde soracak satıcı yok). Fiyat uyarısı göstergeyle aynı adil değerden.
  const checklist =
    car.status === "active"
      ? buildBuyerChecklist({
          year: car.year,
          mileage: car.mileage,
          price: car.price,
          sourceSite: car.sourceSite,
          sellerType: car.sellerType,
          damageFlag: car.damageFlag,
          paintChange: car.paintChange,
          damageParts: car.damageParts,
          descDamage: car.descDamage,
          description: car.description,
          features: car.features,
          fair: fair?.["market.fair"] ?? null,
          fairN: fair?.["market.fairN"] ?? null,
        })
      : [];

  // Paylaşım özeti: WhatsApp'ta başlık + bağlantı yerine fiyat, piyasa konumu, km, yakıt, vites, şehir ve hasar özeti gider.
  const shareSummary = buildShareSummary({
    title: `${car.year} ${carHeadline(car)}`,
    price: car.price,
    mileage: car.mileage,
    city: car.address?.trim() || car.city,
    sourceSite: car.sourceSite,
    damageFlag: car.damageFlag,
    paintChange: car.paintChange,
    descDamage: car.descDamage,
    features: car.features,
    fair: fair?.["market.fair"] ?? null,
    fairN: fair?.["market.fairN"] ?? null,
  });

  // Üst bölümün iki sütunu dengelenir: ikincil kartlar kısa sütuna konur, altta büyük boşluk kalmaz (bkz. lib/detail-layout.ts).
  const isUserListing = car.sourceSite === "user";
  // İlan kalitesi yalnızca yayındaki ve güvenilir çekilen ilanda gösterilir (arşivde fotoğraf kısaltılır); liste kartlarında yok.
  const quality =
    showsListingQuality(car)
      ? listingCompleteness({
          title: car.title,
          vehicleClass: carDoc.vehicleClass,
          images: car.images,
          description: car.description,
          paintChange: car.paintChange,
          damageParts: car.damageParts,
          damageFlag: car.damageFlag,
          features: car.features,
        })
      : null;
  const specsCard = (
    <div className="card p-5">
      <h2 className="font-display mb-5 text-xl font-semibold">Teknik özellikler</h2>
      <div className="space-y-5">
        {specGroups.map((group) => (
          <div key={group.title}>
            <p className="eyebrow mb-2">{group.title}</p>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 sm:grid-cols-2">
              {group.rows.map((row) => (
                <div key={row.label} className="flex items-center justify-between gap-3 border-b border-[var(--border)] pb-2">
                  <dt className="text-sm text-[var(--muted)]">{row.label}</dt>
                  <dd className="text-right text-sm font-medium">{row.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
        <p className="text-[11px] leading-relaxed text-slate-500">
          Önünde “~” olan teknik değer doğrulanmamış tahmindir. Düz değer ilanın kendisinde, aynı marka, model ve motordaki başka
          ilanlarda ya da marka resmi sitesinde yazar; beygir kaynakta aralık verildiyse aralık gösterilir.
        </p>
        {f.specSource && <p className="text-[11px] text-slate-600">Teknik katalog verisi kaynağı: {f.specSource}</p>}
      </div>
    </div>
  );
  const mapCard = mapPoint ? (
    <div className="card flex flex-1 flex-col p-5">
      <h3 className="mb-2 text-sm text-slate-500">Konum</h3>
      <MiniMap
        fill
        lat={mapPoint.lat}
        lng={mapPoint.lng}
        zoom={mapPoint.level === "province" ? 9 : mapPoint.level === "district" ? 12 : 14}
        note={mapPoint.level === "district" ? "Yaklaşık konum: ilçe merkezi" : "Yaklaşık konum: il merkezi"}
      />
    </div>
  ) : null;
  // Piyasa temposu bu sütunlarda değil: veri yoksa hiç çizilmez, yüksekliği önceden bilinmez; alt kartta gösterilir.
  const showTempo = car.status === "active" && !isUserListing;
  const movable: Array<{ key: string; height: number; node: ReactNode }> = [];
  if (fuelCost) movable.push({ key: "fuel", height: FUEL_CARD, node: <FuelCostCard cost={fuelCost} /> });
  movable.push({
    key: "specs",
    height: specsHeight(specGroups.map((group) => group.rows.length), Boolean(f.specSource)),
    node: specsCard,
  });
  if (mapCard) movable.push({ key: "map", height: MAP_BLOCK, node: mapCard });
  const columns = assignColumns(
    movable.map(({ key, height }) => ({ key, height })),
    leftBaseHeight(
      car.images && car.images.length > 0 ? car.images.length : 1,
      (formatListingDescription(car.description) ?? "").length,
      checklistHeight(checklist.length)
    ),
    rightBaseHeight(isUserListing, Boolean(priceScale))
  );
  // Sütunun son bloğu (çoğunlukla harita) kalan boyu doldurur: iki sütun aynı çizgide biter. Telefonda tek sütun, uygulanmaz.
  const placed = (keys: string[]) =>
    keys.map((key, index) => (
      <div key={key} className={index === keys.length - 1 ? "lg:flex lg:flex-1 lg:flex-col lg:[&>*]:flex-1" : undefined}>
        {movable.find((block) => block.key === key)?.node}
      </div>
    ));

  return (
    <div className="relative space-y-8 pb-10">
      <ScrollToTop id={car._id} />
      <RecentlyViewedTracker carId={car._id} />
      <ViewCounter carId={car._id} />
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <Link href="/" className="btn btn-ghost -ml-2 text-sm">
          <Icon name="arrowLeft" size={16} />
          Keşfet
        </Link>
        {isInactive && <span className="badge badge-danger">Arşiv kaydı</span>}
      </div>

      {/* Yalnızca yöneticide görünür (tarayıcıda karar verilir; sayfa herkes için aynı önbellekte). Geniş ekranda sol boşlukta. */}
      <AdminListingPanel
        carId={car._id}
        status={carDoc.status || "active"}
        manualArchive={isManualArchive(carDoc.removedReason)}
        canVerify={!isUserListing && Boolean(carDoc.listingUrl)}
      />

      {/* Arşivdeki / Satılan İlan Uyarısı & Orijinal Link Doğrulama */}
      {isInactive && (
        <div className="rounded-2xl border border-rose-500/30 bg-gradient-to-r from-rose-950/40 via-slate-900/80 to-rose-950/40 p-4 sm:p-5 shadow-xl backdrop-blur-md flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-rose-500/20 text-rose-400 border border-rose-500/30">
              <Icon name="clock" size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold text-white">
                  Piyasa Arşivi: Bu İlan Satılmış veya Yayından Kaldırılmıştır
                </h2>
                <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[11px] font-bold text-rose-300 border border-rose-500/30">
                  Arşiv Kaydı
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-300 leading-relaxed max-w-2xl">
                Bu araç orijinal sitede (<strong className="text-rose-200 capitalize">{carDoc.sourceSite}</strong>) yayından kalkmıştır. Fiyat geçmişi, ekspertiz hasar durumu ve teknik özellikleri piyasa analitiği referansı amacıyla görüntülenmektedir.
              </p>
              {carDoc.removedAt && (
                <p className="mt-1 text-[11px] text-rose-200/80">
                  Arşive taşındı: {new Date(carDoc.removedAt).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" })}
                  {publicRemovedReason(carDoc.removedReason) ? ` — ${publicRemovedReason(carDoc.removedReason)}` : ""}
                </p>
              )}
            </div>
          </div>
          {carDoc.listingUrl && (
            <a
              href={carDoc.listingUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="shrink-0 inline-flex items-center gap-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-500/30 px-4 py-2.5 text-xs font-bold transition shadow-sm"
              title="İlanın orijinal sitede gerçekten kapandığını doğrulamak için aç"
            >
              <Icon name="external" size={14} />
              Orijinal kaynakta doğrula
            </a>
          )}
        </div>
      )}

      {/* Masaüstünde sol sütun: galeri, altında açıklama ve hasar/boya (fotoğrafın altı boş kalmasın); sağ sütun: başlık,
          fiyat, analiz, eylemler. Telefonda sıra: galeri → bilgiler → açıklama. */}
      <div className="grid gap-8 lg:grid-cols-[1.1fr_0.9fr] lg:grid-rows-[auto_1fr] lg:items-start">
        <div className="lg:col-start-1 lg:row-start-1">
          {/* Rozet fotoğrafın dışında, sol üstte (siyah alanda). */}
          {quality && <div className="mb-3"><ListingQualityBadge quality={quality} /></div>}
          <CarGallery
            images={car.images && car.images.length > 0 ? car.images : [car.imageUrl]}
            title={car.title}
          />
        </div>

        <div className="flex flex-col gap-5 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-stretch">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              <SourceBadge source={car.sourceSite} />
              {car.damageFlag && (
                <span className="badge badge-danger">{heavyDamageRecord(car) && car.sourceSite !== "user" ? "Ağır hasar kaydı" : "Hasar kaydı"}</span>
              )}
              {car.status === "sold" && <span className="badge">Satıldı</span>}
              {car.status === "removed" && <span className="badge badge-danger">Yayından kaldırıldı</span>}
            </div>
          </div>

          <div>
            <p className="eyebrow">
              <span className="text-[var(--text)]">{car.year}</span>
              <span className="mx-2 text-[var(--faint)]">/</span>
              {car.city}
            </p>
            <h1 className="font-display mt-1.5 text-3xl font-bold leading-[1.08] md:text-[2.5rem]">{carHeadline(car)}</h1>
            {carHeadline(car) !== car.title && <p className="mt-2 text-sm text-[var(--muted)]">{car.title}</p>}
            <p className="num mt-3 flex flex-wrap gap-x-3 gap-y-1 text-sm text-[var(--muted)]">
              <span className="inline-flex items-center gap-1.5">
                <Icon name="road" size={15} className="text-[var(--faint)]" />
                {formatNumber(car.mileage)} km
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Icon name="pin" size={15} className="text-[var(--faint)]" />
                {car.city}
              </span>
            </p>
            {car.status === "active" && car.sourceSite !== "user" && lastChecked && (
              <p
                className="mt-2 inline-flex items-center gap-1.5 text-xs text-[var(--cheap)]"
                title={new Date(lastChecked).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" })}
              >
                <Icon name="check" size={14} strokeWidth={2} />
                Kaynakta son kontrol: {formatRelativeTr(lastChecked)}
              </p>
            )}
            {car.status === "active" && car.sourceSite === "arabam" && isStaleCheck(lastChecked) && (
              <p className="mt-0.5 text-xs text-slate-400">
                Bu ilan açıldığı için kaynağında yeniden kontrol sırasına alındı; fiyat ya da durum değiştiyse kısa süre içinde
                güncellenir.
              </p>
            )}
          </div>

          <div className="space-y-3 border-y border-[var(--border)] py-4">
            <p className="num text-[2.4rem] font-semibold leading-none tracking-tight">{formatPrice(car.price)}</p>
            {/* Kayıtlı adil değer yoksa (yeni ilan, saatlik tur henüz almadı) fiyat analiziyle aynı anlık hesap kullanılır: iki yer çelişmez. */}
            <MarketGauge
              price={car.price}
              avg={fair?.["market.fair"] ?? prediction?.predictedPrice}
              count={fair?.["market.fairN"] ?? prediction?.sampleSize}
              size="md"
            />
          </div>

          {car.status === "sold" && (
            <div className="rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-sm text-slate-300">
              <strong>Bu ilan satıldı olarak işaretlendi.</strong> Yeni teklif ya da soru gönderilemez.
            </div>
          )}



          <PricePredictionBadge
            actualPrice={car.price}
            prediction={prediction}
            marketAvgPrice={scaleTier?.median ?? undefined}
            marketListingCount={scaleTier?.n ?? undefined}
            marketBasisLabel={scaleTier ? scaleTier.label : undefined}
            range={fairRange}
          />

          {priceScale && <AdminPriceScaleIsland scale={priceScale} />}


          {(() => {
            // Bilinen özellikler etiket; kaynaktan henüz okunmamışlar etiket gibi yan yana durmaz (renk etiketinin
            // yanında "Özellikler doğrulanıyor" anlamsız görünüyordu), hangisinin beklendiğini söyleyen bir satır olur.
            const known = featureChips([car.features.fuelType, displayTransmission(car.features.transmission), car.features.bodyType, car.features.color]).filter(
              (c) => !c.pending
            );
            const pending = (
              [
                [car.features.fuelType, "yakıt"],
                [car.features.transmission, "vites"],
                [car.features.bodyType, "kasa tipi"],
                [car.features.color, "renk"],
              ] as const
            )
              .filter(([value]) => value === PENDING_FEATURE_LABEL)
              .map(([, name]) => name);
            if (known.length === 0 && pending.length === 0) return null;
            return (
              <div className="space-y-2">
                {known.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {known.map((c) => (
                      <span key={c.label} className="badge">
                        {c.label}
                      </span>
                    ))}
                  </div>
                )}
                {pending.length > 0 && (
                  <p className="flex items-center gap-1.5 text-xs text-[var(--muted)]">
                    <Icon name="clock" size={13} />
                    {pending.join(", ").replace(/, ([^,]*)$/, " ve $1").replace(/^./, (ch) => ch.toLocaleUpperCase("tr"))} bilgisi
                    kaynaktan doğrulanıyor.
                  </p>
                )}
              </div>
            );
          })()}




          {/* Üye ilanıysa iletişim + işletme rozeti */}
          {car.sourceSite === "user" && (
            <div className="rounded-2xl border border-emerald-400/20 bg-emerald-500/5 p-4">
              <div className="mb-2 flex items-center gap-2">
                <span className="text-sm font-semibold text-emerald-200">İletişim</span>
                {car.businessName ? (
                  <span className="badge border-amber-400/30 bg-amber-500/15 text-amber-300">
                    İşletme · {car.businessName}
                  </span>
                ) : (
                  <span className="badge">Sahibinden</span>
                )}
                {status === "pending" && (
                  <span className="badge border-amber-400/30 bg-amber-500/15 text-amber-300">
                    Moderasyonda (yalnızca sen görüyorsun)
                  </span>
                )}
              </div>
              <SellerPhoneNote carId={car._id} />
              {/* İlanı veren üye — derlenen ilanlarda böyle bir muhatap yok. */}
              <p className="mt-2 text-xs text-slate-400">
                İlan sahibi: <span className="text-slate-300">{sellerName}</span>
              </p>
            </div>
          )}

          {/* Pazarlık yalnızca ÜYE ilanlarında: derlenen ilanların satıcısı
              sitemizde kayıtlı değil, teklif iletilecek muhatap yok. Satılmış/
              kaldırılmış ilanda da yeni teklif alınmaz (üstteki banner açıklıyor). */}
          {car.sourceSite === "user" && status !== "rejected" && (car.status ?? "active") === "active" && (
            <ViewerOfferBox carId={car._id} listingPrice={car.price} minOffer={car.minOffer || 0} />
          )}

          <div className="flex flex-wrap gap-2.5">
            {car.listingUrl && (
              <a href={car.listingUrl} target="_blank" rel="noreferrer" className="btn btn-primary">
                Orijinal ilana git
                <Icon name="external" size={16} />
              </a>
            )}
            <FavoriteOrLogin carId={car._id} price={car.price} />
            <CompareButton carId={car._id} variant="full" />
            <ShareButton title={car.title} summary={shareSummary} url={`${appBaseUrl()}/cars/${car._id}`} />
            <ValuationReportModal
              car={{
                _id: car._id,
                title: car.title,
                brand: car.brand,
                model: car.model,
                year: car.year,
                price: car.price,
                mileage: car.mileage,
                city: car.city,
                address: car.address,
                features: car.features,
                damageFlag: car.damageFlag,
                sourceSite: car.sourceSite,
                paintChange: car.paintChange,
                damageParts: car.damageParts,
                marketAvgPrice: car.marketAvgPrice,
                marketListingCount: car.marketListingCount,
                marketFamilyLabel: car.marketScope === "family" ? car.marketFamilyLabel : undefined,
              }}
              // Emsal yetersizse anlık sonuç ilanın kendi fiyatıdır (tahmin değil): rapora tahmin diye geçirilmez.
              predictedPrice={(prediction?.sampleSize ?? 0) >= 3 ? prediction?.predictedPrice : undefined}
              fairValue={fair?.["market.fair"] ?? null}
              fairN={fair?.["market.fairN"] ?? null}
              priceRange={fairRange}
              checklist={checklist}
              equipmentCategories={equipment}
              comparables={similarCars.slice(0, 12).map((c) => ({
                _id: c._id,
                title: c.title,
                brand: c.brand,
                model: c.model,
                year: c.year,
                mileage: c.mileage,
                price: c.price,
                city: c.city,
                listingUrl: c.listingUrl,
              }))}
            />
          </div>

          <ViewerReportButton carId={car._id} />

          {placed(columns.right)}
        </div>

        <div className="flex flex-col gap-5 lg:col-start-1 lg:row-start-2 lg:self-stretch">
          <ListingDescription value={sanitizeListingDescription(car.description)} prepaymentWarning={mentionsPrepayment(car.description)} />
          {/* Hasar/boya görsel özeti */}
          <DamageDiagram
            paintChange={car.paintChange}
            damageFlag={car.damageFlag}
            damageParts={car.damageParts}
            descDamage={car.descDamage}
            sourceSite={car.sourceSite}
            description={car.description}
          />
          <BuyerChecklistCard items={checklist} />
          {placed(columns.left)}
        </div>
      </div>

      {/* grid-cols-1 (minmax(0,1fr)): telefonda grafik kartı içeriğin en küçük genişliğine uzayıp 320 px ekranı 37 px taşırıyordu. */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-stretch">
        <div className="card min-w-0 p-5">
          <h2 className="font-display mb-4 text-xl font-semibold">Fiyat geçmişi</h2>
          <CarPriceHistoryChart data={chartData} />
        </div>
        <div className="card flex min-w-0 flex-col p-5">
          <PriceHistogram prices={segmentPrices} currentPrice={car.price} segmentLabel={segmentLabel} brand={car.brand} />
          {showTempo && (
            <div className="mt-4">
              <MarketTempoCard carId={car._id} />
            </div>
          )}
        </div>
      </div>

      {/*
        SORU-CEVAP yalnızca ÜYE ilanlarında görünür (yorumların yerini aldı).
        Derlenen (arabam/otomerkezi) ilanların cevaplayacak bir satıcısı yok —
        eskiden burada bilgilendirme metni gösteriliyordu, kullanıcı bunu
        "mantıksız" buldu (soru sorulamayan bir bölüm neden var?), o yüzden
        artık böyle ilanlarda bölüm HİÇ render edilmiyor. Teknik özelliklerin
        hemen altında — kullanıcı isteği.
      */}
      {status !== "rejected" && car.sourceSite === "user" && (car.status ?? "active") === "active" && (
        <ViewerQuestions carId={car._id} />
      )}



      {similarCars.length > 0 && (
        <div className="space-y-4">
          {/* Paket adı ilanın başlığındaki serbest metin: yapısal veri değil, eşleşmede kullanılmaz. Not başlığın hemen yanında;
              dokununca sayfa akışında açılır (sağ kenarda kalıp taşmaz). Yerel açılır bölüm: sunucu bileşeninde de çalışır. */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h2 className="font-display text-xl font-semibold">
              Benzer ilanlar <span className="text-base font-normal text-slate-400">· {similar.total.toLocaleString("tr-TR")} ilan</span>
            </h2>
            <details className="group">
              <summary className="inline-flex cursor-pointer list-none items-center gap-2.5 text-sm font-semibold text-amber-300 [&::-webkit-details-marker]:hidden">
                <span>Paket adı farklı olabilir</span>
                <span aria-hidden className="grid h-8 w-8 place-items-center rounded-full bg-amber-400 text-lg font-bold text-slate-950">
                  !
                </span>
              </summary>
              <p className="mt-2 max-w-md rounded-lg border border-amber-400/40 bg-slate-900 p-3 text-sm leading-relaxed text-amber-100">
                Benzerlik motor, yakıt, vites ve beygire göre belirlenir; donanım seviyesine göre değil. Fiyatı karşılaştırırken paket farkını kendin de kontrol et.
              </p>
            </details>
          </div>
          <div className="listing-grid">
            {similarCars.map((similarCar) => (
              <CarCard key={similarCar._id} car={serializeCarListItem(similarCar)} />
            ))}
            <SimilarListingsMore carId={car._id} shownIds={similarCars.map((c) => c._id)} total={similar.total} pageSize={SIMILAR_PAGE_SIZE} />
          </div>
        </div>
      )}
    </div>
  );
}
