"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityChart } from "@/components/admin/ActivityChart";
import { Delta as DeltaText, fmt, Nil, Notice, openRow, Panel, Seg, Skeleton, SOURCE_NAMES } from "@/components/admin/ui";
import { useVisibleInterval } from "@/components/useVisibleInterval";

interface Delta {
  added: number;
  removed: number;
  updated: number;
}

interface SummaryRow {
  source: string;
  active: number;
  watcher: Delta;
  daemon: Delta;
  manual: Delta;
  total: Delta;
}

interface DailySummaryData {
  date: string;
  rows: SummaryRow[];
  totals: { watcher: Delta; daemon: Delta; manual: Delta; total: Delta };
  unattributedManual: Delta;
}

interface SummaryDay extends DailySummaryData {
  watcherChecked: number;
  watcherArchived: number;
  watcherActiveSeconds: number;
}

interface RangeData {
  days: SummaryDay[];
  hasData: boolean;
}

const TR_DAY = new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", day: "2-digit", month: "2-digit", year: "numeric" });
const TR_WEEKDAY = new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", weekday: "long" });

/** Türkiye gününü GG.AA.YYYY olarak verir (istemci saat diliminden bağımsız). */
function turkeyToday(): string {
  return TR_DAY.format(new Date());
}

function turkeyDaysAgo(days: number): string {
  return TR_DAY.format(new Date(Date.now() - days * 24 * 60 * 60 * 1000));
}

/** GG.AA.YYYY → Date (gösterim için); geçersizse null. */
function parseTrDate(dateStr: string): Date | null {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(dateStr);
  if (!match) return null;
  const [, day, month, year] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "12.10.2026" → "12.10.2026 · Pazartesi" */
function dayLabel(dateStr: string): string {
  const date = parseTrDate(dateStr);
  if (!date) return dateStr;
  return `${dateStr} · ${TR_WEEKDAY.format(date)}`;
}

/** GG.AA.YYYY → <input type="date"> için YYYY-AA-GG */
function toInputDate(dateStr: string): string {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(dateStr);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : "";
}

function fromInputDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : "";
}

const isEmpty = (d: Delta) => d.added === 0 && d.removed === 0 && d.updated === 0;
const sum = (items: Delta[]): Delta =>
  items.reduce((acc, d) => ({ added: acc.added + d.added, removed: acc.removed + d.removed, updated: acc.updated + d.updated }), { added: 0, removed: 0, updated: 0 });

/** Bekçinin çalışma süresi: 3 sa 20 dk */
function formatActiveTime(seconds: number): string {
  if (!seconds) return "—";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  if (hours === 0) return `${minutes} dk`;
  return minutes === 0 ? `${hours} sa` : `${hours} sa ${minutes} dk`;
}

const COLUMNS: Array<{ key: "watcher" | "daemon" | "manual" | "total"; title: string; hint: string }> = [
  { key: "watcher", title: "Bekçi", hint: "ev bilgisayarı" },
  { key: "daemon", title: "Otonom", hint: "sunucu motoru" },
  { key: "manual", title: "Elle", hint: "betik ve panel" },
  { key: "total", title: "Toplam", hint: "gerçek değişim" },
];

type Filter = { kind: "day"; date: string } | { kind: "range" };

