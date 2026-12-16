"use client";

import { useEffect, useRef, useState } from "react";
import { HourlyDetailModal } from "@/components/HourlyDetailModal";
import { Icon } from "@/components/Icon";
import { DayFilter, type DayValue } from "@/components/admin/DayFilter";
import { Delta, Empty, Figures, fmt, LogBox, Nil, openRow, Panel, Pill, plain, Seg, Skeleton, SOURCE_NAMES, type Tone, trTime } from "@/components/admin/ui";
import { useVisibleInterval } from "@/components/useVisibleInterval";
import type { DaemonStatus } from "@/lib/daemon-status";
import { formatRelativeTr, getTurkeyDateStr } from "@/lib/utils";

interface SyncState {
  source: string;
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  lastStatus: "ok" | "incomplete" | "breaker" | "failed" | null;
  lastMessage: string;
  seen: number | null;
  inserted: number;
  updated: number;
  reactivated: number;
  archived: number;
  markedMissing: number;
}

const SYNC_STATUS: Record<string, { label: string; tone: Tone }> = {
  ok: { label: "Tamam", tone: "ok" },
  incomplete: { label: "Eksik tarama", tone: "warn" },
  breaker: { label: "Güvenlik freni", tone: "warn" },
  failed: { label: "Başarısız", tone: "bad" },
};

interface SourceTotals {
  scanned: number;
  inserted: number;
  updated: number;
  deleted: number;
}

interface TodayTotals extends SourceTotals {
  date: string;
  /** Kaynak bazında bugünün toplamı (motorun yeni eklediği / güncellediği / arşive taşıdığı). */
  bySource?: Record<string, SourceTotals>;
}

export interface HourlyStat extends SourceTotals {
  _id: string;
  timestamp: string;
  dateStr: string;
  hourRange: string;
  bySource?: Record<string, SourceTotals | undefined>;
  lastUpdated: string;
}

type Mode = "hybrid" | "new_only" | "sweep_only";

const MODE_NOTE: Record<Mode, string> = {
  hybrid: "Her tur yeni ilan arar, sırası gelen kaynağın bütün listesini de doğrular.",
  new_only: "Yalnız yeni ilan arar; liste doğrulaması durur. Bilgisayarında temizlik betiği çalışırken bunu seç.",
  sweep_only: "Yalnız var olan ilanları doğrular; yeni ilan araması durur.",
};

