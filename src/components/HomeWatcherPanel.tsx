"use client";

import { useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { CarRow } from "@/components/admin/CarRow";
import { Modal } from "@/components/admin/Modal";
import { Delta, Empty, Figures, fmt, LogBox, Nil, Notice, openRow, Panel, Pill, plain, Seg, Skeleton, type Tone } from "@/components/admin/ui";
import { useVisibleInterval } from "@/components/useVisibleInterval";
import { formatActiveTime, type DaySummary, type HourSlot, type WatcherStatus } from "@/lib/home-watcher-status";
import { formatPrice, formatRelativeTr, getTurkeyDateStr, getTurkeyYesterdayStr } from "@/lib/utils";

interface WatcherItem {
  _id: string;
  title: string;
  brand: string;
  model: string;
  year: number;
  price: number;
  listingUrl?: string;
  removedAt?: string;
  removedReason?: string;
  createdAt?: string;
}

interface WatcherData {
  watcher: WatcherStatus;
  today: DaySummary;
  days: DaySummary[];
  queue: {
    active: number;
    neverVerified: number;
    verifiedLast24h: number;
    /** Vitesi kaynaktan doğrulanmış aktif ilan (eski API yanıtında yok). */
    gearVerified?: number;
    estimate: { perActiveHour: number; activeHoursNeeded: number } | null;
  };
}

const STATE_TONE: Record<WatcherStatus["state"], Tone> = { online: "ok", paused: "warn", offline: "mute" };

function dayLabel(dateStr: string) {
  if (dateStr === getTurkeyDateStr()) return "Bugün";
  if (dateStr === getTurkeyYesterdayStr()) return "Dün";
  return dateStr;
}

/**
 * Evdeki bilgisayarda arka planda çalışan bekçinin canlı durumu, kuyruğu ve gün gün işi (güne dokununca saat saat).
 * Bekçi her dakika sinyal verir; sinyal 3 dakikadan eskiyse "Kapalı" görünür.
 */
export function HomeWatcherPanel() {
  const [data, setData] = useState<WatcherData | null>(null);
  const [error, setError] = useState("");
  const [daysCount, setDaysCount] = useState("14");
  const [openDate, setOpenDate] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/home-watcher?days=${daysCount}`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      setData(await res.json());
      setError("");
    } catch {
      setError("Bekçi durumu alınamadı.");
    }
  }, [daysCount]);

  useEffect(() => {
    void load();
  }, [load]);
  useVisibleInterval(load, 30_000);

  if (!data) {
    return (
      <Panel icon="home" title="Bekçi">
        {error ? <Notice tone="bad">{error}</Notice> : <Skeleton rows={4} height={56} />}
      </Panel>
    );
  }

  const { watcher: w, today, queue } = data;
  const share = (part: number) => (queue.active ? Math.min(100, (part / queue.active) * 100) : 0);

  return (
    <>
      <Panel
        icon="home"
        title={
          <span className="flex flex-wrap items-center gap-2.5">
            Bekçi
            <Pill tone={STATE_TONE[w.state]} live={w.state === "online"} dot>
              {plain(w.label)}
            </Pill>
          </span>
        }
        note={plain(w.phase || "") || "Bilgisayar açıkken Arabam ilanlarını kendi sayfasından tek tek doğrular; bilgisayar kapalıyken durur."}
        actions={
          <p className="text-[13px] sm:text-right leading-relaxed text-[var(--muted)]">
            {w.lastHeartbeat ? `Son sinyal ${formatRelativeTr(w.lastHeartbeat) || "az önce"}` : "Henüz sinyal gelmedi"}
            {w.state !== "offline" && w.gapSeconds ? `, ilan arası ~${Math.round(w.gapSeconds)} sn` : ""}
            {w.host && <span className="block text-xs text-[var(--faint)]">{w.host}</span>}
          </p>
        }
      >
        {error && (
          <div className="mb-4">
            <Notice tone="warn">{error} Ekrandaki son alınan durum.</Notice>
          </div>
        )}
        {!w.lastHeartbeat && (
          <div className="mb-4">
            <Notice tone="info">Bekçiyi kurmak için proje klasöründeki arabam-bekci-kur.bat dosyasına çift tıkla.</Notice>
          </div>
        )}
        <Figures
          items={[
            { label: "Bugün kontrol", tone: "info", value: fmt(today.checked), note: `${formatActiveTime(today.activeSeconds)} çalıştı` },
            { label: "Yayında çıkan", tone: "ok", value: fmt(today.alive) },
            { label: "Arşive giden", tone: "bad", value: `−${fmt(today.archived)}` },
            { label: "Yeni eklenen", tone: "ok", value: `+${fmt(today.inserted ?? 0)}` },
            { label: "Listeden doğrulanan", tone: "mute", value: fmt(today.listMatched ?? 0), note: `${fmt(today.listPages ?? 0)} liste sayfası` },
            { label: "Vites düzeltmesi", tone: "mute", value: fmt(today.listCorrected ?? 0) },
            { label: "Engel", tone: "warn", value: fmt(today.blocked) },
            { label: "Belirsiz", tone: "warn", value: fmt(today.uncertain) },
          ]}
        />
      </Panel>

      <Panel
        icon="layers"
        title="Kuyruk"
        note={
          queue.estimate
            ? `Son günlerin hızıyla (saatte ~${fmt(queue.estimate.perActiveHour)} ilan) hiç doğrulanmamışların bitmesi yaklaşık ${fmt(queue.estimate.activeHoursNeeded)} saat çalışma ister.`
            : "Süre tahmini için bekçinin biraz çalışması gerekiyor."
        }
        actions={
          <a href="/admin/unverified" className="btn btn-secondary btn-sm">
            Kontrol edilmemişler
            <Icon name="arrowRight" size={15} />
          </a>
        }
      >
        <div className="grid gap-x-8 gap-y-5 sm:grid-cols-3">
          <Progress label="Kaynağında doğrulanmış" value={queue.active - queue.neverVerified} total={queue.active} percent={share(queue.active - queue.neverVerified)} />
          <Progress label="Son 24 saatte doğrulanan" value={queue.verifiedLast24h} total={queue.active} percent={share(queue.verifiedLast24h)} />
          {queue.gearVerified !== undefined && <Progress label="Vitesi kaynaktan doğrulanmış" value={queue.gearVerified} total={queue.active} percent={share(queue.gearVerified)} />}
        </div>
      </Panel>

      <Panel
        icon="calendar"
        title="Gün gün"
        note="Bir güne dokununca o günün saatleri açılır."
        actions={
          <Seg
            label="Geçmiş"
            value={daysCount}
            onChange={setDaysCount}
            options={["14", "30", "60", "90"].map((value) => ({ value, label: `${value} gün` }))}
          />
        }
        flush
      >
        {data.days.length === 0 ? (
          <div className="px-4 pb-5 sm:px-5">
            <Empty icon="calendar" title="Henüz kayıt yok" />
          </div>
        ) : (
          <div className="overflow-x-auto border-t border-[var(--border)]">
            <table className="admin-table stack">
              <thead>
                <tr>
                  <th>Gün</th>
                  <th className="n">Çalışma</th>
                  <th className="n">Kontrol</th>
                  <th className="n">Yayında</th>
                  <th className="n">Arşive giden</th>
                  <th className="n">Yeni</th>
                  <th className="n">
                    Listeden <small>doğrulanan</small>
                  </th>
                  <th className="n">
                    Engel <small>ve belirsiz</small>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.days.map((d) => (
                  <tr key={d.dateStr} {...openRow(() => setOpenDate(d.dateStr))} title="O günün saatlerini aç">
                    <td className="font-semibold">{dayLabel(d.dateStr)}</td>
                    <td className="n" data-label="Çalışma">
                      {formatActiveTime(d.activeSeconds)}
                    </td>
                    <td className="n font-semibold" data-label="Kontrol">
                      {fmt(d.checked)}
                    </td>
                    <td className="n" data-label="Yayında">
                      {fmt(d.alive)}
                    </td>
                    <td className="n" data-label="Arşive giden">
                      <Delta removed={d.archived} />
                    </td>
                    <td className="n" data-label="Yeni">
                      <Delta added={d.inserted ?? 0} />
                    </td>
                    <td className="n" data-label="Listeden doğrulanan">
                      {d.listMatched ? fmt(d.listMatched) : <Nil />}
                    </td>
                    <td className="n" data-label="Engel / belirsiz">
                      {d.blocked || d.uncertain ? `${fmt(d.blocked)} / ${fmt(d.uncertain)}` : <Nil />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel icon="terminal" title="Bekçi günlüğü" note={w.recentLogs.length ? `Son ${w.recentLogs.length} satır.` : undefined}>
        <LogBox lines={w.recentLogs} empty="Bekçi henüz günlük yazmadı." />
      </Panel>

      {openDate && <DayModal date={openDate} summary={data.days.find((d) => d.dateStr === openDate)} onClose={() => setOpenDate(null)} />}
    </>
  );
}

function Progress({ label, value, total, percent }: { label: string; value: number; total: number; percent: number }) {
  return (
    <div>
      <p className="text-[13px] text-[var(--muted)]">{label}</p>
      <p className="num mt-1 text-xl font-semibold text-[var(--text)]">
        %{percent >= 99.5 && value < total ? percent.toFixed(1).replace(".", ",") : Math.round(percent)}
      </p>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]" aria-hidden>
        <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${percent}%` }} />
      </div>
      <p className="num mt-1.5 text-xs text-[var(--muted)]">
        {fmt(value)} / {fmt(total)}
      </p>
    </div>
  );
}

