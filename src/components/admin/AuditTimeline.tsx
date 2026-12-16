import Link from "next/link";
import { Empty, Panel, trDateTime, type Tone } from "@/components/admin/ui";
import { formatRelativeTr } from "@/lib/utils";

export interface AuditRow {
  id: string;
  action: string;
  targetLabel: string;
  targetId: string | null;
  reason: string;
  actor: string;
  createdAt: string;
}

const ACTIONS: Record<string, { label: string; tone: Tone }> = {
  listing_approved: { label: "İlan onaylandı", tone: "ok" },
  listing_restored: { label: "İlan arşivden geri alındı", tone: "ok" },
  listing_rejected: { label: "İlan reddedildi", tone: "bad" },
  listing_archived: { label: "İlan arşive alındı", tone: "bad" },
  business_approved: { label: "İşletme onaylandı", tone: "ok" },
  business_rejected: { label: "İşletme reddedildi", tone: "bad" },
  report_reviewed: { label: "Şikayet incelendi", tone: "ok" },
  report_dismissed: { label: "Şikayet reddedildi", tone: "mute" },
  car_deleted: { label: "İlan silindi", tone: "bad" },
  comment_deleted: { label: "Yorum silindi", tone: "bad" },
  user_warned: { label: "Kullanıcı uyarıldı", tone: "warn" },
  user_muted: { label: "Kullanıcı susturuldu", tone: "bad" },
  request_updated: { label: "Talep güncellendi", tone: "warn" },
};

/** Yönetici işlemlerinin zaman çizgisi (son 30 kayıt). */
export function AuditTimeline({ rows }: { rows: AuditRow[] }) {
  return (
    <Panel icon="list" title="Son işlemler" note="Yöneticilerin yaptığı son 30 değişiklik.">
      {rows.length === 0 ? (
        <Empty icon="list" title="Henüz kayıt yok" />
      ) : (
        <ol className="relative max-h-[420px] space-y-4 overflow-y-auto pr-1 before:absolute before:bottom-2 before:left-[5px] before:top-2 before:w-px before:bg-[var(--border)]">
          {rows.map((row) => {
            const meta = ACTIONS[row.action] ?? { label: row.action, tone: "mute" as const };
            return (
              <li key={row.id} data-tone={meta.tone} className="relative pl-7">
                <span aria-hidden className="absolute left-0 top-[5px] h-[11px] w-[11px] rounded-full border-2 border-[var(--card)] bg-[var(--tone)]" />
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <p className="text-sm text-[var(--text)]">
                    <b className="font-semibold">{meta.label}</b>{" "}
                    {row.targetId && row.action.startsWith("listing_") ? (
                      <Link href={`/cars/${row.targetId}`} target="_blank" className="text-[var(--muted)] underline decoration-[var(--border-strong)] underline-offset-2 hover:text-[var(--accent)]">
                        {row.targetLabel}
                      </Link>
                    ) : (
                      <span className="text-[var(--muted)]">{row.targetLabel}</span>
                    )}
                  </p>
                  <time dateTime={row.createdAt} title={trDateTime(row.createdAt)} className="text-xs text-[var(--faint)]">
                    {formatRelativeTr(row.createdAt) || "az önce"}
                  </time>
                </div>
                <p className="mt-0.5 text-xs text-[var(--muted)]">
                  {row.actor}
                  {row.reason && `: ${row.reason}`}
                </p>
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}
