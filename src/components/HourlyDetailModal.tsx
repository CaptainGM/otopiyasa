"use client";

import { useEffect, useState } from "react";
import { CarRow } from "@/components/admin/CarRow";
import { Modal } from "@/components/admin/Modal";
import { Delta, Empty, Figures, fmt, Notice, Seg, Skeleton, SOURCE_NAMES } from "@/components/admin/ui";
import { formatPrice } from "@/lib/utils";

interface Totals {
  scanned: number;
  inserted: number;
  updated: number;
  deleted: number;
}

interface Slot extends Totals {
  _id: string;
  dateStr: string;
  hourRange: string;
  bySource?: Record<string, Totals | undefined>;
}

interface SlotCar {
  _id: string;
  title: string;
  price: number;
  previousPrice?: number;
  diff?: number;
  city?: string;
  mileage?: number;
  sourceSite: string;
  imageUrl?: string;
  listingUrl?: string;
  lastDetailChange?: { summary?: string };
}

interface SlotDetail {
  removedCars: SlotCar[];
  priceChanged: SlotCar[];
  detailsChanged: SlotCar[];
  newCars: SlotCar[];
  summary?: Partial<Totals> & { realNewCount?: number; realRemovedCount?: number; realPriceChangedCount?: number; realDetailsChangedCount?: number };
  diagnostics?: { healthStatus: string; statusLabel: string; explanation: string; successRequests: number; failedRequests: number };
}

type Tab = "summary" | "new" | "price" | "details" | "removed";

const EMPTY_TEXT: Record<Exclude<Tab, "summary">, string> = {
  new: "Bu saatte yeni ilan eklenmedi",
  price: "Bu saatte fiyatı değişen ilan yok",
  details: "Bu saatte açıklaması, kilometresi ya da hasarı değişen ilan yok",
  removed: "Bu saatte yayından kalkan ilan yok",
};

