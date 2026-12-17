import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { loadAdminOverview } from "@/lib/admin-overview";

export const dynamic = "force-dynamic";

/** Mobil yönetim panelinin giriş ekranı: sayaçlar, bekleyen işler ve son yönetici işlemleri tek istekte. */
export async function GET() {
  try {
    const admin = await requireAdmin();
    if (!admin) return NextResponse.json({ error: "Yetkisiz erişim" }, { status: 401 });
    return NextResponse.json(await loadAdminOverview(), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("GET /api/admin/overview error:", error);
    return NextResponse.json({ error: "Özet alınamadı" }, { status: 500 });
  }
}
