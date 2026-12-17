import type { Tone } from "@/components/admin/ui";

/** "Kaynağında dene" cevabı: sunucu hemen sonuç verebilir ya da isteği evdeki bekçinin kuyruğuna bırakabilir. */
export interface VerifyReply {
  status?: string;
  reason?: string;
  message?: string;
  archived?: boolean;
  updated?: boolean;
  held?: boolean;
  queued?: boolean;
  requestId?: string;
  waitMs?: number;
}

const LABELS: Record<string, { label: string; tone: Tone; settled?: boolean }> = {
  active: { label: "Yayında", tone: "ok", settled: true },
  gone: { label: "Yayından kalkmış", tone: "bad", settled: true },
  redirected: { label: "Başka sayfaya yönleniyor", tone: "warn", settled: true },
  inventory: { label: "Envanterle kontrol ediliyor", tone: "info", settled: true },
  blocked: { label: "Kaynak engelledi", tone: "warn" },
  unavailable: { label: "Bekçi kapalı", tone: "warn" },
  queued: { label: "Sırada bekliyor", tone: "info" },
  timeout: { label: "Sırada bekliyor", tone: "info" },
  error: { label: "Denenemedi", tone: "mute" },
};

/**
 * Listede gösterilecek sonuç. Sunucuya yeni bir durum eklenirse arayüz çökmesin diye bilinmeyen kod "Sonuç belirsiz" olur.
 * `retry`: ilan hakkında bir şey öğrenilemedi (engel, kapalı bekçi, hata), yeniden denenebilir.
 */
export function verifyOutcome(reply: VerifyReply): { label: string; tone: Tone; reason: string; archived: boolean; retry: boolean } {
  const known = Object.hasOwn(LABELS, reply.status ?? "") ? LABELS[reply.status as string] : undefined;
  const archived = Boolean(reply.archived);
  return {
    label: `${known?.label ?? "Sonuç belirsiz"}${archived ? ", arşivde" : ""}`,
    tone: known?.tone ?? "mute",
    reason: reply.reason || reply.message || "",
    archived,
    retry: !archived && !known?.settled,
  };
}

/** Kuyruğa bırakılan isteğin sonucunu bekler: 1,5 saniyede bir sorar, `waitMs` dolunca isteğin kuyrukta kaldığını söyler. */
export async function waitForWatcher(requestId: string, waitMs: number, onWait?: (seconds: number) => void): Promise<VerifyReply> {
  const started = Date.now();
  while (Date.now() - started < waitMs) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    onWait?.(Math.round((Date.now() - started) / 1000));
    const res = await fetch(`/api/admin/listings/verify?requestId=${encodeURIComponent(requestId)}`, { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Kontrol durumu okunamadı.");
    if (data.done) return data;
  }
  return {
    status: "timeout",
    reason: "Evdeki doğrulayıcı 90 sn içinde cevap vermedi (meşgul ya da kapanıyor olabilir). İstek kuyrukta kaldı; sonuç gelince ilana işlenir.",
  };
}
