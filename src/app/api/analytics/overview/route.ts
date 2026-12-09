import { NextResponse } from "next/server";
import { getAnalyticsSnapshot } from "@/lib/analytics-data";

/**
 * Analiz sayfasının verisi JSON olarak (mobil uygulamanın Analiz sekmesi). Web'deki /analytics ile aynı hesap.
 * Hesap 2-5 sn sürüyor ve Render önündeki Cloudflare JSON yanıtlarını önbelleğe almıyor (cf-cache-status: DYNAMIC;
 * s-maxage yalnız Vercel'de işe yarıyordu): sonuç sunucu belleğinde tutulur. Bir saat sonra bayat sayılır ama 24 saat
 * boyunca anında dönülür. Hesabı VM motoru yapar, site kaydı okur (bkz. getAnalyticsSnapshot).
 */
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const data = await getAnalyticsSnapshot();
    return NextResponse.json(data, {
      headers: { "Cache-Control": "public, s-maxage=21600, stale-while-revalidate=43200" },
    });
  } catch (error) {
    console.error("GET /api/analytics/overview error:", error);
    return NextResponse.json({ error: "Analiz verileri yüklenemedi." }, { status: 500 });
  }
}
