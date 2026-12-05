import { NextResponse } from "next/server";
import { readJson } from "@/lib/http";
import { getCurrentUser } from "@/lib/auth";
import { deleteRadar, updateRadar } from "@/lib/radar-store";

export const dynamic = "force-dynamic";

/** Aç/kapat, kanal (push/e-posta), fiyat düşüşü, ad ya da ölçüt değişikliği. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getCurrentUser();
    if (!auth) return NextResponse.json({ error: "Giriş yapmalısınız." }, { status: 401 });
    const { id } = await context.params;
    const res = await updateRadar(auth.userId, id, await readJson(request));
    if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
    return NextResponse.json({ radar: res.radar });
  } catch (error) {
    console.error("PATCH /api/radar/[id]:", error);
    return NextResponse.json({ error: "Radar güncellenemedi." }, { status: 500 });
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getCurrentUser();
    if (!auth) return NextResponse.json({ error: "Giriş yapmalısınız." }, { status: 401 });
    const { id } = await context.params;
    const ok = await deleteRadar(auth.userId, id);
    if (!ok) return NextResponse.json({ error: "Radar bulunamadı." }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("DELETE /api/radar/[id]:", error);
    return NextResponse.json({ error: "Radar silinemedi." }, { status: 500 });
  }
}
