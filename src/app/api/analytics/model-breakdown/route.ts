import { NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { Car } from "@/models/Car";
import { getBrandModelOptions } from "@/lib/brand-models";
import { cached } from "@/lib/cache";
import { checkSharedRateLimit } from "@/lib/api-rate-limit";
import { FAMILY_CONDITION_FIELDS, FAMILY_LISTING_LIMIT, familyListingFilter } from "@/lib/family-depreciation";
import { BRAND_MODEL_INDEX } from "@/lib/query-hints";
import {
  conditionCurves,
  conditionOfRow,
  modelEffects,
  type ConditionFilter,
  type DepreciationRow,
} from "@/lib/depreciation";

export const dynamic = "force-dynamic";

// Başarılı yanıtlar CDN'de tutulur (marka listesi 1 saat, model analizi 6 saat): aynı model için her ziyaret
// veritabanına ve Vercel fonksiyonuna gitmesin. Hız sınırı (429) yanıtları saklanmaz.
const LIST_CACHE = { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" };
const MODEL_CACHE = { "Cache-Control": "public, s-maxage=21600, stale-while-revalidate=43200" };
// Cloudflare API yanıtlarını saklamıyor (cf-cache-status: DYNAMIC); asıl önbellek sunucu belleği. Model analizi 0,8-2,3 sn
// sürüyordu, mobil Değer Kaybı sekmesi her açılışta bunu bekliyordu. İlanlar saatlik değişir: 1 saat taze, 6 saat bayat.
const MODEL_TTL_MS = 60 * 60 * 1000;
const MODEL_STALE_MS = 6 * 60 * 60 * 1000;

export async function GET(request: Request) {
  const limited = await checkSharedRateLimit(request, "model-breakdown", { limit: 60, windowMs: 10 * 60 * 1000 });
  if (limited) return limited;

  const url = new URL(request.url);
  const brand = url.searchParams.get("brand")?.trim();
  const model = url.searchParams.get("model")?.trim();

  // Değer kaybı sekmesi süzgeçleri: hasar durumu ve kilometre aralığı (bkz. lib/depreciation.ts).
  const rawCondition = url.searchParams.get("hasar");
  const conditionFilter: ConditionFilter =
    rawCondition === "clean" || rawCondition === "painted" || rawCondition === "damaged" ? rawCondition : "all";
  const numParam = (name: string) => {
    const raw = url.searchParams.get(name);
    const value = raw === null || raw === "" ? NaN : Number(raw);
    return Number.isFinite(value) && value >= 0 ? Math.min(value, 2_000_000) : null;
  };
  const kmMin = numParam("kmMin");
  const kmMax = numParam("kmMax");
  // Özet yanıt (ozet=1): yalnızca değer kaybı etkileri. Değerleme raporu 12 aylık projeksiyonu bu sayfayla aynı orandan kurar;
  // marka/model listeleri ve örnek ilanlar gönderilmez.
  const summaryOnly = url.searchParams.get("ozet") === "1";

  if ((brand && brand.length > 80) || (model && model.length > 80)) {
    return NextResponse.json({ error: "Marka ve model en fazla 80 karakter olabilir." }, { status: 400 });
  }

  await connectDB();
  const options = await getBrandModelOptions();

  if (!brand || !model) {
    return NextResponse.json(
      {
        brands: options.brands,
        brandModels: options.brandModels,
        brandFamilies: options.brandFamilies,
      },
      { headers: LIST_CACHE }
    );
  }

  // Yalnızca listede olan marka/model önbelleğe girer: rastgele adlarla gelen istek sık kullanılan kayıtları atamasın.
  const known = !!(options.brandFamilies?.[brand]?.includes(model) || options.brandModels?.[brand]?.includes(model));
  const build = () => buildModelPayload({ brand, model, conditionFilter, kmMin, kmMax, summaryOnly });
  const payload = known
    ? await cached(`api:model-breakdown:v2:${brand}|${model}|${conditionFilter}|${kmMin}|${kmMax}|${summaryOnly ? 1 : 0}`, MODEL_TTL_MS, build, MODEL_STALE_MS)
    : await build();
  // Marka/model listeleri (~130 KB) önbellek kaydına konmaz, yanıtta eklenir (kendileri ayrıca önbellekte): her model kaydı
  // listelerin bir kopyasını taşıyınca kayıt başı ~150 KB oluyordu.
  const body = summaryOnly
    ? payload
    : { ...payload, brands: options.brands, brandModels: options.brandModels, brandFamilies: options.brandFamilies };
  return NextResponse.json(body, { headers: MODEL_CACHE });
}

async function buildModelPayload({
  brand,
  model,
  conditionFilter,
  kmMin,
  kmMax,
  summaryOnly,
}: {
  brand: string;
  model: string;
  conditionFilter: ConditionFilter;
  kmMin: number | null;
  kmMax: number | null;
  summaryOnly: boolean;
}): Promise<Record<string, unknown>> {
  // Aile düzeyinde süzgeç: "Tiggo 7 Pro" seçilince donanım adlarının (Excellent, Luxury…) hepsi toplanır. Tam ada eşleşme,
  // tek bir donanımın az ilanıyla etkileri "—" bırakıyordu. Fiyat tahmini de yıllık oranı aynı kümeden alır (family-depreciation).
  const allCars = await Car.find(
    await familyListingFilter(brand, model),
    // Açıklamadaki hasar özeti ve kaynak da okunur: durum adil değerle aynı kuraldan gelir (bkz. conditionOfRow; kurumsal
    // kaynakların tramer işareti ağır hasar sayılmaz).
    { year: 1, price: 1, mileage: 1, title: 1, imageUrl: 1, city: 1, ...FAMILY_CONDITION_FIELDS }
  )
    .sort({ createdAt: -1 })
    .limit(FAMILY_LISTING_LIMIT)
    // Plan ara ara tarih indeksine kayıp tüm ilanları tarıyordu (Megane 0,30 sn → 0,12; bkz. BRAND_MODEL_INDEX).
    .hint(BRAND_MODEL_INDEX)
    .lean<
    {
      _id: any;
      year: number;
      price: number;
      mileage: number;
      title?: string;
      imageUrl?: string;
      city?: string;
      sourceSite?: string;
      damageFlag?: boolean;
      paintChange?: string;
      descDamage?: { summary?: string } | null;
    }[]
  >();

  // Km aralığı tüm hesapları süzer; hasar durumu yalnızca gösterilen eğri ve dağılımları (etkiler ve durum
  // eğrileri durumdan bağımsız hesaplanır ki "hasarın etkisi" hasarsızlar süzülünce kaybolmasın).
  const inKmRange = allCars.filter((c) => (kmMin === null || (c.mileage ?? 0) >= kmMin) && (kmMax === null || (c.mileage ?? 0) <= kmMax));
  const rowsInRange: DepreciationRow[] = inKmRange.map((c) => ({
    year: c.year,
    mileage: c.mileage ?? 0,
    price: c.price,
    condition: conditionOfRow(c),
  }));
  const cars = inKmRange.filter((c, i) => conditionFilter === "all" || rowsInRange[i].condition === conditionFilter);
  const conditionCounts = {
    clean: rowsInRange.filter((r) => r.condition === "clean").length,
    painted: rowsInRange.filter((r) => r.condition === "painted").length,
    damaged: rowsInRange.filter((r) => r.condition === "damaged").length,
  };
  const maxKm = allCars.reduce((m, c) => Math.max(m, c.mileage ?? 0), 0);
  const filters = { hasar: conditionFilter, kmMin, kmMax };

  if (summaryOnly) {
    return { brand, model, count: cars.length, effects: cars.length ? modelEffects(rowsInRange) : null };
  }

  if (cars.length === 0) {
    return {
      brand,
      model,
      count: 0,
      yearlyData: [],
      mileageData: [],
      stats: null,
      filters,
      conditionCounts,
      conditionCurves: [],
      effects: null,
      maxKm,
      totalBeforeFilters: allCars.length,
    };
  }

  // 1. Yıllara Göre Değer Kaybı (Amortisman) Eğrisi
  const yearMap = new Map<
    number,
    {
      count: number;
      sumPrice: number;
      prices: number[];
      sumMileage: number;
      sampleCars: Array<{ _id: string; title: string; price: number; mileage: number; city?: string; imageUrl?: string }>;
    }
  >();
  for (const c of cars) {
    if (!c.year || !c.price) continue;
    const existing = yearMap.get(c.year) || {
      count: 0,
      sumPrice: 0,
      prices: [],
      sumMileage: 0,
      sampleCars: [],
    };
    existing.count += 1;
    existing.sumPrice += c.price;
    existing.prices.push(c.price);
    existing.sumMileage += c.mileage || 0;
    if (existing.sampleCars.length < 5) {
      existing.sampleCars.push({
        _id: String(c._id),
        title: c.title || `${brand} ${model} ${c.year}`,
        price: c.price,
        mileage: c.mileage || 0,
        city: c.city || "",
        imageUrl: c.imageUrl || "",
      });
    }
    yearMap.set(c.year, existing);
  }

  const yearlyData = Array.from(yearMap.entries())
    .map(([year, d]) => ({
      year,
      count: d.count,
      avgPrice: Math.round(d.sumPrice / d.count),
      minPrice: Math.min(...d.prices),
      maxPrice: Math.max(...d.prices),
      avgMileage: Math.round(d.sumMileage / d.count),
      cars: d.sampleCars,
    }))
    .sort((a, b) => a.year - b.year);

  // 2. Kilometre vs Fiyat Dağılımı
  const mileageBuckets = [
    { label: "0 - 50 bin km", min: 0, max: 50000, count: 0, sumPrice: 0, prices: [] as number[] },
    { label: "50 - 100 bin km", min: 50000, max: 100000, count: 0, sumPrice: 0, prices: [] as number[] },
    { label: "100 - 150 bin km", min: 100000, max: 150000, count: 0, sumPrice: 0, prices: [] as number[] },
    { label: "150 - 200 bin km", min: 150000, max: 200000, count: 0, sumPrice: 0, prices: [] as number[] },
    { label: "200 bin+ km", min: 200000, max: Infinity, count: 0, sumPrice: 0, prices: [] as number[] },
  ];

  for (const c of cars) {
    const km = typeof c.mileage === "number" ? c.mileage : 0;
    const bucket = mileageBuckets.find((b) => km >= b.min && km < b.max);
    if (bucket && c.price) {
      bucket.count += 1;
      bucket.sumPrice += c.price;
      bucket.prices.push(c.price);
    }
  }

  const mileageData = mileageBuckets.map((b) => ({
    range: b.label,
    count: b.count,
    avgPrice: b.count > 0 ? Math.round(b.sumPrice / b.count) : 0,
    minPrice: b.prices.length > 0 ? Math.min(...b.prices) : 0,
    maxPrice: b.prices.length > 0 ? Math.max(...b.prices) : 0,
  }));

  const effects = modelEffects(rowsInRange);

  const overallAvgPrice = Math.round(
    cars.reduce((sum, c) => sum + c.price, 0) / cars.length
  );

  return {
    brand,
    model,
    count: cars.length,
    filters,
    conditionCounts,
    conditionCurves: conditionCurves(rowsInRange),
    effects,
    maxKm,
    totalBeforeFilters: allCars.length,
    yearlyData,
    mileageData,
    stats: {
      overallAvgPrice,
      // Yaş, km ve hasar birlikte ayrıştırılmış regresyonun yaş etkisi; örnek yetersizse null (arayüz "—" gösterir). Eskiden
      // ardışık yıl ortalamalarının farkına düşülüyordu: yalnızca yeni yılın pahalı olduğu adımları sayıp oranı şişiriyor, hiç
      // adım yoksa 0 yazıyordu. Güncel arayüzler bu alanı kullanmıyor; eski mobil sürümler null'ı 0 gösterir (önceki davranış).
      annualDepreciationRate: effects.annualLossPct,
      minYear: yearlyData[0]?.year || null,
      maxYear: yearlyData[yearlyData.length - 1]?.year || null,
    },
  };
}