/** Motorun bir saatte yaptığı iş: kaynak dağılımı ve o saatte eklenen, değişen, kaldırılan ilanlar. */
export function HourlyDetailModal({ slot, onClose }: { slot: Slot; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("summary");
  const [data, setData] = useState<SlotDetail | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(`/api/admin/daemon-stats/detail?id=${slot._id}`)
      .then((res) => res.json())
      .then((json) => {
        if (!active) return;
        if (json.success) setData(json);
        else setError(true);
      })
      .catch(() => active && setError(true));
    return () => {
      active = false;
    };
  }, [slot._id]);

  const summary = data?.summary;
  const counts = {
    new: summary?.realNewCount || summary?.inserted || slot.inserted,
    removed: summary?.realRemovedCount || summary?.deleted || slot.deleted,
    price: summary?.realPriceChangedCount ?? data?.priceChanged?.length ?? 0,
    details: summary?.realDetailsChangedCount ?? data?.detailsChanged?.length ?? 0,
  };
  const cars = (tab === "new" ? data?.newCars : tab === "price" ? data?.priceChanged : tab === "details" ? data?.detailsChanged : tab === "removed" ? data?.removedCars : undefined) ?? [];
  const sources = Object.entries(slot.bySource ?? {}).filter((entry): entry is [string, Totals] => !!entry[1] && (entry[1].scanned > 0 || entry[1].updated > 0 || entry[1].inserted > 0 || entry[1].deleted > 0));
  const diagnostics = data?.diagnostics;

  return (
    <Modal
      title={`${slot.hourRange}`}
      note={`${slot.dateStr}, motorun bu saatte yaptığı iş`}
      onClose={onClose}
      toolbar={
        <Seg
          label="Görünüm"
          value={tab}
          onChange={setTab}
          options={[
            { value: "summary", label: "Özet" },
            { value: "new", label: "Yeni", count: counts.new },
            { value: "price", label: "Fiyatı değişen", count: counts.price },
            { value: "details", label: "Bilgisi değişen", count: counts.details },
            { value: "removed", label: "Kaldırılan", count: counts.removed },
          ]}
        />
      }
    >
      {error && <Notice tone="bad">Ayrıntı alınamadı. Pencereyi kapatıp yeniden aç.</Notice>}

      {tab === "summary" && (
        <>
          <Figures
            items={[
              { label: "Yeni eklenen", tone: "ok", value: `+${fmt(counts.new)}` },
              { label: "Arşive giden", tone: "bad", value: `−${fmt(counts.removed)}` },
              { label: "Güncellenen", tone: "warn", value: fmt(summary?.updated ?? slot.updated) },
              { label: "Bakılan", tone: "mute", value: fmt(summary?.scanned ?? slot.scanned) },
            ]}
          />
          {diagnostics && (
            <Notice tone={diagnostics.healthStatus === "warning" ? "warn" : "ok"}>
              <b className="font-semibold">{diagnostics.statusLabel}</b> {diagnostics.explanation}{" "}
              <span className="num whitespace-nowrap">
                {fmt(diagnostics.successRequests)} başarılı{diagnostics.failedRequests > 0 && `, ${fmt(diagnostics.failedRequests)} başarısız`} istek.
              </span>
            </Notice>
          )}
          {sources.length > 0 && (
            <div className="card overflow-x-auto">
              <table className="admin-table stack">
                <thead>
                  <tr>
                    <th>Kaynak</th>
                    <th className="n">Bakılan</th>
                    <th className="n">Yeni</th>
                    <th className="n">Güncellenen</th>
                    <th className="n">Arşive giden</th>
                  </tr>
                </thead>
                <tbody>
                  {sources.map(([key, row]) => (
                    <tr key={key}>
                      <td className="font-semibold">{SOURCE_NAMES[key] ?? key}</td>
                      <td className="n" data-label="Bakılan">
                        {fmt(row.scanned || 0)}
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
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-xs leading-relaxed text-[var(--muted)]">
            Bakılan: motorun o saatte kontrol ettiği bağlantı. Güncellenen: fiyatı, açıklaması, hasarı ya da kilometresi değişen ilan. Arşive giden: kaynağında satıldığı ya
            da kalktığı doğrulanan ilan.
          </p>
        </>
      )}

      {tab !== "summary" && !data && !error && <Skeleton rows={5} height={58} />}
      {tab !== "summary" && data && cars.length === 0 && <Empty icon="list" title={EMPTY_TEXT[tab]} />}
      {tab !== "summary" && cars.length > 0 && (
        <ul className="divide-y divide-[var(--border)]">
          {cars.map((car) => (
            <CarRow
              key={car._id}
              href={tab === "removed" ? `/admin/archive?q=${encodeURIComponent(car.title)}` : `/cars/${car._id}`}
              title={car.title}
              imageUrl={car.imageUrl}
              listingUrl={car.listingUrl}
              meta={
                <>
                  <span className="num text-[var(--text)]">{formatPrice(car.price)}</span>
                  {" · "}
                  {[SOURCE_NAMES[car.sourceSite] ?? car.sourceSite, tab === "details" && car.mileage != null ? `${fmt(car.mileage)} km` : car.city].filter(Boolean).join(" · ")}
                </>
              }
            >
              {tab === "price" && car.previousPrice != null && car.diff != null && (
                <p className="num mt-0.5 text-[13px] text-[var(--muted)]">
                  <span className="line-through">{formatPrice(car.previousPrice)}</span>{" "}
                  <span className={car.diff < 0 ? "text-[var(--cheap)]" : "text-[var(--pricey)]"}>
                    {car.diff < 0 ? "−" : "+"}
                    {formatPrice(Math.abs(car.diff))}
                  </span>
                </p>
              )}
              {tab === "details" && <p className="mt-0.5 text-[13px] text-[var(--warn)]">{car.lastDetailChange?.summary || "Ayrıntısı güncellendi"}</p>}
            </CarRow>
          ))}
        </ul>
      )}
    </Modal>
  );
}
