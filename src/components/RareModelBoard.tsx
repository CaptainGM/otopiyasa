"use client";

import { useEffect, useState } from "react";
import { Empty, fmt, Notice, Pager, Panel, Seg, Skeleton } from "@/components/admin/ui";
import { formatRelativeTr } from "@/lib/utils";

interface Row {
  brand: string;
  model: string;
  count: number;
  sourceCount: number | null;
  note: string;
}

type Scope = "missing" | "all";

interface PageData {
  page: number;
  pages: number;
  pageSize: number;
  total: number;
  rows: Row[];
  scope: Scope;
  counts: { missing: number; all: number };
  updatedAt: string;
  catalogAt: string | null;
}

/** Sitede en az ilanı olan marka ve modeller; kaynaktaki sayıyla yan yana. Web'e özel. */
export function RareModelBoard() {
  const [page, setPage] = useState(1);
  const [scope, setScope] = useState<Scope>("missing");
  const [data, setData] = useState<PageData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetch(`/api/admin/rare-models?page=${page}&scope=${scope}`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as PageData;
      })
      .then((json) => {
        if (!active) return;
        setData(json);
        setError(null);
        // Sunucu sayfa numarasını sınırlamış olabilir (liste kısaldıysa).
        if (json.page !== page) setPage(json.page);
      })
      .catch((err) => active && setError(err instanceof Error ? err.message : "Liste alınamadı"))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [page, scope]);

  const catalogAge = data?.catalogAt ? Math.max(0, Math.floor((Date.now() - new Date(data.catalogAt).getTime()) / 86_400_000)) : null;

  return (
    <Panel
      icon="layers"
      title="En az ilanlı modeller"
      note={
        data && (
          <>
            Liste 5 dakikada bir yenilenir ({formatRelativeTr(data.updatedAt) || "az önce"}).
            {catalogAge !== null && ` Kaynaktaki sayılar ${catalogAge === 0 ? "bugün" : `${catalogAge} gün önce`} okundu; scrape.bat 22 ile yenilenir.`}
          </>
        )
      }
      actions={
        <Seg
          label="Liste kapsamı"
          value={scope}
          onChange={(next) => {
            setScope(next);
            setPage(1);
          }}
          options={[
            { value: "missing", label: "Eksik olanlar", count: data?.counts.missing },
            { value: "all", label: "Bütün modeller", count: data?.counts.all },
          ]}
        />
      }
      flush
    >
      {error && !data && (
        <div className="px-4 pb-5 sm:px-5">
          <Notice tone="bad">Liste alınamadı: {error}</Notice>
        </div>
      )}
      {!data && !error && (
        <div className="px-4 pb-5 sm:px-5">
          <Skeleton rows={8} />
        </div>
      )}
      {data && data.rows.length === 0 && (
        <div className="px-4 pb-5 sm:px-5">
          <Empty icon="check" title={scope === "missing" ? "Kaynakta olup sitede eksik model kalmadı" : "Liste boş"} />
        </div>
      )}
      {data && data.rows.length > 0 && (
        <div className={`overflow-x-auto border-t border-[var(--border)] transition ${loading ? "opacity-50" : ""}`}>
          <table className="admin-table stack">
            <thead>
              <tr>
                <th>Model</th>
                <th>Durum</th>
                <th className="n">Sitede</th>
                <th className="n">Kaynakta</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={`${row.brand}-${row.model}`}>
                  <td>
                    <span className="text-[var(--muted)]">{row.brand}</span> <b className="font-semibold">{row.model}</b>
                  </td>
                  <td data-label="Durum" className="text-[var(--muted)]">
                    {row.note || "—"}
                  </td>
                  <td className={`n font-semibold ${row.count === 0 ? "text-[var(--pricey)]" : row.count < 5 ? "text-[var(--warn)]" : ""}`} data-label="Sitede">
                    {fmt(row.count)}
                  </td>
                  <td className="n text-[var(--muted)]" data-label="Kaynakta">
                    {row.sourceCount === null ? "—" : `~${fmt(row.sourceCount)}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.pages > 1 && <Pager page={data.page} pages={data.pages} busy={loading} onGo={setPage} summary={`${fmt(data.total)} model`} />}
    </Panel>
  );
}
