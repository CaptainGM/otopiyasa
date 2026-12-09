import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { cacheStats } from "@/lib/cache";
import { runtimeStats } from "@/lib/runtime-stats";

export const dynamic = "force-dynamic";

/**
 * Sunucu içi önbelleğin durumu, süreç belleği, olay döngüsü gecikmesi ve çöp toplama duraklamaları (yalnız yönetici): hangi
 * kayıtların yer tuttuğu, neyin neden atıldığı, beklemelerin kaynağı.
 */
export async function GET(request: Request) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "Yetkisiz erişim." }, { status: 403 });
  const mem = process.memoryUsage();
  const mb = (n: number) => Math.round((n / 1048576) * 10) / 10;
  return NextResponse.json(
    {
      uptimeSec: Math.round(process.uptime()),
      memoryMb: { rss: mb(mem.rss), heapUsed: mb(mem.heapUsed), heapTotal: mb(mem.heapTotal), external: mb(mem.external) },
      cache: cacheStats(new URL(request.url).searchParams.get("prefix") || undefined),
      runtime: runtimeStats(),
    },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}
