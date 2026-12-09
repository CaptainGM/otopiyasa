"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CarCard } from "@/components/CarCard";
import { CarCardSkeleton } from "@/components/CarCardSkeleton";
import type { CarListItem } from "@/types";

/**
 * İlan sayfasının benzer ilan kartları. Eskiden ilk 24 kart sunucuda çiziliyordu: sayfanın görünen işaretlemesinin %72'si
 * (147/203 KB) bu bölümdü ve aynı kartlar RSC verisi olarak bir kez daha gönderiliyordu. Gerçek ilan görüntülemelerinin %86'sı
 * ilanın ilk açılışı olduğu için (önbellek yardım etmez) bu çizim Render'ın 0,1 çekirdeğinde her seferinde ödeniyordu.
 * Artık bölüm ekrana 800 px kala ilk sayfa /api/cars/[id]/similar'dan (CDN'de 10 dk) istenir; devamı "Daha fazlasını gör".
 */
export function SimilarListings({ carId, total, pageSize }: { carId: string; total: number; pageSize: number }) {
  const [items, setItems] = useState<CarListItem[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(0);
  const [known, setKnown] = useState(total);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const [started, setStarted] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const inflight = useRef(false);

  const load = useCallback(async () => {
    if (inflight.current || nextOffset == null) return;
    inflight.current = true;
    setState("loading");
    try {
      const res = await fetch(`/api/cars/${encodeURIComponent(carId)}/similar?offset=${nextOffset}&limit=${pageSize}`);
      const data = (await res.json().catch(() => null)) as { items?: CarListItem[]; total?: number; nextOffset?: number | null } | null;
      if (!res.ok || !data?.items) throw new Error("yüklenemedi");
      const page = data.items;
      setItems((prev) => {
        const seen = new Set(prev.map((car) => car._id));
        return [...prev, ...page.filter((car) => !seen.has(car._id))];
      });
      setNextOffset(data.nextOffset ?? null);
      if (typeof data.total === "number") setKnown(data.total);
      setState("idle");
    } catch {
      setState("error");
    } finally {
      inflight.current = false;
    }
  }, [carId, nextOffset, pageSize]);

  useEffect(() => {
    if (started) return;
    const el = gridRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setStarted(true);
      void load();
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        setStarted(true);
        void load();
      },
      { rootMargin: "800px 0px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [started, load]);

  const remaining = Math.max(0, known - items.length);
  const showSkeleton = items.length === 0 && state !== "error";
  const showButton = state === "error" || (items.length > 0 && nextOffset != null && remaining > 0);

  return (
    <div ref={gridRef} className="listing-grid" aria-busy={state === "loading"}>
      {items.map((car) => (
        <CarCard key={car._id} car={car} />
      ))}
      {showSkeleton && Array.from({ length: Math.min(known, 4) }, (_, i) => <CarCardSkeleton key={`iskelet-${i}`} />)}
      {showButton && (
        <div className="col-span-full flex flex-col items-center gap-2 pt-2">
          {state === "error" && (
            <p role="alert" className="text-sm text-rose-300">
              Benzer ilanlar yüklenemedi.
            </p>
          )}
          <button type="button" onClick={() => void load()} disabled={state === "loading"} className="btn btn-secondary text-sm disabled:opacity-60">
            {state === "loading" ? "Yükleniyor…" : state === "error" ? "Tekrar dene" : `Daha fazlasını gör (${remaining.toLocaleString("tr-TR")} ilan daha)`}
          </button>
        </div>
      )}
    </div>
  );
}
