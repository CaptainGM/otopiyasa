"use client";

import { useState } from "react";
import { fmt } from "@/components/admin/ui";

export interface ActivityDay {
  /** GG.AA.YYYY */
  date: string;
  added: number;
  removed: number;
  updated: number;
  checked: number;
}

/** Ekseni yuvarlak sayıda bitirir: 1.730 → 2.000. */
function niceMax(value: number): number {
  if (value <= 5) return 5;
  const unit = 10 ** Math.floor(Math.log10(value));
  return [1, 1.5, 2, 3, 4, 5, 7.5, 10].map((k) => k * unit).find((k) => k >= value) ?? value;
}

/**
 * Son 14 günün ilan hareketi: sıfır çizgisinin üstünde eklenen, altında arşive giden. Yön (yukarı / aşağı) rengi tek başına
 * bırakmaz. Güne dokununca o gün seçilir; üstüne gelince bütün sayıları görünür.
 */
export function ActivityChart({ days, selected, today, onSelect }: { days: ActivityDay[]; selected: string | null; today: string; onSelect: (date: string) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const top = niceMax(Math.max(...days.map((d) => d.added)));
  const bottom = niceMax(Math.max(...days.map((d) => d.removed)));
  const share = top / (top + bottom);
  const active = hover === null ? null : days[hover];

  return (
    <figure className="py-4" onMouseLeave={() => setHover(null)}>
      <figcaption className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-[var(--muted)]">
        <span>Son 14 gün, ilan sayısı</span>
        <span className="flex gap-4">
          <span className="flex items-center gap-1.5">
            <i className="h-2.5 w-2.5 rounded-[3px] bg-[var(--cheap)]" /> Eklenen
          </span>
          <span className="flex items-center gap-1.5">
            <i className="h-2.5 w-2.5 rounded-[3px] bg-[var(--pricey)]" /> Arşive giden
          </span>
        </span>
      </figcaption>

      <div className="relative flex">
        <div className="num relative w-11 shrink-0 text-[10px] text-[var(--faint)]" style={{ height: 168 }} aria-hidden>
          <span className="absolute right-2 top-0 -translate-y-1/2">{fmt(top)}</span>
          <span className="absolute right-2 -translate-y-1/2" style={{ top: `${share * 100}%` }}>
            0
          </span>
          <span className="absolute bottom-0 right-2 translate-y-1/2">{fmt(bottom)}</span>
        </div>

        <div className="relative min-w-0 flex-1">
          <div className="pointer-events-none absolute inset-x-0 top-0" style={{ height: 168 }} aria-hidden>
            <span className="absolute inset-x-0 top-0 h-px bg-[var(--border)]" />
            <span className="absolute inset-x-0 h-px bg-[var(--border-strong)]" style={{ top: `${share * 100}%` }} />
            <span className="absolute inset-x-0 bottom-0 h-px bg-[var(--border)]" />
          </div>
          <div className="relative flex">
            {days.map((day, index) => {
              const on = day.date === selected;
              return (
                <button
                  key={day.date}
                  type="button"
                  aria-pressed={on}
                  aria-label={`${day.date}: ${fmt(day.added)} eklenen, ${fmt(day.removed)} arşive giden`}
                  onClick={() => onSelect(day.date)}
                  onMouseEnter={() => setHover(index)}
                  onFocus={() => setHover(index)}
                  onBlur={() => setHover(null)}
                  className={`min-w-0 flex-1 rounded-lg outline-none transition focus-visible:bg-[var(--surface-2)] ${on || hover === index ? "bg-[var(--surface-2)]" : ""}`}
                >
                  <span className="relative block" style={{ height: 168 }}>
                    <Bar color="var(--cheap)" size={(day.added / (top + bottom)) * 100} bottom={(1 - share) * 100} faded={selected !== null && !on && hover !== index} up />
                    <Bar color="var(--pricey)" size={(day.removed / (top + bottom)) * 100} top={share * 100} faded={selected !== null && !on && hover !== index} />
                  </span>
                  <span
                    className={`num block py-1.5 text-[10px] leading-none ${on ? "font-semibold text-[var(--text)]" : "text-[var(--faint)]"} ${index % 2 === (days.length - 1) % 2 ? "" : "max-sm:invisible"}`}
                  >
                    {day.date === today ? "bugün" : day.date.slice(0, 5)}
                  </span>
                </button>
              );
            })}
          </div>

          {active && hover !== null && (
            <div
              role="status"
              className="pointer-events-none absolute -top-2 z-10 w-44 -translate-y-full rounded-xl border border-[var(--border-strong)] bg-[var(--menu-bg)] p-3 text-left text-xs shadow-[var(--shadow-lg)]"
              style={{ left: `clamp(0px, calc(${((hover + 0.5) / days.length) * 100}% - 88px), calc(100% - 176px))` }}
            >
              <p className="num font-semibold text-[var(--text)]">{active.date}</p>
              <dl className="mt-1.5 space-y-1 text-[var(--muted)]">
                {(
                  [
                    ["Eklenen", active.added],
                    ["Arşive giden", active.removed],
                    ["Güncellenen", active.updated],
                    ["Bekçi kontrolü", active.checked],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label} className="flex justify-between gap-3">
                    <dt>{label}</dt>
                    <dd className="num text-[var(--text)]">{fmt(value)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>
      </div>
    </figure>
  );
}

function Bar({ color, size, top, bottom, faded, up = false }: { color: string; size: number; top?: number; bottom?: number; faded: boolean; up?: boolean }) {
  if (size <= 0) return null;
  return (
    <span
      aria-hidden
      className={`absolute left-1/2 w-[56%] max-w-[22px] -translate-x-1/2 transition-opacity ${up ? "rounded-t-[4px]" : "rounded-b-[4px]"}`}
      style={{ background: color, height: `max(2px, ${size}%)`, opacity: faded ? 0.5 : 1, ...(up ? { bottom: `${bottom}%` } : { top: `${top}%` }) }}
    />
  );
}