/** Sunucuda 7/24 çalışan motor: durum ve komutlar, günün toplamı, saat saat iş, kaynak senkronları, günlük. */
export function DaemonStatsPanel() {
  const [daemon, setDaemon] = useState<DaemonStatus | null>(null);
  const [today, setToday] = useState<TodayTotals | null>(null);
  const [activeBySource, setActiveBySource] = useState<Record<string, number>>({});
  const [hourly, setHourly] = useState<HourlyStat[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<HourlyStat | null>(null);
  const [loading, setLoading] = useState(true);
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);
  const [syncStates, setSyncStates] = useState<SyncState[]>([]);
  const [day, setDay] = useState<DayValue>(() => getTurkeyDateStr());
  const [copied, setCopied] = useState(false);

  // Son basılan düğme: arka plan sorgusu, motor henüz okumamışken komutu geri döndürmesin.
  const pendingActionRef = useRef<"start" | "stop" | "restart" | null>(null);
  const lastActionTimeRef = useRef<number>(0);

  const rows = day === "all" ? hourly : hourly.filter((row) => row.dateStr === day);

  async function fetchStats() {
    try {
      const res = await fetch(`/api/admin/daemon-stats?_t=${Date.now()}`, {
        cache: "no-store",
        headers: { "Cache-Control": "no-cache", Pragma: "no-cache" },
      });
      if (res.ok) {
        const data = await res.json();

        // Son 6 saniyedeki buton komutu henüz okunmamış olabilir; yalnızca KOMUT gösterilir. Çevrimiçi/kapalı
        // durumu her zaman motorun kendi sinyalinden gelir (eskiden "Başlat"a basınca sunucu kapalıyken de
        // sahte kalp atışıyla "çevrimiçi" görünüyordu).
        const timeSinceAction = Date.now() - lastActionTimeRef.current;
        if (timeSinceAction < 6000 && pendingActionRef.current) {
          const isStop = pendingActionRef.current === "stop";
          if (data.daemon) data.daemon = { ...data.daemon, command: isStop ? "stop" : "run" };
        } else {
          pendingActionRef.current = null;
        }

        setDaemon(data.daemon);
        setToday(data.today);
        setActiveBySource(data.activeBySource || {});
        setHourly(data.hourly || []);
        setSyncStates(data.syncStates || []);
        setLastRefreshed(new Date());

        // Üst sayaçları sayfayı F5 yapmaya gerek kalmadan canlı güncelle
        if (typeof data.activeCount === "number") {
          const el = document.getElementById("admin-stat-active");
          if (el) el.textContent = data.activeCount.toLocaleString("tr-TR");
        }
        if (typeof data.archivedCount === "number") {
          const el = document.getElementById("admin-stat-archive");
          if (el) el.textContent = data.archivedCount.toLocaleString("tr-TR");
          const badge = document.getElementById("admin-badge-archive");
          if (badge) badge.textContent = data.archivedCount.toLocaleString("tr-TR");
        }
      }
    } catch (err) {
      console.error("Metrikler yüklenemedi:", err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    // Kaynak senkron tablosu sunucudan gelmediği için ilk yüklemede hemen çekilir.
    fetchStats();
  }, []);
  useVisibleInterval(fetchStats, 25000);

  const [controlling, setControlling] = useState(false);
  const currentMode: Mode = daemon?.mode || "hybrid";

  async function handleDaemonControl(action: "start" | "stop" | "restart") {
    lastActionTimeRef.current = Date.now();
    pendingActionRef.current = action;
    setControlling(true);

    // Komut gönderildi bilgisi gösterilir; motorun çalışıp çalışmadığı bir sonraki sinyalde netleşir.
    setDaemon((prev) =>
      prev
        ? {
            ...prev,
            command: action === "stop" ? "stop" : "run",
            currentPhase:
              action === "stop"
                ? "Durdurma komutu gönderildi, motorun onayı bekleniyor."
                : action === "restart"
                  ? "Yeniden başlatma komutu gönderildi, motorun onayı bekleniyor."
                  : "Başlatma komutu gönderildi, motorun onayı bekleniyor.",
          }
        : null
    );

    try {
      const res = await fetch(`/api/admin/daemon/control?_t=${Date.now()}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-cache",
        },
        body: JSON.stringify({ action }),
      });
      if (res.ok) {
        const data = await res.json();
        setDaemon((prev) => (prev ? { ...prev, command: data.command, mode: data.mode || prev.mode } : null));
        // Motor komutu en geç bir sonraki döngüde okur; gerçek durum birkaç saniye sonra yeniden çekilir.
        setTimeout(() => void fetchStats(), 7000);
      }
    } catch (err) {
      console.error("Daemon control hatası:", err);
    } finally {
      setControlling(false);
    }
  }

  async function handleModeChange(newMode: Mode) {
    if (controlling) return;
    if (daemon) {
      setDaemon({ ...daemon, mode: newMode });
    }
    setControlling(true);
    try {
      const res = await fetch("/api/admin/daemon/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set_mode", mode: newMode }),
      });
      if (res.ok) {
        await fetchStats();
      }
    } catch (err) {
      console.error("Daemon mode hatası:", err);
    } finally {
      setControlling(false);
    }
  }

  const logs = daemon?.recentLogs ?? [];
  const sources = Object.keys(SOURCE_NAMES)
    .filter((key) => key in activeBySource || key in (today?.bySource || {}))
    .sort((a, b) => (activeBySource[b] || 0) - (activeBySource[a] || 0));

  return (
    <>
      <Panel
        icon="server"
        title={
          <span className="flex flex-wrap items-center gap-2.5">
            Motor
            {daemon && (
              <Pill tone={daemon.isOnline ? "ok" : "bad"} live={daemon.isOnline} dot>
                {daemon.isOnline ? "Çalışıyor" : daemon.status === "stopped" ? "Durduruldu" : "Sinyal yok"}
              </Pill>
            )}
          </span>
        }
        note={daemon ? plain(daemon.currentPhase || "") || "Sıradaki turu bekliyor." : loading ? "Yükleniyor…" : "Durum alınamadı."}
        actions={
          <>
            <button type="button" onClick={() => fetchStats()} className="btn btn-secondary btn-sm" title={lastRefreshed ? `Son yenileme ${trTime(lastRefreshed)}` : undefined}>
              <Icon name="refresh" size={15} />
              Yenile
            </button>
            {daemon?.isOnline ? (
              <>
                <button type="button" onClick={() => handleDaemonControl("restart")} disabled={controlling} data-tone="warn" className="btn btn-tone btn-sm" title="Motoru yeniden başlatır ve son kodu çeker">
                  Yeniden başlat
                </button>
                <button type="button" onClick={() => handleDaemonControl("stop")} disabled={controlling} data-tone="bad" className="btn btn-tone btn-sm">
                  <Icon name="stop" size={15} />
                  Durdur
                </button>
              </>
            ) : (
              <button type="button" onClick={() => handleDaemonControl("start")} disabled={controlling || !daemon} data-tone="ok" className="btn btn-tone btn-sm">
                <Icon name="play" size={15} />
                Başlat
              </button>
            )}
          </>
        }
      >
        <Figures
          items={[
            { label: "Son sinyal", value: daemon?.lastHeartbeat ? trTime(daemon.lastHeartbeat) : null },
            { label: "Tur", value: daemon?.cycle ? fmt(daemon.cycle) : null },
            { label: "Bellek", value: daemon?.memoryMb != null ? `${fmt(daemon.memoryMb)} MB` : null },
            { label: "Sunucu", value: <span className="break-words text-base">{daemon?.host || "—"}</span> },
          ]}
        />
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-[var(--border)] pt-4">
          <Seg
            label="Çalışma biçimi"
            value={currentMode}
            disabled={controlling || !daemon}
            onChange={handleModeChange}
            options={[
              { value: "hybrid", label: "Dengeli" },
              { value: "new_only", label: "Yalnız yeni ilan" },
              { value: "sweep_only", label: "Yalnız doğrulama" },
            ]}
          />
          <p className="min-w-[16rem] flex-1 text-[13px] leading-relaxed text-[var(--muted)]">{MODE_NOTE[currentMode]}</p>
        </div>
      </Panel>

      <Panel icon="pulse" title="Motorun bugünü" note="Yalnız sunucu motorunun işi. Bekçi ve elle tarama dahil toplam Genel bakış bölümünde." flush>
        <div className="px-4 pb-5 sm:px-5">
          <Figures
            items={[
              { label: "Yeni eklenen", tone: "ok", value: today && `+${fmt(today.inserted || 0)}` },
              { label: "Arşive giden", tone: "bad", value: today && `−${fmt(today.deleted || 0)}` },
              { label: "Güncellenen", tone: "warn", value: today && fmt(today.updated || 0) },
              { label: "Bakılan", tone: "mute", value: today && fmt(today.scanned || 0), note: "Aynı ilan her turda yeniden sayılır" },
            ]}
          />
        </div>
        {sources.length > 0 && (
          <div className="overflow-x-auto border-t border-[var(--border)]">
            <table className="admin-table stack">
              <thead>
                <tr>
                  <th>Kaynak</th>
                  <th className="n">Aktif ilan</th>
                  <th className="n">Yeni</th>
                  <th className="n">Güncellenen</th>
                  <th className="n">Arşive giden</th>
                </tr>
              </thead>
              <tbody>
                {sources.map((key) => {
                  const row = today?.bySource?.[key];
                  return (
                    <tr key={key}>
                      <td className="font-semibold">{SOURCE_NAMES[key]}</td>
                      <td className="n" data-label="Aktif ilan">
                        {fmt(activeBySource[key] || 0)}
                      </td>
                      <td className="n" data-label="Yeni">
                        <Delta added={row?.inserted} />
                      </td>
                      <td className="n" data-label="Güncellenen">
                        <Delta updated={row?.updated} />
                      </td>
                      <td className="n" data-label="Arşive giden">
                        <Delta removed={row?.deleted} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="border-t border-[var(--border)] px-4 py-3 text-xs leading-relaxed text-[var(--muted)] sm:px-5">
          Arabam sunucudan okunamıyor; o ilanları evdeki bekçi ve elle tarama besliyor. Diğer kaynaklar küçük olduğu için günde birkaç on yeni ilan normal.
        </p>
      </Panel>

      <Panel icon="clock" title="Saat saat" note="Bir saate dokununca o saatte eklenen, fiyatı değişen ve kaldırılan ilanlar açılır." actions={<DayFilter value={day} onChange={setDay} dates={hourly.map((row) => row.dateStr)} />} flush>
        {loading ? (
          <div className="px-4 pb-5 sm:px-5">
            <Skeleton rows={5} height={36} />
          </div>
        ) : rows.length === 0 ? (
          <div className="px-4 pb-5 sm:px-5">
            <Empty icon="clock" title="Bu gün için saatlik kayıt yok" note="Başka bir gün seç ya da Tümü ile bütün geçmişe bak." />
          </div>
        ) : (
          <div className="max-h-[560px] overflow-auto border-t border-[var(--border)]">
            <table className="admin-table stack">
              <thead>
                <tr>
                  <th>Saat</th>
                  <th className="n">Bakılan</th>
                  <th className="n">Yeni</th>
                  <th className="n">Güncellenen</th>
                  <th className="n">Arşive giden</th>
                  <th>Kaynaklar</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const used = Object.entries(row.bySource ?? {}).filter(([, v]) => v && (v.scanned > 0 || v.updated > 0 || v.inserted > 0));
                  return (
                    <tr key={row._id} {...openRow(() => setSelectedSlot(row))} title="Bu saatin ilanlarını aç">
                      <td className="num whitespace-nowrap font-semibold">
                        {row.hourRange}
                        {day === "all" && <span className="ml-2 font-normal text-[var(--muted)]">{row.dateStr}</span>}
                      </td>
                      <td className="n" data-label="Bakılan">
                        {fmt(row.scanned)}
                      </td>
                      <td className="n" data-label="Yeni">
                        <Delta added={row.inserted} />
                      </td>
                      <td className="n" data-label="Güncellenen">
                        <Delta updated={row.updated} />
                      </td>
                      <td className="n" data-label="Arşive giden">
                        <Delta removed={row.deleted} />
                      </td>
                      <td data-label="Kaynaklar" className="text-[13px] text-[var(--muted)]">
                        <span>{used.length ? used.map(([key, v]) => `${SOURCE_NAMES[key] ?? key} ${fmt(v!.scanned)}`).join(", ") : "—"}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel icon="refresh" title="Kaynak senkronları" note="Her kaynağın bütün listesi belirli aralıkla baştan sona okunur: satılanlar arşive gider, geri gelenler yayına alınır." flush>
        {syncStates.length === 0 ? (
          <div className="px-4 pb-5 sm:px-5">{loading ? <Skeleton rows={4} height={34} /> : <Empty icon="refresh" title="Henüz senkron kaydı yok" note="Motor ilk turunu bitirince burada görünür." />}</div>
        ) : (
          <div className="overflow-x-auto border-t border-[var(--border)]">
            <table className="admin-table stack">
              <thead>
                <tr>
                  <th>Kaynak</th>
                  <th>Durum</th>
                  <th>Son çalışma</th>
                  <th className="n">Görülen</th>
                  <th className="n">Güncellenen</th>
                  <th className="n">Geri gelen</th>
                  <th className="n">Arşive giden</th>
                  <th className="n">
                    İzlenen <small>listede yok, bekleniyor</small>
                  </th>
                </tr>
              </thead>
              <tbody>
                {syncStates.map((s) => {
                  const status = s.lastStatus ? SYNC_STATUS[s.lastStatus] : null;
                  return (
                    <tr key={s.source} title={plain(s.lastMessage || "")}>
                      <td className="font-semibold">{SOURCE_NAMES[s.source] || s.source}</td>
                      <td data-label="Durum">
                        {status ? (
                          <Pill tone={status.tone} dot>
                            {status.label}
                          </Pill>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td data-label="Son çalışma" className="text-[var(--muted)]">
                        {s.lastRunAt ? formatRelativeTr(s.lastRunAt) : "—"}
                      </td>
                      <td className="n" data-label="Görülen">
                        {s.seen === null ? "—" : fmt(s.seen)}
                      </td>
                      <td className="n" data-label="Güncellenen">
                        <Delta updated={s.updated} />
                      </td>
                      <td className="n" data-label="Geri gelen">
                        <Delta added={s.reactivated} />
                      </td>
                      <td className="n" data-label="Arşive giden">
                        <Delta removed={s.archived} />
                      </td>
                      <td className="n" data-label="İzlenen">
                        {s.markedMissing ? fmt(s.markedMissing) : <Nil />}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel
        icon="terminal"
        title="Motor günlüğü"
        note={logs.length ? `Son ${logs.length} satır, kendiliğinden yenilenir.` : undefined}
        actions={
          logs.length > 0 && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                void navigator.clipboard.writeText(logs.join("\n"));
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
            >
              <Icon name={copied ? "check" : "copy"} size={15} />
              {copied ? "Kopyalandı" : "Kopyala"}
            </button>
          )
        }
      >
        <LogBox lines={logs} empty={daemon?.isOnline ? "Motor çalışıyor, satırlar bir sonraki turda gelir." : "Motor kapalı ya da henüz günlük yazmadı."} />
      </Panel>

      {selectedSlot && <HourlyDetailModal slot={selectedSlot} onClose={() => setSelectedSlot(null)} />}
    </>
  );
}
