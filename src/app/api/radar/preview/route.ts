import { NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { Car } from "@/models/Car";
import { buildCarQuery } from "@/lib/car-query";
import { cached, CACHE_TTL } from "@/lib/cache";
import { checkSharedRateLimit } from "@/lib/api-rate-limit";
import { MIN_MARKET_COMPARABLES } from "@/lib/market-thresholds";
import { BELOW_MARKET_MIN_DISC, sanitizeRadarFilters, toCarFilters } from "@/lib/radar-filters";

export const dynamic = "force-dynamic";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Radar formunun canlı önizlemesi: şu an bu ölçüte uyan ilan sayısı ve son 7 günde düşen ilan sayısı ("haftada kaç
 * bildirim alırım" sorusunun yanıtı). Sayımlar kısa süre önbellekte; uzun süren sayım boş döner, formu bekletmez.
 */
export async function GET(request: Request) {
  const limited = await checkSharedRateLimit(request, "radar-preview", { limit: 120, windowMs: 10 * 60 * 1000 });
  if (limited) return limited;

  const params = Object.fromEntries(new URL(request.url).searchParams.entries());
  const res = sanitizeRadarFilters(params);
  if (!res.ok) return NextResponse.json({ ok: false, error: res.error, active: null, lastWeek: null });

  try {
    await connectDB();
    const base: Record<string, unknown> = buildCarQuery(toCarFilters({ ...res.filters, market: undefined })) as Record<string, unknown>;
    const parts: Record<string, unknown>[] = [base];
    if (res.filters.market === "deal") parts.push({ "market.deal": true });
    if (res.filters.market === "below") {
      parts.push({ "market.disc": { $gte: BELOW_MARKET_MIN_DISC }, "market.fairN": { $gte: MIN_MARKET_COMPARABLES } });
    }
    const query = parts.length === 1 ? base : { $and: parts };
    const weekAgo = new Date(Math.floor((Date.now() - WEEK_MS) / 3_600_000) * 3_600_000); // saat başına yuvarla: önbellek anahtarı sabit kalsın
    const count = (q: Record<string, unknown>) =>
      cached(`radar-preview:${JSON.stringify(q)}`, CACHE_TTL.short, () => Car.countDocuments(q).maxTimeMS(5000)).catch(() => null);
    const [active, lastWeek] = await Promise.all([count(query), count({ $and: [query, { createdAt: { $gte: weekAgo } }] })]);
    return NextResponse.json({ ok: true, active, lastWeek });
  } catch (error) {
    console.error("GET /api/radar/preview:", error);
    return NextResponse.json({ ok: true, active: null, lastWeek: null });
  }
}
