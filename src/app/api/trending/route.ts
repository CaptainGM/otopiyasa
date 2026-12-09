export const dynamic = "force-dynamic";
export const revalidate = 0;

import { NextResponse } from "next/server";
import { findTrending } from "@/lib/trending-server";

/** Mobil ana sayfadaki "En çok bakılanlar": web ana sayfa şeridiyle aynı liste (bkz. lib/trending-server.ts). */
export async function GET() {
  try {
    const items = await findTrending();
    return NextResponse.json(
      { items },
      {
        headers: {
          "Cache-Control": "public, s-maxage=900, stale-while-revalidate=3600",
        },
      }
    );
  } catch (error) {
    console.error("GET /api/trending error:", error);
    return NextResponse.json({ items: [] });
  }
}
