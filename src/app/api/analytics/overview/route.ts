import { NextResponse } from "next/server";
import { getAnalyticsData } from "@/lib/analytics-data";
import { cached } from "@/lib/cache";

/**
 * Analiz sayfasının verisi JSON olarak (mobil uygulamanın Analiz sekmesi). Web'deki /analytics ile aynı hesap.
 * Hesap 2-5 sn sürüyor ve Render önündeki Cloudflare JSON yanıtlarını önbelleğe almıyor (cf-cache-status: DYNAMIC;
 * s-maxage yalnız Vercel'de işe yarıyordu): sonuç sunucu belleğinde tutulur. Bir saat sonra bayat sayılır ama 24 saat
 * boyunca anında dönülür, yenisi arka planda hesaplanır; yalnız sunucu yeniden başladıktan sonraki ilk istek bekler.
 */
const TTL_MS = 60 * 60 * 1000;
const STALE_MS = 24 * 60 * 60 * 1000;
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const data = await cached("api:analytics-overview:v1", TTL_MS, getAnalyticsData, STALE_MS);
    return NextResponse.json(data, {
      headers: { "Cache-Control": "public, s-maxage=21600, stale-while-revalidate=43200" },
    });
  } catch (error) {
    console.error("GET /api/analytics/overview error:", error);
    return NextResponse.json({ error: "Analiz verileri yüklenemedi." }, { status: 500 });
  }
}