const hourLabel = (hour: number) => `${String(hour).padStart(2, "0")}:00`;

type Detail = { hour: number; kind: "archived" | "inserted" };

/** Bir günün 24 saati: kontrol sayısı çubukla, arşive giden ve yeni ilanlar dokununca listelenir. Pencere açıkken yenilenir. */
function DayModal({ date, summary, onClose }: { date: string; summary?: DaySummary; onClose: () => void }) {
  const [hours, setHours] = useState<HourSlot[] | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [items, setItems] = useState<WatcherItem[] | null>(null);

  const load = useCallback(() => {
    fetch(`/api/admin/home-watcher?date=${encodeURIComponent(date)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => setHours(d.hours))
      .catch(() => setHours((current) => current ?? []));
  }, [date]);
  useEffect(load, [load]);
  useVisibleInterval(load, 30_000);

  useEffect(() => {
    if (!detail) return;
    let active = true;
    setItems(null);
    fetch(`/api/admin/home-watcher?date=${encodeURIComponent(date)}&hour=${detail.hour}&kind=${detail.kind}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => active && setItems(d.items))
      .catch(() => active && setItems([]));
    return () => {
      active = false;
    };
  }, [date, detail]);

  const toggle = (hour: number, kind: Detail["kind"]) => setDetail((cur) => (cur?.hour === hour && cur.kind === kind ? null : { hour, kind }));
  // Bugünün henüz gelmemiş saatleri listelenmez; geçmiş saatlerde iş yoksa bilgisayar kapalıydı.
  const nowHour = Number(new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", hour12: false }).format(new Date())) % 24;
  const shown = hours?.filter((h) => date !== getTurkeyDateStr() || h.hour <= nowHour);
  const max = Math.max(1, ...(hours ?? []).map((h) => h.checked));
  const isIdle = (h: HourSlot) => h.checked === 0 && !h.batches;
  // Art arda çalışılmayan saatler tek satırda toplanır; gece 8 boş satır göstermenin anlamı yok.
  const rows = shown?.reduce<{ slot: HourSlot; until: number }[]>((list, slot) => {
    const prev = list.at(-1);
    if (prev && isIdle(prev.slot) && isIdle(slot)) prev.until = slot.hour;
    else list.push({ slot, until: slot.hour });
    return list;
  }, []);

  return (
    <Modal title={`${dayLabel(date)}, saat saat`} note={summary && `${fmt(summary.checked)} kontrol, ${formatActiveTime(summary.activeSeconds)} çalışma`} onClose={onClose}>
      {!shown && <Skeleton rows={8} height={30} />}
      {shown?.length === 0 && <Empty icon="clock" title="Saatlik kayıt alınamadı" />}
      <ol className="space-y-1">
        {rows?.map(({ slot: h, until }) => {
          if (isIdle(h))
            return (
              <li key={h.hour} className="grid grid-cols-[3rem_minmax(0,1fr)] gap-x-3 py-1.5 text-[13px] text-[var(--muted)]">
                <span className="num">{hourLabel(h.hour)}</span>
                <span>{until > h.hour ? `${hourLabel((until + 1) % 24)} saatine kadar çalışmadı, bilgisayar kapalı olabilir` : "Çalışmadı, bilgisayar kapalı olabilir"}</span>
              </li>
            );
          const open = detail?.hour === h.hour ? detail : null;
          return (
            <li key={h.hour}>
              <div className="grid grid-cols-[3rem_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5 py-1.5 sm:grid-cols-[3rem_minmax(0,1fr)_23rem]">
                <span className="num text-[13px] text-[var(--muted)]">{hourLabel(h.hour)}</span>
                <span className="h-2.5 overflow-hidden rounded-[4px] bg-[var(--surface-2)]" aria-hidden>
                  <span className="block h-full rounded-r-[4px] bg-[var(--accent)]" style={{ width: `${(h.checked / max) * 100}%` }} />
                </span>
                <span className="col-start-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] sm:col-start-3">
                      <span className="num text-[var(--text)]">{fmt(h.checked)} kontrol</span>
                      {h.archived > 0 && <DetailButton tone="bad" open={open?.kind === "archived"} onClick={() => toggle(h.hour, "archived")} label={`−${fmt(h.archived)} arşive`} />}
                      {!!h.inserted && <DetailButton tone="ok" open={open?.kind === "inserted"} onClick={() => toggle(h.hour, "inserted")} label={`+${fmt(h.inserted)} yeni`} />}
                      {h.blocked > 0 && <span className="num text-[var(--warn)]">{fmt(h.blocked)} engel</span>}
                      {!!h.pausedMinutes && <span className="num text-[var(--warn)]">{fmt(h.pausedMinutes)} dk mola</span>}
                </span>
              </div>
              {open && (
                <div className="card mb-3 mt-1 max-h-80 overflow-y-auto p-3">
                  {!items ? (
                    <Skeleton rows={3} />
                  ) : items.length === 0 ? (
                    <p className="text-[13px] text-[var(--muted)]">Bu saatin ilanları bulunamadı.</p>
                  ) : (
                    <ul className="divide-y divide-[var(--border)]">
                      {items.map((it) => (
                        <CarRow
                          key={it._id}
                          href={`/cars/${it._id}`}
                          title={it.title}
                          listingUrl={it.listingUrl}
                          meta={[`${it.brand} ${it.model} ${it.year}`, formatPrice(it.price), it.removedReason && plain(it.removedReason)].filter(Boolean).join(" · ")}
                        />
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </Modal>
  );
}

function DetailButton({ tone, open, onClick, label }: { tone: Tone; open: boolean; onClick: () => void; label: string }) {
  return (
    <button type="button" data-tone={tone} aria-expanded={open} onClick={onClick} className="num inline-flex items-center gap-0.5 rounded-md text-[var(--tone)] underline decoration-dotted underline-offset-4">
      {label}
      <Icon name="chevronDown" size={14} className={open ? "rotate-180" : ""} />
    </button>
  );
}
