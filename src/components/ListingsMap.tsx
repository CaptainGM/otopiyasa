"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import type { MapCluster } from "@/lib/map-clusters";
import { distanceKm, prettyDistrict } from "@/lib/map-clusters";
import { Icon } from "@/components/Icon";
import { MapRegionList } from "@/components/MapRegionList";
import { MapVehicleDrawer } from "@/components/MapVehicleDrawer";
import { cityTotals, countSteps, type CityTotal } from "@/lib/map-view";
import { FormattedNumberInput } from "@/components/FormattedNumberInput";
import { VEHICLE_CLASSES } from "@/lib/vehicle-scope";

const ListingsMapInner = dynamic(() => import("@/components/ListingsMapInner"), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse bg-[var(--surface-2)]" role="status" aria-label="Harita yükleniyor" />,
});

interface Options {
  brands: string[];
  cities: string[];
  fuels: string[];
}

const RADIUS_OPTIONS = [10, 25, 50, 100];
const DEFAULT_RADIUS_KM = 25;

export function ListingsMap() {
  const [vehicleClass, setVehicleClass] = useState("");
  const [brand, setBrand] = useState("");
  const [model, setModel] = useState("");
  const [brandModels, setBrandModels] = useState<Record<string, string[]>>({});
  const [city, setCity] = useState("");
  const [fuel, setFuel] = useState("");
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [discountOnly, setDiscountOnly] = useState(false);

  const [clusters, setClusters] = useState<MapCluster[]>([]);
  const [options, setOptions] = useState<Options>({ brands: [], cities: [], fuels: [] });
  const [totalCount, setTotalCount] = useState(0);
  const [unmapped, setUnmapped] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [me, setMe] = useState<{ lat: number; lng: number } | null>(null);
  const [geoState, setGeoState] = useState<"idle" | "asking" | "denied" | "unsupported">("idle");
  const [nearbyOnly, setNearbyOnly] = useState(false);
  const [radiusKm, setRadiusKm] = useState(DEFAULT_RADIUS_KM);

  // Selected cluster for Drawer
  const [selectedCluster, setSelectedCluster] = useState<MapCluster | null>(null);
  const [isWholeCity, setIsWholeCity] = useState(false);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  /** Telefonda süzgeçler kapalı başlar ki harita ilk ekranda görünsün. */
  const [filtersOpen, setFiltersOpen] = useState(false);
  /** Haritada yaklaşılan il; liste de onun ilçelerini gösterir. */
  const [focusCity, setFocusCity] = useState<string | null>(null);

  // Telefonda liste haritanın altında: listeden il seçilince harita ekrana gelsin.
  const mapBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const top = mapBox.current?.getBoundingClientRect().top ?? 0;
    if (focusCity && window.innerWidth < 1024 && top < 60) mapBox.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [focusCity]);

  const filterParams = useCallback(() => {
    const params = new URLSearchParams();
    if (vehicleClass) params.set("vehicleClass", vehicleClass);
    if (brand) params.set("brand", brand);
    if (brand && model) params.set("model", model);
    if (city) params.set("city", city);
    if (fuel) params.set("fuel", fuel);
    if (minPrice) params.set("minPrice", minPrice);
    if (maxPrice) params.set("maxPrice", maxPrice);
    if (discountOnly) params.set("discountOnly", "true");
    return params;
  }, [vehicleClass, brand, model, city, fuel, minPrice, maxPrice, discountOnly]);

  // Model listesi ana sayfadaki filtreyle aynı kaynaktan (marka seçilince dolar).
  useEffect(() => {
    const params = new URLSearchParams({ families: "1" });
    if (vehicleClass) params.set("vehicleClass", vehicleClass);
    fetch(`/api/filters/brand-models?${params}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => (data?.brandFamilies || data?.brandModels) && setBrandModels(data.brandFamilies || data.brandModels))
      .catch(() => {});
  }, [vehicleClass]);

  const requestId = useRef(0);
  useEffect(() => {
    const id = ++requestId.current;
    const timer = setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const res = await fetch(`/api/map?${filterParams()}`);
        if (!res.ok) throw new Error("İstek başarısız");
        const data = await res.json();
        if (id !== requestId.current) return;
        setClusters(data.clusters || []);
        setTotalCount(data.total || 0);
        setUnmapped(data.unmapped || 0);
        if (data.options) setOptions(data.options);
      } catch {
        if (id === requestId.current) setError("Harita verisi alınamadı.");
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [filterParams]);

  function askLocation() {
    if (!("geolocation" in navigator)) {
      setGeoState("unsupported");
      return;
    }
    setGeoState("asking");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setMe({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setGeoState("idle");
        setNearbyOnly(true);
        setFocusCity(null);
      },
      () => setGeoState("denied"),
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 5 * 60 * 1000 }
    );
  }

  const openDrawer = useCallback((cluster: MapCluster, wholeCity: boolean) => {
    setSelectedCluster(cluster);
    setIsWholeCity(wholeCity);
    setIsDrawerOpen(true);
  }, []);
  const openDistrict = useCallback((cluster: MapCluster) => openDrawer(cluster, false), [openDrawer]);
  const openCity = useCallback(
    (total: CityTotal) =>
      openDrawer({ key: `${total.city}|`, city: total.city, district: "", districtLabel: "", lat: 0, lng: 0, count: total.count, minPrice: total.minPrice, level: "province" }, true),
    [openDrawer]
  );

  function clearFilters() {
    setVehicleClass("");
    setBrand("");
    setModel("");
    setCity("");
    setFuel("");
    setMinPrice("");
    setMaxPrice("");
    setDiscountOnly(false);
    setFocusCity(null);
  }

  const hasActiveFilters = Boolean(vehicleClass || brand || model || city || fuel || minPrice || maxPrice || discountOnly);

  const withDistance = useMemo<(MapCluster & { distance: number | null })[]>(
    () =>
      me
        ? clusters.map((c) => ({ ...c, distance: distanceKm(me, c) })).sort((x, y) => x.distance - y.distance)
        : clusters.map((c) => ({ ...c, distance: null })),
    [clusters, me]
  );

  const visible = useMemo(
    () => (nearbyOnly && me ? withDistance.filter((c) => c.level === "district" && (c.distance ?? Infinity) <= radiusKm) : withDistance),
    [me, nearbyOnly, radiusKm, withDistance]
  );
  const totals = useMemo(() => cityTotals(visible), [visible]);
  const nearby = useMemo(() => (nearbyOnly && me ? { ...me, radiusKm } : null), [me, nearbyOnly, radiusKm]);
  const steps = useMemo(() => countSteps(totals.map((t) => t.count)), [totals]);

  const shownCount = visible.reduce((sum, c) => sum + c.count, 0);
  const displayCount = nearbyOnly ? shownCount : totalCount;

  const hiddenApprox =
    nearbyOnly && me
      ? withDistance
          .filter((c) => c.level === "province" && (c.distance ?? Infinity) <= radiusKm)
          .reduce((sum, c) => sum + c.count, 0)
      : 0;

  const nearest = me && withDistance.length > 0 ? withDistance[0] : null;

  const select = "select w-full text-sm";

  return (
    <div className="space-y-4">
      <div className="card p-4 sm:p-5">
        <button
          type="button"
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen((v) => !v)}
          className="flex w-full items-center justify-between text-sm font-semibold text-[var(--text)] sm:hidden"
        >
          <span className="flex items-center gap-2">
            <Icon name="sliders" size={16} />
            Süzgeçler
            {hasActiveFilters && <span className="h-2 w-2 rounded-full bg-[var(--accent)]" role="img" aria-label="açık süzgeç var" />}
          </span>
          <Icon name="chevronDown" size={16} className={`transition ${filtersOpen ? "rotate-180" : ""}`} />
        </button>
        <div className={`grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-7 ${filtersOpen ? "max-sm:mt-4" : "max-sm:hidden"}`}>
          <Field label="Araç tipi">
            <select
              className={select}
              value={vehicleClass}
              onChange={(e) => {
                setVehicleClass(e.target.value);
                setBrand("");
                setModel("");
                setCity("");
                setFuel("");
              }}
            >
              <option value="">Hepsi</option>
              {VEHICLE_CLASSES.map((item) => (
                <option key={item.value} value={item.value}>{item.label}</option>
              ))}
            </select>
          </Field>
          <Field label="Marka">
            <select
              className={select}
              value={brand}
              onChange={(e) => {
                setBrand(e.target.value);
                setModel("");
              }}
            >
              <option value="">Hepsi</option>
              {options.brands.map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
          </Field>
          <Field label="Model">
            <select className={select} value={model} disabled={!brand || !brandModels[brand]?.length} onChange={(e) => setModel(e.target.value)}>
              <option value="">{brand ? "Hepsi" : "Önce marka"}</option>
              {(brandModels[brand] || []).map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </Field>
          <Field label="Şehir">
            <select
              className={select}
              value={city}
              onChange={(e) => {
                setCity(e.target.value);
                setFocusCity(e.target.value || null);
              }}
            >
              <option value="">Hepsi</option>
              {options.cities.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </Field>
          <Field label="Yakıt">
            <select className={select} value={fuel} onChange={(e) => setFuel(e.target.value)}>
              <option value="">Hepsi</option>
              {options.fuels.map((f) => (
                <option key={f} value={f}>{f}</option>
              ))}
            </select>
          </Field>
          <Field label="En az fiyat">
            <FormattedNumberInput className="input w-full text-sm" placeholder="0 ₺" value={minPrice} onChange={(raw) => setMinPrice(raw)} />
          </Field>
          <Field label="En çok fiyat">
            <FormattedNumberInput className="input w-full text-sm" placeholder="Sınırsız" value={maxPrice} onChange={(raw) => setMaxPrice(raw)} />
          </Field>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-4">
          <Toggle on={discountOnly} onClick={() => setDiscountOnly(!discountOnly)}>
            Fiyatı düşenler
          </Toggle>
          {!me ? (
            <button type="button" onClick={askLocation} disabled={geoState === "asking"} className="btn btn-secondary btn-sm">
              <Icon name="pin" size={15} />
              {geoState === "asking" ? "Konum alınıyor…" : "Yakınımdakiler"}
            </button>
          ) : (
            <>
              <Toggle on={nearbyOnly} onClick={() => setNearbyOnly(!nearbyOnly)}>
                Yalnız yakınımdakiler
              </Toggle>
              {nearbyOnly && (
                <div className="seg" role="group" aria-label="Arama uzaklığı">
                  {RADIUS_OPTIONS.map((km) => (
                    <button key={km} type="button" aria-pressed={km === radiusKm} onClick={() => setRadiusKm(km)}>
                      {km} km
                    </button>
                  ))}
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  setMe(null);
                  setNearbyOnly(false);
                }}
                className="btn btn-ghost btn-sm"
              >
                Konumu unut
              </button>
            </>
          )}
          {hasActiveFilters && (
            <button type="button" onClick={clearFilters} className="btn btn-ghost btn-sm">
              Süzgeçleri temizle
            </button>
          )}
          <p className="text-[13px] text-[var(--muted)] sm:ml-auto" role="status">
            {loading ? (
              "Güncelleniyor…"
            ) : (
              <>
                <strong className="num text-[var(--text)]">{displayCount.toLocaleString("tr-TR")}</strong> {nearbyOnly ? "yakındaki ilan" : "ilan"}
                {!nearbyOnly && unmapped > 0 && `, ${unmapped.toLocaleString("tr-TR")} tanesinin şehri bilinmiyor`}
              </>
            )}
          </p>
        </div>

        {(geoState === "denied" || geoState === "unsupported") && (
          <p className="mt-3 text-[13px] text-[var(--warn)]">
            {geoState === "denied" ? "Konum izni verilmedi. Tarayıcının site ayarlarından açabilirsin." : "Tarayıcın konum özelliğini desteklemiyor."}
          </p>
        )}
        {me && nearbyOnly && (
          <p className="mt-3 text-[13px] text-[var(--muted)]">
            Konumun yalnız bu ekranda kullanılır, kaydedilmez.
            {nearest?.distance != null &&
              ` En yakın ilan bölgesi ${nearest.city}${nearest.district ? ` ${prettyDistrict(nearest.district)}` : ""}, ${nearest.distance.toFixed(0)} km.`}
            {hiddenApprox > 0 && ` İlçesi yazılmamış ${hiddenApprox.toLocaleString("tr-TR")} ilanın uzaklığı bilinmediği için gösterilmiyor.`}
          </p>
        )}
        {error && <p className="mt-3 text-[13px] text-[var(--pricey)]">{error}</p>}
      </div>

      <div className="grid gap-4 lg:h-[min(38rem,calc(100dvh-9rem))] lg:min-h-[30rem] lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div ref={mapBox} className="relative h-[46dvh] scroll-mt-32 min-h-[300px] overflow-hidden rounded-2xl border border-[var(--border)] lg:h-auto">
          <ListingsMapInner
            clusters={visible}
            totals={totals}
            steps={steps}
            focusCity={focusCity}
            onFocusCity={setFocusCity}
            me={me}
            nearby={nearby}
            selectedKey={selectedCluster?.key || null}
            onSelectCluster={openDistrict}
          />
        </div>
        <MapRegionList
          clusters={visible}
          totals={totals}
          focusCity={focusCity}
          selectedKey={selectedCluster?.key || null}
          onFocusCity={setFocusCity}
          onOpenDistrict={openDistrict}
          onOpenCity={openCity}
        />
      </div>

      <MapVehicleDrawer
        cluster={selectedCluster}
        isOpen={isDrawerOpen}
        onClose={() => {
          setIsDrawerOpen(false);
          setSelectedCluster(null);
        }}
        filterQuery={filterParams().toString()}
        isWholeCity={isWholeCity}
        nearby={nearby}
      />
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 block text-[13px] text-[var(--muted)]">{label}</span>
      {children}
    </label>
  );
}

function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} data-tone="warn" className={`btn btn-sm ${on ? "btn-tone" : "btn-secondary"}`}>
      {on && <Icon name="check" size={14} />}
      {children}
    </button>
  );
}