/** Günlük özet: 14 günlük grafik, seçilen günün sayıları ve kaynak bazında kimin ne yaptığı. */
export function DailySummaryPanel() {
  const today = useMemo(turkeyToday, []);
  const yesterday = useMemo(() => turkeyDaysAgo(1), []);
  const [filter, setFilter] = useState<Filter>({ kind: "day", date: today });
  const [day, setDay] = useState<DailySummaryData | null>(null);
  const [range, setRange] = useState<RangeData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadRange = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/daily-summary?range=14&_t=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setRange((await res.json()) as RangeData);
    } catch {
      // Grafik gelmezse günün tablosu yine açılır.
    }
  }, []);

  const loadDay = useCallback(async () => {
    if (filter.kind === "range") return;
    try {
      const res = await fetch(`/api/admin/daily-summary?date=${encodeURIComponent(filter.date)}&_t=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setDay((await res.json()) as DailySummaryData);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Günlük özet alınamadı");
    }
  }, [filter]);

  useEffect(() => {
    void loadRange();
  }, [loadRange]);
  useEffect(() => {
    void loadDay();
  }, [loadDay]);
  useVisibleInterval(loadDay, 25_000);
  // 14 günlük dizi günün tablosundan çok daha ağır: seyrek yenilenir.
  useVisibleInterval(loadRange, 180_000);

  const activeDate = filter.kind === "day" ? filter.date : null;
  const shown = day && day.date === activeDate ? day : null;
  const rangeDay = range?.days.find((d) => d.date === activeDate);
  const totals = filter.kind === "range" ? (range ? sum(range.days.map((d) => d.totals.total)) : null) : (shown?.totals.total ?? null);
  const checked = filter.kind === "range" ? range?.days.reduce((n, d) => n + d.watcherChecked, 0) : rangeDay?.watcherChecked;
  const seconds = filter.kind === "range" ? range?.days.reduce((n, d) => n + d.watcherActiveSeconds, 0) : rangeDay?.watcherActiveSeconds;
  const unattributed = shown?.unattributedManual;

  return (
    <Panel
      icon="pulse"
      title="Günlük özet"
      note={filter.kind === "range" ? "Son 14 gün, gün gün. Bir güne dokununca o günün ayrıntısı açılır." : `${dayLabel(filter.date)}: hangi kaynakta ne değişti, kim yaptı.`}
      actions={
        <>
          <Seg
            label="Gün"
            value={filter.kind === "range" ? "range" : filter.date === today ? "today" : filter.date === yesterday ? "yesterday" : null}
            onChange={(value) => setFilter(value === "range" ? { kind: "range" } : { kind: "day", date: value === "today" ? today : yesterday })}
            options={[
              { value: "today", label: "Bugün" },
              { value: "yesterday", label: "Dün" },
              { value: "range", label: "14 gün" },
            ]}
          />
          <input
            type="date"
            aria-label="Gün seç"
            value={activeDate ? toInputDate(activeDate) : ""}
            max={toInputDate(today)}
            onChange={(event) => {
              const picked = fromInputDate(event.target.value);
              // Boş seçim (kullanıcı temizledi) görünümü değiştirmez.
              if (picked) setFilter({ kind: "day", date: picked });
            }}
            className="input !w-auto !rounded-[10px] !px-3 !py-1.5 !text-[13px]"
          />
        </>
      }
      flush
    >
      <div className="px-4 sm:px-5">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-4 border-y border-[var(--border)] py-4 sm:grid-cols-4">
          <Figure label="Yeni eklenen" tone="ok" value={totals && `+${fmt(totals.added)}`} />
          <Figure label="Arşive giden" tone="bad" value={totals && `−${fmt(totals.removed)}`} />
          <Figure label="Güncellenen" tone="warn" value={totals && fmt(totals.updated)} />
          <Figure label="Bekçi kontrolü" tone="info" value={checked === undefined ? null : fmt(checked)} note={seconds ? `${formatActiveTime(seconds)} çalıştı` : undefined} />
        </dl>

        {range?.hasData && (
          <ActivityChart
            days={[...range.days].reverse().map((d) => ({ date: d.date, added: d.totals.total.added, removed: d.totals.total.removed, updated: d.totals.total.updated, checked: d.watcherChecked }))}
            selected={activeDate}
            today={today}
            onSelect={(date) => setFilter({ kind: "day", date })}
          />
        )}
      </div>

      {error && !shown && filter.kind === "day" && (
        <div className="px-4 pb-4 sm:px-5">
          <Notice tone="bad">Günlük özet alınamadı: {error}</Notice>
        </div>
      )}
      {!error && ((filter.kind === "day" && !shown) || (filter.kind === "range" && !range)) && (
        <div className="px-4 pb-5 sm:px-5">
          <Skeleton rows={4} height={34} />
        </div>
      )}

      {filter.kind === "range" && range && (
        <div className="overflow-x-auto border-t border-[var(--border)]">
          <table className="admin-table tight stack">
            <thead>
              <tr>
                <th>Gün</th>
                <th className="n">
                  Bekçi <small>kontrol ve süre</small>
                </th>
                <th className="n">
                  Otonom <small>sunucu motoru</small>
                </th>
                <th className="n">
                  Elle <small>betik ve panel</small>
                </th>
                <th className="n">
                  Toplam <small>gerçek değişim</small>
                </th>
              </tr>
            </thead>
            <tbody>
              {range.days.map((d) => (
                <tr key={d.date} {...openRow(() => setFilter({ kind: "day", date: d.date }))} title="O günün ayrıntısını aç">
                  <td className="font-semibold">
                    {dayLabel(d.date)}
                    {d.date === today && <span className="ml-2 text-xs font-semibold text-[var(--accent)]">bugün</span>}
                  </td>
                  <td className="n" data-label="Bekçi kontrolü">
                    {d.watcherChecked === 0 ? (
                      <Nil />
                    ) : (
                      <span>
                        {fmt(d.watcherChecked)} <span className="text-[var(--muted)]">· {formatActiveTime(d.watcherActiveSeconds)}</span>
                      </span>
                    )}
                  </td>
                  <td className="n" data-label="Otonom">
                    <DeltaText {...d.totals.daemon} />
                  </td>
                  <td className="n" data-label="Elle">
                    <DeltaText {...d.totals.manual} />
                  </td>
                  <td className="n font-semibold" data-label="Toplam">
                    <DeltaText {...d.totals.total} />
                  </td>
                </tr>
              ))}
              <tr className="total">
                <td>Tümü ({range.days.length} gün)</td>
                <td className="n" data-label="Bekçi kontrolü">
                  {fmt(checked ?? 0)}
                </td>
                <td className="n" data-label="Otonom">
                  <DeltaText {...sum(range.days.map((d) => d.totals.daemon))} />
                </td>
                <td className="n" data-label="Elle">
                  <DeltaText {...sum(range.days.map((d) => d.totals.manual))} />
                </td>
                <td className="n" data-label="Toplam">
                  <DeltaText {...(totals ?? { added: 0, removed: 0, updated: 0 })} />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {shown && (
        <div className="overflow-x-auto border-t border-[var(--border)]">
          <table className="admin-table tight stack">
            <thead>
              <tr>
                <th>Kaynak</th>
                <th className="n">
                  Aktif <small>{activeDate === today ? "şu an" : "gün sonu"}</small>
                </th>
                {COLUMNS.map((col) => (
                  <th key={col.key} className="n">
                    {col.title} <small>{col.hint}</small>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.rows.map((row) => (
                <tr key={row.source}>
                  <td className="font-semibold">{SOURCE_NAMES[row.source] || row.source}</td>
                  <td className="n" data-label="Aktif">
                    {fmt(row.active)}
                  </td>
                  {COLUMNS.map((col) => (
                    <td key={col.key} className="n" data-label={col.title}>
                      <DeltaText {...row[col.key]} />
                    </td>
                  ))}
                </tr>
              ))}
              <tr className="total">
                <td>Tümü</td>
                <td className="n" data-label="Aktif">
                  {fmt(shown.rows.reduce((n, r) => n + r.active, 0))}
                </td>
                {COLUMNS.map((col) => (
                  <td key={col.key} className="n" data-label={col.title}>
                    <DeltaText {...shown.totals[col.key]} />
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )}

      <p className="border-t border-[var(--border)] px-4 py-3 text-xs leading-relaxed text-[var(--muted)] sm:px-5">
        <span className="text-[var(--cheap)]">+</span> yeni, <span className="text-[var(--pricey)]">−</span> arşive giden, <span className="text-[var(--warn)]">~</span>{" "}
        güncellenen ilan. Toplamdaki + ve −, veritabanında o gün gerçekten oluşan ve arşive alınan kayıtlardır; ~ için gerçek sayaç yoktur, sütunların toplamıdır.
        {unattributed && !isEmpty(unattributed) && (
          <>
            {" "}
            Kaynağı ayrılamayan elle tarama: <DeltaText {...unattributed} />
          </>
        )}
      </p>
    </Panel>
  );
}

function Figure({ label, value, note, tone }: { label: string; value: string | null | false; note?: string; tone: string }) {
  return (
    <div data-tone={tone}>
      <dt className="flex items-center gap-2 text-[13px] text-[var(--muted)]">
        <span aria-hidden className="h-2 w-2 rounded-full bg-[var(--tone)]" />
        {label}
      </dt>
      <dd className="num mt-1 text-2xl font-semibold leading-tight text-[var(--text)]">{value || <span className="text-[var(--faint)]">—</span>}</dd>
      {note && <dd className="mt-0.5 text-xs text-[var(--muted)]">{note}</dd>}
    </div>
  );
}
