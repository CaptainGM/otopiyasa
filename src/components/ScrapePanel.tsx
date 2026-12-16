"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon, type IconName } from "@/components/Icon";
import { ManualDetailModal, type ManualScrapeItem } from "@/components/ManualDetailModal";
import { DayFilter, type DayValue } from "@/components/admin/DayFilter";
import { Delta, Empty, Figures, fmt, Notice, openRow, Panel, Pill, plain, Skeleton, SOURCE_NAMES, trDateTime } from "@/components/admin/ui";
import { formatActiveTime } from "@/lib/home-watcher-status";
import { getTurkeyDateStr } from "@/lib/utils";

interface TodayManualTotals {
  date: string;
  scanned: number;
  inserted: number;
  updated: number;
  deleted?: number;
  durationSeconds: number;
  operations: number;
}

/** Bütün kaynaklarda birden çalışan işler. */
const JOBS: Array<{ source: string; limit: number; mode?: string; icon: IconName; title: string; note: string }> = [
  { source: "all", limit: 50, icon: "plus", title: "Yeni ilan tara", note: "8 kaynağın ilk sayfalarına bakar, sitede olmayanı ekler." },
  { source: "all", limit: 20, mode: "price-refresh", icon: "refresh", title: "Fiyatları eşitle", note: "Var olan ilanların fiyatını kaynağıyla karşılaştırır." },
  { source: "all", limit: 20, mode: "rare-model", icon: "layers", title: "Az ilanlı modelleri doldur", note: "Sitede az örneği olan modelleri arar; fiyat tahmini güçlenir." },
  { source: "arabam", limit: 25, mode: "enrich-arabam", icon: "image", title: "Galeri ve ayrıntı tamamla", note: "25 ilanın fotoğraf, açıklama ve hasar bilgisini yeniden okur." },
];

const SINGLE: Array<[source: string, limit: number]> = [
  ["otokoc", 30],
  ["dod", 25],
  ["ikinciyeni", 25],
  ["vavacars", 30],
  ["otoplus", 30],
  ["otomerkezi", 30],
  ["carvak", 20],
  ["arabam", 20],
];

/** Saniyeyi "45 sn" ya da "1 sa 5 dk" yazar. */
const duration = (seconds: number) => (seconds < 1 ? "1 sn altı" : seconds < 60 ? `${Math.round(seconds)} sn` : formatActiveTime(seconds));

