"use client";

import { useState } from "react";
import { CarCard } from "@/components/CarCard";
import type { CarListItem } from "@/types";

/**
 * İlan sayfasındaki benzer ilanların devamı. Sunucu ilk kartları HTML'de verir; bu bileşen aynı ızgaranın içinde durur
 * (eklenen kartlar ızgaranın çocukları olur, iki ızgara arasında yarım satır boşluk kalmaz) ve düğmeye her basışta
 * sonraki sayfayı ekler. Eskiden yalnızca 12 kart vardı, kullanıcı aynı modelin geri kalan emsallerini göremiyordu.
 */
export function SimilarListingsMore({
  carId,
  shownIds,
  total,
  pageSize,
}: {
  carId: string;
  /** Sunucunun zaten gösterdiği ilanlar (sıra tazelenmişse aynı ilan iki kez eklenmesin). */
  shownIds: string[];
  total: number;
  pageSize: number;
}) {
  const [items, setItems] = useState<CarListItem[]>([]);
  const [offset, setOffset] = useState(shownIds.length);
  const [known, setKnown] = useState(total);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const [done, setDone] = useState(false);

  const remaining = Math.max(0, known - shownIds.length - items.length);

  async function loadMore() {
    setState("loading");
    try {
      const res = await fetch(`/api/cars/${encodeURIComponent(carId)}/similar?offset=${offset}&limit=${pageSize}`);
      const data = (await res.json().catch(() => null)) as { items?: CarListItem[]; total?: number; nextOffset?: number | null } | null;
      if (!res.ok || !data?.items) throw new Error("yüklenemedi");
      const seen = new Set([...shownIds, ...items.map((car) => car._id)]);
      const fresh = data.items.filter((car) => !seen.has(car._id));
      setItems((prev) => [...prev, ...fresh]);
      setOffset((prev) => prev + pageSize);
      if (typeof data.total === "number") setKnown(data.total);
      if (data.nextOffset == null) setDone(true);
      setState("idle");
    } catch {
      setState("error");
    }
  }

  return (
    <>
      {items.map((car) => (
        <CarCard key={car._id} car={car} />
      ))}
      {!done && remaining > 0 && (
        <div className="col-span-full flex flex-col items-center gap-2 pt-2">
          {state === "error" && (
            <p role="alert" className="text-sm text-rose-300">
              Benzer ilanlar yüklenemedi.
            </p>
          )}
          <button type="button" onClick={() => void loadMore()} disabled={state === "loading"} className="btn btn-secondary text-sm disabled:opacity-60">
            {state === "loading" ? "Yükleniyor…" : state === "error" ? "Tekrar dene" : `Daha fazlasını gör (${remaining.toLocaleString("tr-TR")} ilan daha)`}
          </button>
        </div>
      )}
    </>
  );
}
