import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { Car } from "@/models/Car";
import { cached, CACHE_TTL } from "@/lib/cache";
import { getBrandModelOptions } from "@/lib/brand-models";
import { PUBLIC_LISTING_FILTER } from "@/lib/listing-visibility";
import { normalizeCity } from "@/lib/normalize-city";
import { listRadars } from "@/lib/radar-store";
import { radarFiltersFromSearchParams } from "@/lib/radar-filters";
import type { RadarDTO } from "@/lib/radar";
import { RadarManager } from "./RadarManager";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Radar | OtoPiyasa",
  description: "Kriterine uyan araç ilana düşer düşmez web ve mobilde bildirim al.",
  robots: { index: false },
};

export default async function RadarPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(sp)) {
    if (typeof value === "string") params.set(key, value);
  }
  const viewer = await getCurrentUser();
  if (!viewer) {
    const next = params.toString() ? `/radar?${params.toString()}` : "/radar";
    redirect(`/login?next=${encodeURIComponent(next)}`);
  }

  let radars: RadarDTO[] = [];
  let brands: string[] = [];
  let brandModels: Record<string, string[]> = {};
  let cities: string[] = [];
  try {
    await connectDB();
    const [list, brandData, cityList] = await Promise.all([
      listRadars(viewer.userId),
      getBrandModelOptions(),
      // Ana sayfa filtresiyle aynı önbellek anahtarı: aynı şehir listesi.
      cached("home:cities:v2", CACHE_TTL.long, async () =>
        [...new Set(((await Car.distinct("city", PUBLIC_LISTING_FILTER)) as string[])
          .filter((c) => c && c !== "Turkiye")
          .map(normalizeCity))]
          .sort((a, b) => a.localeCompare(b, "tr"))
      ),
    ]);
    radars = list;
    brands = brandData.brands;
    brandModels = brandData.brandFamilies;
    cities = cityList;
  } catch (error) {
    console.error("/radar yüklenemedi:", error);
  }

  return (
    <RadarManager
      initialRadars={radars}
      brands={brands}
      brandModels={brandModels}
      cities={cities}
      prefill={radarFiltersFromSearchParams(params)}
      focusId={typeof sp.r === "string" ? sp.r : ""}
    />
  );
}