/** Elle başlatılan taramalar: iş düğmeleri, bugünün toplamı ve kim ne zaman ne taramış. */
export function ScrapePanel() {
  const router = useRouter();
  const [loading, setLoading] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [logs, setLogs] = useState<ManualScrapeItem[] | null>(null);
  const [today, setToday] = useState<TodayManualTotals | null>(null);
  const [selectedLog, setSelectedLog] = useState<ManualScrapeItem | null>(null);
  const [day, setDay] = useState<DayValue>("all");

  const loadLogs = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/manual-scrapes");
      if (!res.ok) throw new Error();
      const data = await res.json();
      setLogs(data.logs ?? []);
      if (data.today) setToday(data.today);
    } catch {
      setLogs((current) => current ?? []);
    }
  }, []);
  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  async function run(source: string, limit: number, mode?: string) {
    const key = `${mode || source}-${limit}`;
    setLoading(key);
    setMessage("");
    setError("");

    try {
      const response = await fetch("/api/scrape/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source, query: "otomobil", limit, mode }),
      });
      const data = await response.json();

      if (!response.ok) {
        setError(data.error || "Veri çekme başarısız.");
        return;
      }

      setMessage(
        `${plain(data.message || "İşlem bitti.")} ${data.inserted ?? 0} yeni, ${data.updated ?? 0} güncellenen ilan.`
      );
      await loadLogs();
      router.refresh();
    } catch {
      setError("API'ye bağlanılamadı.");
    } finally {
      setLoading(null);
    }
  }

  const dates = logs?.map((log) => getTurkeyDateStr(new Date(log.createdAt)));
  const shown = logs?.filter((_, index) => day === "all" || dates![index] === day);

  return (
    <>
      <Panel icon="radar" title="Tarama başlat" note="Aynı anda tek iş çalışır. Bitince sonucu burada ve aşağıdaki kayıtlarda görünür.">
        <div className="grid gap-3 sm:grid-cols-2">
          {JOBS.map((job) => {
            const busy = loading === `${job.mode || job.source}-${job.limit}`;
            return (
              <button
                key={job.title}
                type="button"
                disabled={!!loading}
                onClick={() => run(job.source, job.limit, job.mode)}
                className="flex items-start gap-3 rounded-[14px] border border-[var(--border)] bg-[var(--surface-2)] p-3.5 text-left transition hover:border-[var(--border-strong)] hover:bg-[var(--card-hover)] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Icon name={busy ? "refresh" : job.icon} size={19} className={`mt-0.5 shrink-0 text-[var(--accent)] ${busy ? "animate-spin" : ""}`} />
                <span>
                  <span className="block text-sm font-semibold text-[var(--text)]">{busy ? "Çalışıyor…" : job.title}</span>
                  <span className="mt-0.5 block text-[13px] leading-relaxed text-[var(--muted)]">{job.note}</span>
                </span>
              </button>
            );
          })}
        </div>
        <p className="mb-2 mt-5 text-[13px] text-[var(--muted)]">Tek kaynak tara</p>
        <div className="flex flex-wrap gap-2">
          {SINGLE.map(([source, limit]) => (
            <button key={source} type="button" disabled={!!loading} onClick={() => run(source, limit)} className="btn btn-secondary btn-sm">
              {loading === `${source}-${limit}` && <Icon name="refresh" size={14} className="animate-spin" />}
              {SOURCE_NAMES[source]}
            </button>
          ))}
        </div>
        {(message || error) && (
          <div className="mt-4">
            <Notice
              tone={error ? "bad" : "ok"}
              onClose={() => {
                setMessage("");
                setError("");
              }}
            >
              {error || message}
            </Notice>
          </div>
        )}
      </Panel>

      <Panel icon="pulse" title="Bugün elle yapılanlar">
        <Figures
          items={[
            { label: "Yeni eklenen", tone: "ok", value: today && `+${fmt(today.inserted)}` },
            { label: "Güncellenen", tone: "warn", value: today && fmt(today.updated) },
            { label: "Bakılan", tone: "mute", value: today && fmt(today.scanned) },
            { label: "Tarama", tone: "info", value: today && fmt(today.operations), note: today && today.durationSeconds > 0 ? `${duration(today.durationSeconds)} sürdü` : undefined },
          ]}
        />
      </Panel>

      <Panel
        icon="list"
        title="Tarama kayıtları"
        note="Kim, ne zaman, hangi kaynağı taradı. Satıra dokununca işlenen araçlar açılır."
        actions={<DayFilter value={day} onChange={setDay} dates={dates} />}
        flush
      >
        {!shown ? (
          <div className="px-4 pb-5 sm:px-5">
            <Skeleton rows={5} height={36} />
          </div>
        ) : shown.length === 0 ? (
          <div className="px-4 pb-5 sm:px-5">
            <Empty icon="list" title="Bu görünümde tarama kaydı yok" note="Yukarıdan bir tarama başlatınca kaydı buraya düşer." />
          </div>
        ) : (
          <div className="max-h-[640px] overflow-auto border-t border-[var(--border)]">
            <table className="admin-table stack">
              <thead>
                <tr>
                  <th>İş</th>
                  <th>Kaynak</th>
                  <th>Kim</th>
                  <th className="n">Bakılan</th>
                  <th className="n">Yeni</th>
                  <th className="n">Güncellenen</th>
                  <th className="n">Arşive giden</th>
                  <th className="n">Süre</th>
                  <th className="n">Ne zaman</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((log) => (
                  <tr key={log._id} {...openRow(() => setSelectedLog(log))} title="Ayrıntısını aç">
                    <td className="font-semibold">
                      {plain(log.label)}
                      {log.status !== "success" && (
                        <span className="ml-2 inline-block align-middle">
                          <Pill tone={log.status === "partial" ? "warn" : "bad"}>{log.status === "partial" ? "Yarım kaldı" : "Hata"}</Pill>
                        </span>
                      )}
                    </td>
                    <td data-label="Kaynak" className="text-[var(--muted)]">
                      {sourceText(log)}
                    </td>
                    <td data-label="Kim" className="text-[var(--muted)]">
                      {plain(log.actor)}
                    </td>
                    <td className="n" data-label="Bakılan">
                      {fmt(log.scanned)}
                    </td>
                    <td className="n" data-label="Yeni">
                      <Delta added={log.inserted} />
                    </td>
                    <td className="n" data-label="Güncellenen">
                      <Delta updated={log.updated} />
                    </td>
                    <td className="n" data-label="Arşive giden">
                      <Delta removed={log.deleted} />
                    </td>
                    <td className="n" data-label="Süre">
                      {duration(log.durationSeconds)}
                    </td>
                    <td className="n text-[var(--muted)]" data-label="Ne zaman">
                      {trDateTime(log.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {selectedLog && <ManualDetailModal log={selectedLog} onClose={() => setSelectedLog(null)} />}
    </>
  );
}

function sourceText(log: ManualScrapeItem) {
  const keys = Object.keys(log.bySource ?? {});
  if (keys.some((key) => key.startsWith("Tur"))) return `${keys.length} tur`;
  if (log.source === "all" || (keys.length === 0 && !log.source)) return "Bütün kaynaklar";
  return (keys.length ? keys : [log.source]).map((key) => SOURCE_NAMES[key] ?? key).join(", ");
}
