"use client";

import { useEffect, useMemo, useState } from "react";
import { CarRow } from "@/components/admin/CarRow";
import { Modal } from "@/components/admin/Modal";
import { Delta, Empty, Figures, fmt, Notice, openRow, Pager, plain, Pill, SearchBox, Seg, Skeleton, SOURCE_NAMES, trDateTime, type Tone } from "@/components/admin/ui";
import { formatPrice } from "@/lib/utils";

type CarAction = "inserted" | "updated" | "deleted";

interface ScrapedCar {
  _id?: string;
  brand: string;
  model: string;
  year: number;
  price: number;
  source: string;
  title?: string;
  imageUrl?: string;
  listingUrl?: string;
  reason?: string;
  round?: string;
  status?: string;
  action?: CarAction;
  changes?: string[];
  specs?: string;
  damageSummary?: string;
}

interface RoundStats {
  fetched?: number;
  saved?: number;
  scanned?: number;
  inserted?: number;
  updated?: number;
  deleted?: number;
  items?: ScrapedCar[];
}

export interface ManualScrapeItem {
  _id: string;
  actor: string;
  source: string;
  label: string;
  scanned: number;
  inserted: number;
  updated: number;
  deleted: number;
  durationSeconds: number;
  status: "success" | "partial" | "error";
  message?: string;
  bySource?: Record<string, RoundStats>;
  sampleVehicles?: ScrapedCar[];
  createdAt: string;
}

const ACTION: Record<CarAction, { label: string; tone: Tone }> = {
  inserted: { label: "Yeni", tone: "ok" },
  updated: { label: "Güncellendi", tone: "warn" },
  deleted: { label: "Arşive gitti", tone: "bad" },
};
const STATUS: Record<ManualScrapeItem["status"], { label: string; tone: Tone }> = {
  success: { label: "Tamamlandı", tone: "ok" },
  partial: { label: "Yarım kaldı", tone: "warn" },
  error: { label: "Hata", tone: "bad" },
};
const PER_PAGE = 24;

