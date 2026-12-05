import { NextResponse } from "next/server";
import { readJson } from "@/lib/http";
import { getCurrentUser } from "@/lib/auth";
import { checkSharedRateLimit } from "@/lib/api-rate-limit";
import { createRadar, listRadars } from "@/lib/radar-store";

export const dynamic = "force-dynamic";

/** Kullanıcının radarları ve ortalama fiyat alarmları. */
export async function GET() {
  try {
    const auth = await getCurrentUser();
    if (!auth) return NextResponse.json({ error: "Giriş yapmalısınız.", radars: [] }, { status: 401 });
    return NextResponse.json({ radars: await listRadars(auth.userId) });
  } catch (error) {
    console.error("GET /api/radar:", error);
    return NextResponse.json({ error: "Radarlar yüklenemedi." }, { status: 500 });
  }
}

/** Yeni radar: { filters, name?, notifyPush?, notifyEmail?, includePriceDrops? } ya da { kind: "avg", filters:{brand,model}, targetAvgPrice }. */
export async function POST(request: Request) {
  try {
    const auth = await getCurrentUser();
    if (!auth) return NextResponse.json({ error: "Giriş yapmalısınız." }, { status: 401 });
    const limited = await checkSharedRateLimit(request, "subscription-create", { limit: 20, windowMs: 60 * 60 * 1000 });
    if (limited) return limited;

    const body = await readJson(request);
    const res = await createRadar(auth.userId, body);
    if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
    return NextResponse.json({ radar: res.radar });
  } catch (error) {
    console.error("POST /api/radar:", error);
    return NextResponse.json({ error: "Radar kurulamadı." }, { status: 500 });
  }
}
