import { NextResponse } from "next/server";
import { readiness } from "@/lib/readiness";

export const dynamic = "force-dynamic";

/**
 * Render sağlık denetimi (Settings → Health Checks → `/api/ready`): ısıtma bitene kadar 503, sonra hep 200 (bkz. lib/readiness.ts).
 * Veritabanına dokunmaz. Uyanık tutma istekleri /api/ping'e gider; bu uç onların yerine geçmez.
 */
export function GET() {
  const state = readiness();
  return NextResponse.json(
    { ok: state.ready, ...state },
    { status: state.ready ? 200 : 503, headers: { "Cache-Control": "no-store" } }
  );
}
