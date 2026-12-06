import { NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { cached, CACHE_TTL } from "@/lib/cache";
import { checkSharedRateLimit } from "@/lib/api-rate-limit";
import { listModelVariants } from "@/lib/model-variants";

/**
 * Tahmin formundaki "Paket" listesi: model ailesinin yayındaki ilanlarında görülen paketler (bkz. model-variants.ts).
 * GET /api/variants?brand=Fiat&model=Egea&year=2021 → { variants: [{ key, label, count }] }
 */
export async function GET(request: Request) {
  const limited = await checkSharedRateLimit(request, "variants", { limit: 120, windowMs: 10 * 60 * 1000 });
  if (limited) return limited;

  const { searchParams } = new URL(request.url);
  const brand = (searchParams.get("brand") || "").trim().slice(0, 40);
  const model = (searchParams.get("model") || "").trim().slice(0, 60);
  const yearRaw = Number(searchParams.get("year"));
  const year = Number.isInteger(yearRaw) && yearRaw >= 1950 && yearRaw <= 2100 ? yearRaw : null;
  if (!brand || !model) {
    return NextResponse.json({ error: "brand ve model parametreleri zorunludur." }, { status: 400 });
  }

  try {
    const key = `variants:${brand.toLocaleLowerCase("tr-TR")}:${model.toLocaleLowerCase("tr-TR")}:${year ?? ""}`;
    const variants = await cached(key, CACHE_TTL.long, async () => {
      await connectDB();
      return listModelVariants(brand, model, year);
    });
    return NextResponse.json(
      { variants },
      { headers: { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" } }
    );
  } catch (error) {
    console.error("GET /api/variants error:", error);
    return NextResponse.json({ variants: [] }, { status: 200 });
  }
}
