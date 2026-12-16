"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { formatNumber, formatPrice } from "@/lib/utils";
import { CAR_PLACEHOLDER_SRC } from "@/components/CarThumb";
import { FallbackImage } from "@/components/FallbackImage";
import { CARD_IMAGE_SIZE } from "@/lib/image-url";
import { Icon } from "@/components/Icon";
import type { MapCluster } from "@/lib/map-clusters";
import { prettyDistrict } from "@/lib/map-clusters";

export interface DrawerCar {
  _id: string;
  title: string;
  brand: string;
  model?: string;
  year: number;
  price: number;
  mileage: number;
  city: string;
  address?: string;
  imageUrl: string;
  sourceSite: string;
  fuelType: string;
  transmission: string;
  hasDropped?: boolean;
  dropAmount?: number;
}

interface MapVehicleDrawerProps {
  cluster: MapCluster | null;
  isOpen: boolean;
  onClose: () => void;
  filterQuery: string;
  isWholeCity?: boolean;
  nearby?: { lat: number; lng: number; radiusKm: number } | null;
}

const known = (value?: string) => (value && value !== "Bilinmiyor" ? value : "");

export function MapVehicleDrawer({
  cluster,
  isOpen,
  onClose,
  filterQuery,
  isWholeCity = false,
  nearby,
}: MapVehicleDrawerProps) {
  const [cars, setCars] = useState<DrawerCar[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [sort, setSort] = useState<"price_asc" | "price_desc" | "year_desc" | "mileage_asc">("price_asc");
  const [search, setSearch] = useState("");

  const [attempt, setAttempt] = useState(0);

  const clusterKey = cluster?.key || "";

  useEffect(() => {
    if (!clusterKey || !isOpen) return;

    let cancelled = false;
    setLoading(true);
    setError(false);
    setSearch("");

    const params = new URLSearchParams(filterQuery);
    params.set("key", clusterKey);
    params.set("sort", sort);
    if (isWholeCity) params.set("scope", "city");
    if (nearby) {
      params.set("near", `${nearby.lat},${nearby.lng}`);
      params.set("radiusKm", String(nearby.radiusKm));
    }

    fetch(`/api/map/cars?${params.toString()}`)
      .then((res) => {
        if (!res.ok) throw new Error("İlanlar alınamadı");
        return res.json();
      })
      .then((data) => {
        if (cancelled) return;
        setCars(data.items || []);
      })
      .catch(() => {
        if (cancelled) return;
        setError(true);
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [clusterKey, isOpen, sort, filterQuery, isWholeCity, nearby, attempt]);

  const filteredCars = useMemo(() => {
    if (!cars) return [];
    if (!search.trim()) return cars;
    const fold = (text: string) => text.toLocaleLowerCase("tr-TR");
    const q = fold(search.trim());
    return cars.filter(
      (c) =>
        fold(c.title).includes(q) ||
        fold(c.brand).includes(q) ||
        (c.model && fold(c.model).includes(q)) ||
        fold(c.fuelType).includes(q) ||
        fold(c.transmission).includes(q)
    );
  }, [cars, search]);

  if (!isOpen || !cluster) return null;

  const title = cluster.district ? `${prettyDistrict(cluster.district)}, ${cluster.city}` : isWholeCity ? cluster.city : `${cluster.city}, ilçesi belirtilmemiş`;

  return (
    <aside
      className="fixed inset-y-0 right-0 z-[1000] flex w-full flex-col border-l border-[var(--border-strong)] bg-[var(--bg-soft)] shadow-2xl sm:w-[440px] lg:w-[480px]"
      aria-label="Bölgedeki ilanlar"
    >
      <div className="space-y-4 border-b border-[var(--border)] p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-[var(--text)]">{title}</h2>
            <p className="mt-0.5 text-[13px] text-[var(--muted)]">
              <span className="num text-[var(--text)]">{formatNumber(cluster.count)}</span> ilan
              {cluster.minPrice > 0 && (
                <>
                  , en düşük <span className="num text-[var(--text)]">{formatPrice(cluster.minPrice)}</span>
                </>
              )}
            </p>
          </div>
          <button type="button" onClick={onClose} className="icon-btn shrink-0" aria-label="Kapat">
            <Icon name="close" size={18} />
          </button>
        </div>

        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_11rem]">
          <label className="relative block">
            <Icon name="search" size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
            <input
              type="search"
              aria-label="Bu bölgede ara"
              placeholder="Bu bölgede ara, ör. Clio"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="input w-full !pl-9 text-sm"
            />
          </label>
          <select aria-label="Sıralama" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="select w-full text-sm">
            <option value="price_asc">Önce ucuz</option>
            <option value="price_desc">Önce pahalı</option>
            <option value="year_desc">Önce yeni model</option>
            <option value="mileage_asc">Önce az kilometre</option>
          </select>
        </div>
      </div>

      <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
        {loading ? (
          Array.from({ length: 6 }, (_, i) => <div key={i} className="h-[6.5rem] animate-pulse rounded-xl bg-[var(--surface-2)]" />)
        ) : error ? (
          <div className="py-14 text-center text-sm text-[var(--muted)]" role="alert">
            <p>İlanlar yüklenemedi.</p>
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className="btn btn-secondary btn-sm mt-3">
              Tekrar dene
            </button>
          </div>
        ) : filteredCars.length === 0 ? (
          <p className="py-14 text-center text-sm text-[var(--muted)]">{search ? `"${search}" için bu bölgede ilan yok.` : "Bu bölgede ilan yok."}</p>
        ) : (
          filteredCars.map((car) => (
            <Link
              key={car._id}
              href={`/cars/${car._id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex gap-3.5 rounded-xl border border-[var(--border)] bg-[var(--card)] p-2.5 transition hover:border-[var(--border-strong)] hover:bg-[var(--card-hover)]"
            >
              <div className="relative h-[5.5rem] w-32 shrink-0 overflow-hidden rounded-lg bg-[var(--surface-2)]">
                <FallbackImage
                  src={car.imageUrl}
                  alt=""
                  preferSize={CARD_IMAGE_SIZE}
                  className="h-full w-full object-cover"
                  fallback={<img src={CAR_PLACEHOLDER_SRC} alt="" className="h-full w-full object-cover opacity-60" />}
                />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-[13px] font-semibold leading-snug text-[var(--text)] [overflow-wrap:anywhere]">{car.title}</h3>
                <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
                  {[car.year, `${formatNumber(car.mileage)} km`, known(car.fuelType), known(car.transmission), car.address].filter(Boolean).join(" · ")}
                </p>
                <p className="mt-1.5 flex flex-wrap items-baseline gap-x-2">
                  <span className="num text-[15px] font-semibold text-[var(--text)]">{formatPrice(car.price)}</span>
                  {car.hasDropped && !!car.dropAmount && <span className="num text-xs text-[var(--cheap)]">{formatPrice(car.dropAmount)} düştü</span>}
                </p>
              </div>
            </Link>
          ))
        )}
      </div>

      <p className="border-t border-[var(--border)] px-4 py-2.5 text-center text-xs text-[var(--muted)]">İlan yeni sekmede açılır, haritadaki yerin kaybolmaz.</p>
    </aside>
  );
}
