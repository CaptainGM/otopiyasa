"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Empty, Notice, Panel, Pill, Skeleton, trDateTime } from "@/components/admin/ui";

const REASON_LABELS: Record<string, string> = {
  satildi: "İlan satılmış",
  "yanlis-bilgi": "Yanlış/yanıltıcı bilgi",
  dolandiricilik: "Dolandırıcılık şüphesi",
  "kufur-hakaret": "Küfür / hakaret",
  uygunsuz: "Uygunsuz içerik",
  diger: "Diğer",
};

interface PendingReport {
  _id: string;
  carId: string;
  carTitle: string;
  reason: string;
  note: string;
  reporterName: string;
  createdAt: string;
  /** Yalnızca sohbet şikayetlerinde dolu. */
  chatSnapshot: string | null;
  reportedUserId: string | null;
  reportedUserName: string | null;
  reportedUserMuteCount: number;
}

/** İlan ve sohbet şikayetleri: karar ver, gerekirse bildirilen üyeyi uyar ya da sustur. */
export function ReportQueue() {
  const [items, setItems] = useState<PendingReport[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [openSnapshot, setOpenSnapshot] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    fetch("/api/admin/reports")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data?.items) return;
        setItems(
          data.items.map((r: any): PendingReport => ({
            _id: String(r._id),
            carId: r.car?._id ? String(r.car._id) : "",
            carTitle: r.car?.title || "(silinmiş ilan)",
            reason: r.reason || "diger",
            note: r.note || "",
            reporterName: r.reporter?.name || "Bilinmiyor",
            createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : "",
            chatSnapshot: r.chatSnapshot || null,
            reportedUserId: r.reportedUser?._id ? String(r.reportedUser._id) : null,
            reportedUserName: r.reportedUser?.name || null,
            reportedUserMuteCount: Number(r.reportedUser?.muteCount || 0),
          }))
        );
      })
      .finally(() => setLoading(false));
  }, []);

  async function decide(id: string, status: "reviewed" | "dismissed") {
    setBusy(id);
    try {
      const res = await fetch(`/api/admin/reports/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (res.ok) setItems((prev) => prev.filter((r) => r._id !== id));
    } finally {
      setBusy(null);
    }
  }

  async function moderateUser(report: PendingReport, action: "warn" | "mute", days?: number) {
    setBusy(report._id);
    try {
      const res = await fetch(`/api/admin/users/${report.reportedUserId}/moderate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, days }),
      });
      const data = await res.json().catch(() => ({}));
      const name = report.reportedUserName || "Üye";
      setResult(res.ok ? { ok: true, text: action === "warn" ? `${name} uyarıldı.` : `${name} ${days} gün susturuldu.` } : { ok: false, text: data.error || "İşlem yapılamadı." });
    } catch {
      setResult({ ok: false, text: "Sunucuya ulaşılamadı." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Panel icon="flag" title="İlan ve sohbet şikayetleri" note="Karar verilen şikayet listeden düşer." actions={items.length > 0 && <Pill tone="bad">{items.length} açık</Pill>}>
      {result && (
        <div className="mb-4">
          <Notice tone={result.ok ? "ok" : "bad"} onClose={() => setResult(null)}>
            {result.text}
          </Notice>
        </div>
      )}
      {loading ? (
        <Skeleton rows={2} height={96} />
      ) : items.length === 0 ? (
        <Empty icon="check" title="Açık şikayet yok" />
      ) : (
        <ul className="divide-y divide-[var(--border)]">
          {items.map((r) => (
            <li key={r._id} className="py-5 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-3">
                <div className="min-w-0 flex-1 basis-64 [overflow-wrap:anywhere]">
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill tone="bad">{REASON_LABELS[r.reason] || r.reason}</Pill>
                    <span className="text-[13px] text-[var(--muted)]">
                      {r.chatSnapshot ? "Sohbet, " : ""}
                      {trDateTime(r.createdAt)}
                    </span>
                  </div>
                  <p className="mt-2 text-base font-semibold leading-snug">
                    {r.carId ? (
                      <Link href={`/cars/${r.carId}`} className="text-[var(--text)] hover:text-[var(--accent)]">
                        {r.carTitle}
                      </Link>
                    ) : (
                      <span className="text-[var(--muted)]">{r.carTitle}</span>
                    )}
                  </p>
                  <p className="mt-0.5 text-[13px] text-[var(--muted)]">
                    Bildiren: {r.reporterName}
                    {r.reportedUserName && `, bildirilen: ${r.reportedUserName}`}
                  </p>
                  {r.note && <p className="mt-2 max-w-[75ch] text-[15px] leading-relaxed text-[var(--text)]">{r.note}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {r.chatSnapshot && (
                    <button type="button" aria-expanded={openSnapshot === r._id} onClick={() => setOpenSnapshot(openSnapshot === r._id ? null : r._id)} className="btn btn-secondary btn-sm">
                      {openSnapshot === r._id ? "Sohbeti gizle" : "Sohbeti oku"}
                    </button>
                  )}
                  <button type="button" onClick={() => decide(r._id, "reviewed")} disabled={busy === r._id} data-tone="ok" className="btn btn-tone btn-sm">
                    İşlem yapıldı
                  </button>
                  <button type="button" onClick={() => decide(r._id, "dismissed")} disabled={busy === r._id} className="btn btn-secondary btn-sm">
                    Şikayeti reddet
                  </button>
                </div>
              </div>

              {openSnapshot === r._id && r.chatSnapshot && (
                <pre className="mt-4 max-h-64 overflow-y-auto whitespace-pre-wrap rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3.5 font-sans text-[13px] leading-relaxed text-[var(--text)]">
                  {r.chatSnapshot}
                </pre>
              )}

              {r.reportedUserId && (
                <div className="mt-4 rounded-xl bg-[var(--surface-2)] p-3.5">
                  <p className="text-[13px] text-[var(--muted)]">
                    Bildirilen üye için
                    {r.reportedUserMuteCount > 0 && (
                      <span className="text-[var(--pricey)]">
                        : daha önce {r.reportedUserMuteCount} kez susturuldu{r.reportedUserMuteCount >= 2 ? ", 30 gün düşünebilirsin" : ""}
                      </span>
                    )}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" onClick={() => moderateUser(r, "warn")} disabled={busy === r._id} data-tone="warn" className="btn btn-tone btn-sm">
                      Uyar
                    </button>
                    {[1, 3, 7, 30].map((days) => (
                      <button key={days} type="button" onClick={() => moderateUser(r, "mute", days)} disabled={busy === r._id} data-tone="bad" className="btn btn-tone btn-sm">
                        {days} gün sustur
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