/** Bir elle taramanın ayrıntısı: sonuç, kaynak ya da tur dökümü ve işlenen araçlar. */
export function ManualDetailModal({ log, onClose }: { log: ManualScrapeItem; onClose: () => void }) {
  const [view, setView] = useState<"summary" | "cars">("summary");
  const [vehicles, setVehicles] = useState<ScrapedCar[] | null>(null);
  const [action, setAction] = useState<CarAction | "all">("all");
  const [round, setRound] = useState<string | null>(null);
  const [onlyDead, setOnlyDead] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  // Tarama listesi araçları taşımaz; pencere açılınca ayrı uçtan gelir.
  useEffect(() => {
    let active = true;
    fetch(`/api/admin/manual-scrapes/${log._id}/vehicles`)
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((data) => active && setVehicles(data.vehicles?.length ? data.vehicles : (log.sampleVehicles ?? [])))
      .catch(() => active && setVehicles(log.sampleVehicles ?? []));
    return () => {
      active = false;
    };
  }, [log._id, log.sampleVehicles]);

  const actionOf = (car: ScrapedCar): CarAction => {
    if (car.action) return car.action;
    if (car.status === "removed" || car.reason) return "deleted";
    if (/zenginleştir|güncelle/i.test(log.label || "") || (log.updated > 0 && log.inserted === 0)) return "updated";
    return log.deleted > 0 && log.inserted === 0 && log.updated === 0 ? "deleted" : "inserted";
  };

  const parts = useMemo(() => Object.entries(log.bySource ?? {}).sort(([a], [b]) => a.localeCompare(b, "tr", { numeric: true })), [log.bySource]);
  const rounds = parts.some(([key]) => key.startsWith("Tur"));
  const deadOf = (stats: RoundStats) => stats.deleted ?? (rounds ? (stats.fetched ?? 0) : 0);
  const shownParts = onlyDead ? parts.filter(([, stats]) => deadOf(stats) > 0) : parts;

  const pool = (round ? (log.bySource?.[round]?.items?.length ? log.bySource[round].items! : vehicles?.filter((car) => (car.round || "Tur #1") === round)) : vehicles) ?? [];
  const q = search.trim().toLowerCase();
  const list = pool.filter((car) => (action === "all" || actionOf(car) === action) && (!q || `${car.brand} ${car.model} ${car.title ?? ""}`.toLowerCase().includes(q)));
  const pages = Math.max(1, Math.ceil(list.length / PER_PAGE));
  const current = Math.min(page, pages);
  const count = (key: CarAction) => pool.filter((car) => actionOf(car) === key).length;
  const status = STATUS[log.status] ?? STATUS.error;

  return (
    <Modal
      title={plain(log.label) || "Elle tarama"}
      note={`${trDateTime(log.createdAt)}, ${plain(log.actor)}`}
      onClose={onClose}
      toolbar={
        <Seg
          label="Görünüm"
          value={view}
          onChange={setView}
          options={[
            { value: "summary", label: "Özet" },
            { value: "cars", label: "İşlenen araçlar", count: vehicles?.length },
          ]}
        />
      }
    >
      {view === "summary" ? (
        <>
          <Figures
            items={[
              { label: "Yeni eklenen", tone: "ok", value: `+${fmt(log.inserted)}` },
              { label: "Arşive giden", tone: "bad", value: `−${fmt(log.deleted)}` },
              { label: log.deleted > 0 ? "Yayında çıkan" : "Güncellenen", tone: "warn", value: fmt(log.updated) },
              {
                label: "Bakılan",
                tone: "mute",
                value: fmt(log.scanned),
                note: log.durationSeconds > 0 ? `${fmt(Math.round(log.durationSeconds))} sn, saniyede ${(log.scanned / log.durationSeconds).toLocaleString("tr-TR", { maximumFractionDigits: 1 })}` : undefined,
              },
            ]}
          />
          <Notice tone={status.tone}>
            <b className="font-semibold">{status.label}.</b> {log.message && plain(log.message)}
          </Notice>
          {parts.length > 0 && (
            <div className="card overflow-hidden">
              {rounds && (
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <p className="text-[13px] text-[var(--muted)]">{fmt(parts.length)} tur. Tura dokununca araçları açılır.</p>
                  <Seg
                    label="Turlar"
                    value={onlyDead ? "dead" : "all"}
                    onChange={(value) => setOnlyDead(value === "dead")}
                    options={[
                      { value: "all", label: "Tümü" },
                      { value: "dead", label: "Arşive giden olan", count: parts.filter(([, stats]) => deadOf(stats) > 0).length },
                    ]}
                  />
                </div>
              )}
              <div className="max-h-96 overflow-auto">
                <table className="admin-table stack">
                  <thead>
                    <tr>
                      <th>{rounds ? "Tur" : "Kaynak"}</th>
                      <th className="n">Bakılan</th>
                      <th className="n">Yeni</th>
                      <th className="n">{rounds ? "Yayında" : "Güncellenen"}</th>
                      <th className="n">Arşive giden</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shownParts.map(([key, stats]) => {
                      const kept = stats.updated ?? (rounds ? (stats.saved ?? 0) : 0);
                      return (
                        <tr
                          key={key}
                          {...(rounds &&
                            openRow(() => {
                              setRound(key);
                              setAction("all");
                              setPage(1);
                              setView("cars");
                            }))}
                        >
                          <td className="font-semibold">{SOURCE_NAMES[key] ?? key}</td>
                          <td className="n" data-label="Bakılan">
                            {fmt(stats.scanned ?? (rounds ? deadOf(stats) + kept : (stats.fetched ?? 0)))}
                          </td>
                          <td className="n" data-label="Yeni">
                            <Delta added={stats.inserted ?? (rounds ? 0 : (stats.saved ?? 0))} />
                          </td>
                          <td className="n" data-label={rounds ? "Yayında" : "Güncellenen"}>
                            {rounds ? fmt(kept) : <Delta updated={kept} />}
                          </td>
                          <td className="n" data-label="Arşive giden">
                            <Delta removed={deadOf(stats)} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Seg
              label="Araçlar"
              value={action}
              onChange={(value) => {
                setAction(value);
                setPage(1);
              }}
              options={[
                { value: "all", label: "Tümü", count: pool.length },
                { value: "inserted", label: "Yeni", count: count("inserted") },
                { value: "updated", label: "Güncellenen", count: count("updated") },
                { value: "deleted", label: "Arşive giden", count: count("deleted") },
              ]}
            />
            <SearchBox
              value={search}
              placeholder="Marka, model ara"
              onChange={(value) => {
                setSearch(value);
                setPage(1);
              }}
            />
          </div>
          {round && (
            <Notice tone="info" icon="layers" onClose={() => setRound(null)}>
              Yalnız <b className="font-semibold">{round}</b> gösteriliyor.
            </Notice>
          )}
          {!vehicles ? (
            <Skeleton rows={5} height={58} />
          ) : list.length === 0 ? (
            <Empty icon="car" title={pool.length === 0 ? "Bu kayıtta araç listesi yok" : "Süzgece uyan araç yok"} />
          ) : (
            <div className="card overflow-hidden">
              <ul className="divide-y divide-[var(--border)] px-4 py-3 sm:px-5">
                {list.slice((current - 1) * PER_PAGE, current * PER_PAGE).map((car, index) => {
                  const meta = ACTION[actionOf(car)];
                  return (
                    <CarRow
                      key={car._id ?? `${car.listingUrl}-${index}`}
                      href={car._id ? `/cars/${car._id}` : undefined}
                      title={car.title || `${car.brand} ${car.model}`}
                      imageUrl={car.imageUrl}
                      listingUrl={car.listingUrl}
                      meta={[car.year > 0 && String(car.year), car.price > 0 && formatPrice(car.price), SOURCE_NAMES[car.source] ?? car.source].filter(Boolean).join(" · ")}
                    >
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-[var(--muted)]">
                        <Pill tone={meta.tone}>{meta.label}</Pill>
                        <span>{plain([car.reason, ...(car.changes ?? [])].filter(Boolean).join(", ") || car.specs || "")}</span>
                      </div>
                    </CarRow>
                  );
                })}
              </ul>
              {pages > 1 && <Pager page={current} pages={pages} onGo={setPage} summary={`${fmt(list.length)} araç`} />}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
