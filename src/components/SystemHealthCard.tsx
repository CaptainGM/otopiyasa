import { Panel, Pill, trTime } from "@/components/admin/ui";
import type { HealthIssue } from "@/lib/health-check";

/**
 * Yönetim paneli: sistemin anlık sağlığı (bkz. lib/health-check.ts). Sorun yoksa kısa özet; varsa ne olduğu.
 * Aynı denetim saatte bir sunucu motorunda ve günde bir GitHub Actions'ta çalışıp yöneticiye bildirim gönderir.
 */
export function SystemHealthCard({ issues, checkedAt }: { issues: HealthIssue[]; checkedAt: Date }) {
  const ok = issues.length === 0;
  return (
    <Panel
      icon="shield"
      title="Sistem sağlığı"
      note={`${trTime(checkedAt).slice(0, 5)} denetimi`}
      actions={
        <Pill tone={ok ? "ok" : "bad"} dot>
          {ok ? "Sağlıklı" : `${issues.length} sorun`}
        </Pill>
      }
    >
      {ok ? (
        <p className="text-[13px] leading-relaxed text-[var(--muted)]">
          Sunucu motoru, bekçi, kaynaklar ve ilan akışı normal. Bir şey bozulursa e-posta ve bildirim gelir.
        </p>
      ) : (
        <ul className="space-y-3">
          {issues.map((issue) => (
            <li key={issue.key} data-tone={issue.severity === "critical" ? "bad" : "warn"} className="border-l-2 border-[var(--tone)] pl-3">
              <p className="text-sm font-semibold text-[var(--text)]">{issue.title}</p>
              <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--muted)]">{issue.detail}</p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
