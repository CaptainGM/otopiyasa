"use client";

import { useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { prettyDistrict, type MapCluster } from "@/lib/map-clusters";
import type { CityTotal } from "@/lib/map-view";
import { formatPrice } from "@/lib/utils";

const fmt = (n: number) => n.toLocaleString("tr-TR");
const fold = (text: string) => text.toLocaleLowerCase("tr-TR");
/** Telefonda liste haritanın altında durur; bütün illeri açmadan önce ilk bu kadarı görünür. */
const SHORT_LIST = 10;

/**
 * Haritanın yanındaki liste: önce iller, bir il seçilince onun ilçeleri. Haritada yapılan her şey buradan da (klavyeyle) yapılır;
 * adı haritaya sığmayan iller burada okunur.
 */
export function MapRegionList({
  clusters,
  totals,
  focusCity,
  selectedKey,
  onFocusCity,
  onOpenDistrict,
  onOpenCity,
}: {
  clusters: MapCluster[];
  totals: CityTotal[];
  focusCity: string | null;
  selectedKey: string | null;
  onFocusCity: (city: string | null) => void;
  onOpenDistrict: (cluster: MapCluster) => void;
  onOpenCity: (city: CityTotal) => void;
}) {
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const city = focusCity ? (totals.find((t) => t.city === focusCity) ?? { city: focusCity, count: 0, minPrice: 0 }) : null;

  const rows = useMemo(() => {
    if (focusCity)
      return clusters
        .filter((c) => c.city === focusCity)
        .sort((a, b) => b.count - a.count)
        .map((c) => ({
          key: c.key,
          name: c.district ? c.districtLabel || prettyDistrict(c.district) : "İlçesi belirtilmemiş",
          count: c.count,
          minPrice: c.minPrice,
          open: () => onOpenDistrict(c),
        }));
    return totals
      .filter((t) => !query || fold(t.city).includes(fold(query.trim())))
      .map((t) => ({ key: t.city, name: t.city, count: t.count, minPrice: t.minPrice, open: () => onFocusCity(t.city) }));
  }, [clusters, focusCity, onFocusCity, onOpenDistrict, query, totals]);

  const max = Math.max(1, ...rows.map((r) => r.count));

  return (
    <section aria-label={city ? `${city.city} ilçeleri` : "İller"} className="card flex min-h-0 flex-col overflow-hidden">
      <header className="space-y-3 border-b border-[var(--border)] p-4">
        {city ? (
          <>
            <button type="button" onClick={() => onFocusCity(null)} className="-ml-1 inline-flex items-center gap-1.5 rounded-lg px-1 text-[13px] text-[var(--muted)] transition hover:text-[var(--text)]">
              <Icon name="arrowLeft" size={14} />
              Bütün iller
            </button>
            <div>
              <h2 className="text-xl font-bold text-[var(--text)]">{city.city}</h2>
              <p className="mt-0.5 text-[13px] text-[var(--muted)]">
                <span className="num text-[var(--text)]">{fmt(city.count)}</span> ilan
                {city.minPrice > 0 && (
                  <>
                    , en düşük <span className="num text-[var(--text)]">{formatPrice(city.minPrice)}</span>
                  </>
                )}
              </p>
            </div>
            {city.count > 0 && (
              <button type="button" onClick={() => onOpenCity(city)} className="btn btn-primary w-full">
                İlanları listele
              </button>
            )}
          </>
        ) : (
          <>
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="font-semibold text-[var(--text)]">İllere göre</h2>
              <span className="text-[13px] text-[var(--muted)]">{totals.length} il</span>
            </div>
            <label className="relative block">
              <Icon name="search" size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="İl ara" aria-label="İl ara" className="input w-full !pl-9 text-sm" />
            </label>
          </>
        )}
      </header>

      {rows.length === 0 ? (
        <p className="p-4 text-[13px] text-[var(--muted)]">{query ? "Bu adla il yok." : "Seçtiğin süzgeçlere uyan ilan yok."}</p>
      ) : (
        <ol className="min-h-0 flex-1 overflow-y-auto p-2 max-lg:overflow-visible">
          {rows.map((row, index) => (
            <li key={row.key} className={!all && index >= SHORT_LIST ? "max-lg:hidden" : undefined}>
              <button
                type="button"
                onClick={row.open}
                aria-current={row.key === selectedKey || undefined}
                className="group relative grid w-full grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 rounded-lg px-2.5 py-2 text-left transition hover:bg-[var(--surface-2)] aria-[current]:bg-[var(--surface-2)]"
              >
                <span className="text-sm font-medium text-[var(--text)] [overflow-wrap:anywhere]">{row.name}</span>
                <span className="num text-[13px] text-[var(--text)]">{fmt(row.count)}</span>
                <span aria-hidden className="col-span-2 mt-1.5 h-1 overflow-hidden rounded-full bg-[var(--surface-2)] group-hover:bg-[var(--border)]">
                  <span className="block h-full rounded-full bg-[var(--accent)]" style={{ width: `${Math.max(1.5, (row.count / max) * 100)}%` }} />
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {rows.length > SHORT_LIST && (
        <button type="button" onClick={() => setAll((v) => !v)} className="border-t border-[var(--border)] py-3 text-[13px] font-semibold text-[var(--text)] lg:hidden">
          {all ? "Kısa liste" : `${rows.length - SHORT_LIST} tane daha göster`}
        </button>
      )}
    </section>
  );
}
