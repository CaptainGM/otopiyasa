"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { Notice, Panel, Pill, Skeleton } from "@/components/admin/ui";
import { useVisibleInterval } from "@/components/useVisibleInterval";
import { formatRelativeTr } from "@/lib/utils";

interface Probe {
  key: string;
  label: string;
  group: string;
  ok: boolean;
  detail: string;
  ms: number;
  checkedAt: string;
  lastOkAt: string | null;
  informational: boolean;
  ai: boolean;
}

interface StatusData {
  results: Probe[];
  summary: { total: number; failing: number; allOk: boolean };
  checkedAt: string;
}

const GROUP_ORDER = ["Veri toplama", "Bildirimler", "Site özellikleri", "Hesap", "Denetim"];

/** Yönetim paneli: site özelliklerinin canlı durumu. Sorunlu olanlar en üstte açık durur, çalışanlar gruplar hâlinde altta. */
export function FeatureStatusPanel() {
  const [data, setData] = useState<StatusData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function load(force = false) {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/feature-status${force ? "?force=1" : ""}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData(await res.json());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Durum alınamadı");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);
  // Her yenileme birkaç sorgu çalıştırır; Vercel işlemci kotası için sekme görünürken ve seyrek yenilenir.
  useVisibleInterval(() => load(), 120_000);

  const failing = data?.results.filter((r) => !r.ok) ?? [];

  return (
    <Panel
      icon="pulse"
      title="Site özellikleri"
      note={data ? `Son kontrol ${formatRelativeTr(data.checkedAt) || "az önce"}` : "Kontrol ediliyor…"}
      actions={
        <button type="button" onClick={() => load(true)} disabled={loading} className="btn btn-secondary btn-sm">
          <Icon name="refresh" size={15} className={loading ? "animate-spin" : ""} />
          {loading ? "Bakılıyor" : "Denetle"}
        </button>
      }
    >
      {error && !data && <Notice tone="bad">Durum alınamadı: {error}</Notice>}
      {!data && !error && <Skeleton rows={5} height={28} />}
      {data && (
        <div className="space-y-4">
          {failing.length === 0 ? (
            <Pill tone="ok" dot>
              {data.summary.total} özelliğin hepsi çalışıyor
            </Pill>
          ) : (
            <Notice tone="bad">
              <b className="font-semibold">{failing.length} özellikte sorun var.</b> {failing.map((r) => r.label).join(", ")}.
            </Notice>
          )}
          {GROUP_ORDER.map((group) => {
            const rows = data.results.filter((r) => r.group === group);
            if (rows.length === 0) return null;
            return (
              <div key={group}>
                <h3 className="mb-1.5 text-xs font-medium text-[var(--faint)]">{group}</h3>
                <ul className="space-y-2.5">
                  {rows.map((r) => {
                    const retrying = loading && !r.ok;
                    return (
                      <li key={r.key} data-tone={retrying ? "warn" : r.ok ? "ok" : "bad"} className="flex gap-2.5">
                        <span className="mt-0.5 text-[var(--tone)]">
                          <Icon name={r.ok ? "check" : retrying ? "refresh" : "close"} size={16} strokeWidth={2.2} title={r.ok ? "çalışıyor" : "çalışmıyor"} />
                        </span>
                        <div className="min-w-0">
                          <p className="text-[13px] font-semibold leading-snug text-[var(--text)]">{r.label}</p>
                          <p className={`text-xs leading-snug ${r.ok ? "text-[var(--muted)]" : "text-[var(--tone)]"}`}>
                            {retrying ? "Yeniden deneniyor…" : r.detail}
                            {r.ai && ` · yapay zekâ, ${formatRelativeTr(r.checkedAt) || "az önce"} denendi`}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}
