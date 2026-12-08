import { NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { runHealthCheck } from "@/lib/health-check";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Günlük sağlık denetimi (GitHub Actions, .github/workflows/health.yml; eskiden Vercel zamanlayıcısıydı). Sunucu motoru
 * saatte bir aynı denetimi kendisi yapar; bu uç motor çökmüşse de çalışsın diye dışarıdan tetiklenir (bkz. lib/health-check.ts).
 *
 * Yetki (fail-closed): CRON_SECRET tanımlıysa Vercel bu başlığı "Authorization: Bearer" olarak kendisi gönderir ve
 * zorunludur. Motor da x-scrape-secret ile çağırabilir. Hiçbiri tanımlı değilse uç tamamen kapalıdır.
 *
 * Eskiden CRON_SECRET yokken isteğin User-Agent başlığının "vercel-cron" ile başlaması yeterli sayılıyordu; bu
 * başlık istemci tarafından serbestçe yazılabildiği için herkes denetimi tetikleyip yöneticilere
 * bildirim/push/e-posta gönderebiliyordu. subscriptions/check ucuyla aynı desene geçildi.
 */
export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  const scrapeSecret = process.env.SCRAPE_RUN_SECRET;
  const auth = request.headers.get("authorization") || "";
  const viaSecret = Boolean(scrapeSecret) && request.headers.get("x-scrape-secret") === scrapeSecret;
  const viaCron = Boolean(cronSecret) && auth === `Bearer ${cronSecret}`;
  if (!viaSecret && !viaCron) {
    return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  }

  try {
    await connectDB();
    const result = await runHealthCheck({ notify: true });
    return NextResponse.json(
      { ok: true, issues: result.issues.map((i) => i.key), notified: result.notified, resolved: result.resolved },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("GET /api/cron/health error:", error);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
