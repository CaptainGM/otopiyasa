"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { divIcon, latLngBounds, point, type LatLngBoundsExpression } from "leaflet";
import { createPortal } from "react-dom";
import { Circle, MapContainer, Marker, Polygon, TileLayer, useMap, useMapEvents } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import { Icon } from "@/components/Icon";
import { prettyDistrict, type MapCluster } from "@/lib/map-clusters";
import { bubbleNames, mergeBubbles, pickLabels, PROVINCES, stepOf, TURKEY_BOUNDS, type Bubble, type CityTotal, type Province } from "@/lib/map-view";
import { formatPrice } from "@/lib/utils";

export interface NearbyFilter {
  lat: number;
  lng: number;
  radiusKm: number;
}

export interface ListingsMapInnerProps {
  clusters: MapCluster[];
  totals: CityTotal[];
  /** İl renklerinin eşikleri (countSteps). */
  steps: number[];
  /** Yaklaşılan il; yoksa bütün Türkiye görünür. */
  focusCity: string | null;
  onFocusCity: (city: string | null) => void;
  me: { lat: number; lng: number } | null;
  nearby?: NearbyFilter | null;
  selectedKey: string | null;
  onSelectCluster: (cluster: MapCluster) => void;
}

/** Bu yakınlıktan sonra sokak haritası ve ilçeler görünür; altında yalnız renkli iller çizilir (karo indirilmez). */
const DETAIL_ZOOM = 8;
/** Telefonda Türkiye küçük sığar; iller bu yakınlığın altında adsız çizilir, adlar alttaki listede okunur. */
const LABEL_ZOOM = 5;
const FIT = { padding: [12, 12] as [number, number] };

const fmt = (n: number) => n.toLocaleString("tr-TR");
const districtName = (c: MapCluster) => (c.district ? c.districtLabel || prettyDistrict(c.district) : "İlçesi belirtilmemiş");

function shortPrice(price: number) {
  if (price >= 1_000_000) return `${(price / 1_000_000).toLocaleString("tr-TR", { maximumFractionDigits: 1 })} mn ₺`;
  if (price >= 1_000) return `${Math.round(price / 1_000)} bin ₺`;
  return `${fmt(price)} ₺`;
}

const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch] as string);
const icon = (html: string) => divIcon({ className: "map-mark", html, iconSize: [0, 0], iconAnchor: [0, 0] });

function useZoom() {
  const map = useMap();
  const [zoom, setZoom] = useState(map.getZoom());
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) });
  return zoom;
}

/**
 * Kutunun boyu değişince (telefon döndürme, pencere) harita yeniden ölçülür. En uzak yakınlık Türkiye'nin kutuya sığdığı
 * yakınlıktır: harita boşlukta küçücük kalmaz, komşu ülkelere kaymaz. Türkiye görünümündeyse yeni boya yeniden sığdırılır.
 */
function WatchSize() {
  const map = useMap();
  useEffect(() => {
    const fit = () => {
      const atCountry = map.getZoom() <= map.getMinZoom() + 0.3;
      map.invalidateSize({ animate: false });
      map.setMinZoom(3);
      map.setMinZoom(map.getBoundsZoom(TURKEY_BOUNDS, false, point(24, 24)));
      if (atCountry) map.fitBounds(TURKEY_BOUNDS, { ...FIT, animate: false });
    };
    map.attributionControl.setPrefix(false);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);
  return null;
}

/** Seçilen ile ya da konuma yaklaşır. İl açıkken iyice uzaklaşılırsa seçim kalkar ve bütün Türkiye'ye dönülür. */
function Camera({ focusCity, onFocusCity, me }: Pick<ListingsMapInnerProps, "focusCity" | "onFocusCity" | "me">) {
  const map = useMap();
  const fitZoom = useRef(0);
  const before = useRef<string | null>(null);
  const centering = useRef(false);

  useEffect(() => {
    const province = PROVINCES.find((p) => p.name === focusCity);
    if (province) {
      const [s, w, n, e] = province.bounds;
      const bounds: LatLngBoundsExpression = [
        [s, w],
        [n, e],
      ];
      fitZoom.current = map.getBoundsZoom(bounds, false, map.getSize().multiplyBy(0.06));
      map.flyToBounds(bounds, { ...FIT, duration: 0.7 });
    } else if (before.current) map.flyToBounds(TURKEY_BOUNDS, { ...FIT, duration: 0.6 });
    before.current = focusCity;
  }, [focusCity, map]);

  useEffect(() => {
    if (me) map.flyTo([me.lat, me.lng], 10, { duration: 1 });
  }, [me, map]);

  useMapEvents({
    zoomend: () => {
      if (focusCity && map.getZoom() < fitZoom.current - 0.9) onFocusCity(null);
    },
    // En uzakta Türkiye hep ortada durur; tekerlekle uzaklaşınca imlecin olduğu yana kaymış kalıyordu.
    moveend: () => {
      if (centering.current) {
        centering.current = false; // ortalamanın kendi bitişi
        return;
      }
      if (focusCity || map.getZoom() > map.getMinZoom() + 0.05) return;
      const center = latLngBounds(TURKEY_BOUNDS).getCenter();
      if (map.latLngToContainerPoint(center).distanceTo(map.getSize().divideBy(2)) <= 4) return;
      centering.current = true;
      map.panTo(center);
    },
  });
  return null;
}

/**
 * Türkiye'nin 81 ili. Uzakta ilan sayısına göre renkli; yaklaşınca yalnız sınır çizgisi, seçili il dışında kalanlar soluk.
 * Üzerine gelinen ilin çizgisi ve bilgi kutusu tektir ve ayrı çizilir: her ile ayrı kutu bağlanınca, harita imlecin altında
 * kayarken (uzaklaşma) eski kutular açık kalıyordu.
 */
function Provinces({ totals, steps, focusCity, onFocusCity, detail }: Pick<ListingsMapInnerProps, "totals" | "steps" | "focusCity" | "onFocusCity"> & { detail: boolean }) {
  const map = useMap();
  const byName = useMemo(() => new Map(totals.map((t) => [t.city, t])), [totals]);
  const [hover, setHover] = useState<Province | null>(null);
  const tip = useRef<HTMLDivElement>(null);
  useMapEvents({ mouseout: () => setHover(null), zoomstart: () => setHover(null), movestart: () => setHover(null) });

  function follow(province: Province, at: { x: number; y: number }) {
    if (hover !== province) setHover(province);
    requestAnimationFrame(() => {
      if (!tip.current) return;
      // Kutu imlecin üstünde durur; kenarda haritanın dışına taşmaz.
      const half = tip.current.offsetWidth / 2 + 8;
      const x = Math.min(Math.max(at.x, half), map.getSize().x - half);
      const above = at.y > tip.current.offsetHeight + 24;
      tip.current.style.transform = `translate(${x}px, ${at.y}px) translate(-50%, ${above ? "calc(-100% - 14px)" : "18px"})`;
    });
  }

  const style = (p: Province) => {
    if (!detail) return { color: "var(--map-gap)", weight: 1, fillColor: `var(--map-${stepOf(byName.get(p.name)?.count ?? 0, steps)})`, fillOpacity: 1 };
    const focused = p.name === focusCity;
    return {
      color: focused ? "var(--accent)" : "var(--map-edge)",
      weight: focused ? 2 : 1,
      fillColor: "var(--bg)",
      fillOpacity: focused ? 0 : focusCity ? 0.62 : 0.01,
    };
  };
  const hovered = !detail && hover ? { province: hover, total: byName.get(hover.name) } : null;

  return (
    <>
      {PROVINCES.map((p) => (
        <Polygon
          key={p.name}
          positions={p.rings.map((ring) => [ring])}
          pathOptions={{ ...style(p), lineJoin: "round" }}
          eventHandlers={{
            mousemove: (e) => !detail && e.originalEvent.type === "mousemove" && follow(p, e.containerPoint),
            mouseout: () => setHover(null),
            click: () => p.name !== focusCity && onFocusCity(p.name),
          }}
        />
      ))}
      {hovered && (
        <Polygon
          key={`ustunde-${hovered.province.name}`}
          positions={hovered.province.rings.map((ring) => [ring])}
          interactive={false}
          pathOptions={{ color: "var(--text)", weight: 1.8, fill: false, lineJoin: "round" }}
        />
      )}
      {hovered &&
        createPortal(
          <div ref={tip} className="map-tip" role="presentation">
            <strong>{hovered.province.name}</strong>
            <span>{hovered.total ? `${fmt(hovered.total.count)} ilan` : "İlan yok"}</span>
            {!!hovered.total?.minPrice && <span>en düşük {formatPrice(hovered.total.minPrice)}</span>}
          </div>,
          map.getContainer()
        )}
    </>
  );
}

/** İl adı ve ilan sayısı; kalabalık ilden başlanır, birbirine değen etiket yazılmaz (sayı, üzerine gelince ve listede görünür). */
function ProvinceLabels({ totals, steps, zoom }: { totals: CityTotal[]; steps: number[]; zoom: number }) {
  const map = useMap();
  const marks = useMemo(() => {
    const places = totals
      .map((t) => ({ total: t, province: PROVINCES.find((p) => p.name === t.city) }))
      .filter((x): x is { total: CityTotal; province: Province } => Boolean(x.province))
      .map((x) => {
        const point = map.project(x.province.label, zoom);
        const [s, w, n, e] = x.province.bounds;
        const span = map.project([s, e], zoom).x - map.project([n, w], zoom).x;
        const width = Math.max(x.total.city.length * 6.4, fmt(x.total.count).length * 7) + 4;
        return { ...x, width, fits: width < span * 1.3, box: { x: point.x, y: point.y, width, height: 28 } };
      })
      .filter((x) => x.fits);
    return pickLabels(places.map((p) => p.box)).map((i) => places[i]);
  }, [map, totals, zoom]);

  return (
    <>
      {marks.map(({ total, province }) => (
        <Marker
          key={total.city}
          position={province.label}
          interactive={false}
          keyboard={false}
          icon={icon(
            `<span class="map-city" data-step="${stepOf(total.count, steps)}"><b>${escapeHtml(total.city)}</b><i>${fmt(total.count)}</i></span>`
          )}
        />
      ))}
    </>
  );
}

function Bubbles({
  clusters,
  zoom,
  selectedKey,
  onSelectCluster,
}: Pick<ListingsMapInnerProps, "clusters" | "selectedKey" | "onSelectCluster"> & { zoom: number }) {
  const map = useMap();
  const { bubbles, named } = useMemo(() => {
    const merged = mergeBubbles(clusters, (c) => map.project([c.lat, c.lng], zoom));
    return { bubbles: merged, named: bubbleNames(merged, (b) => labelOf(b).length * 6.4 + 8) };
  }, [clusters, map, zoom]);

  function open(bubble: Bubble<MapCluster>) {
    if (bubble.members.length === 1 || map.getZoom() >= 15) {
      map.panTo([bubble.lead.lat, bubble.lead.lng]);
      onSelectCluster(bubble.lead);
      return;
    }
    const lats = bubble.members.map((m) => m.lat);
    const lngs = bubble.members.map((m) => m.lng);
    const bounds: LatLngBoundsExpression = [
      [Math.min(...lats), Math.min(...lngs)],
      [Math.max(...lats), Math.max(...lngs)],
    ];
    const target = Math.min(15, Math.max(map.getZoom() + 1, map.getBoundsZoom(bounds) - 0.5));
    map.flyTo([(bounds[0][0] + bounds[1][0]) / 2, (bounds[0][1] + bounds[1][1]) / 2], target, { duration: 0.6 });
  }

  return (
    <>
      {bubbles.map((b, index) => {
        const single = b.members.length === 1;
        const classes = `map-bubble${single && !b.lead.district ? " is-plain" : ""}${b.members.some((m) => m.key === selectedKey) ? " is-on" : ""}`;
        const title = single
          ? `${districtName(b.lead)}: ${fmt(b.count)} ilan${b.lead.minPrice ? `, en düşük ${shortPrice(b.lead.minPrice)}` : ""}`
          : `${districtName(b.lead)} ve ${b.members.length - 1} bölge daha: ${fmt(b.count)} ilan, yaklaşmak için dokun`;
        return (
          <Marker
            key={`${b.lead.key}-${b.members.length}`}
            position={[b.lead.lat, b.lead.lng]}
            title={title}
            alt={title}
            zIndexOffset={b.count}
            icon={icon(
              `<span class="${classes}" style="--r:${b.r}px"><b>${fmt(b.count)}</b>${named.has(index) ? `<i>${escapeHtml(labelOf(b))}</i>` : ""}</span>`
            )}
            eventHandlers={{ click: () => open(b) }}
          />
        );
      })}
    </>
  );
}

const labelOf = (b: Bubble<MapCluster>) => {
  const name = districtName(b.lead);
  return b.members.length > 1 ? `${name} +${b.members.length - 1}` : name;
};

function Controls({ zoomedIn, onReset }: { zoomedIn: boolean; onReset: () => void }) {
  const map = useMap();
  const button = "flex h-10 w-10 items-center justify-center text-[var(--text)] transition hover:bg-[var(--surface-2)]";
  return (
    <>
      {zoomedIn && (
        <button type="button" onClick={onReset} className="map-glass absolute left-3 top-3 z-[900] flex h-10 items-center gap-2 rounded-xl px-3.5 text-[13px] font-semibold text-[var(--text)]">
          <Icon name="arrowLeft" size={15} />
          Bütün Türkiye
        </button>
      )}
      <div className="map-glass absolute right-3 top-3 z-[900] flex flex-col divide-y divide-[var(--border)] overflow-hidden rounded-xl">
        <button type="button" className={button} aria-label="Yaklaş" onClick={() => map.zoomIn(1)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
        <button type="button" className={button} aria-label="Uzaklaş" onClick={() => map.zoomOut(1)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
            <path d="M5 12h14" />
          </svg>
        </button>
      </div>
    </>
  );
}

function Legend({ steps }: { steps: number[] }) {
  if (steps.length === 0) return null;
  const limits = ["1", ...steps.map(fmt)];
  return (
    <div className="map-glass pointer-events-none absolute bottom-3 left-3 z-[900] rounded-xl px-3 py-2.5 text-[11px] text-[var(--muted)]">
      <p className="mb-1.5">İldeki ilan sayısı</p>
      <div className="flex">
        {limits.map((limit, i) => (
          <span key={limit} className="w-11">
            <span className="block h-2 border-r-2 border-[var(--card)]" style={{ background: `var(--map-${i + 1})` }} />
            <span className="num mt-1 block">{limit}{i === limits.length - 1 ? "+" : ""}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function Scene(props: ListingsMapInnerProps) {
  const { clusters, totals, steps, focusCity, onFocusCity, me, nearby, selectedKey, onSelectCluster } = props;
  const map = useMap();
  const zoom = useZoom();
  const detail = Boolean(focusCity) || zoom >= DETAIL_ZOOM;
  const shown = useMemo(() => (focusCity ? clusters.filter((c) => c.city === focusCity) : clusters), [clusters, focusCity]);

  return (
    <>
      <WatchSize />
      <Camera focusCity={focusCity} onFocusCity={onFocusCity} me={me} />
      {detail && (
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> katkıcıları'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
      )}
      <Provinces totals={totals} steps={steps} focusCity={focusCity} onFocusCity={onFocusCity} detail={detail} />
      {me && (
        <>
          <Circle
            center={[me.lat, me.lng]}
            radius={(nearby?.radiusKm ?? 10) * 1000}
            interactive={false}
            pathOptions={{ color: "var(--fair)", weight: 1.5, fillOpacity: 0.08, fillColor: "var(--fair)" }}
          />
          <Marker position={[me.lat, me.lng]} title="Konumun" icon={icon('<span class="map-me"></span>')} zIndexOffset={100000} interactive={false} />
        </>
      )}
      {detail ? (
        <Bubbles clusters={shown} zoom={zoom} selectedKey={selectedKey} onSelectCluster={onSelectCluster} />
      ) : (
        <>
          {zoom >= LABEL_ZOOM && <ProvinceLabels totals={totals} steps={steps} zoom={zoom} />}
          <Legend steps={steps} />
        </>
      )}
      <Controls
        zoomedIn={detail}
        onReset={() => {
          if (focusCity) onFocusCity(null);
          else map.flyToBounds(TURKEY_BOUNDS, { ...FIT, duration: 0.6 });
        }}
      />
    </>
  );
}

export default function ListingsMapInner(props: ListingsMapInnerProps) {
  return (
    <MapContainer
      bounds={TURKEY_BOUNDS}
      boundsOptions={FIT}
      zoomSnap={0.1}
      zoomDelta={1}
      minZoom={3}
      maxZoom={16}
      maxBounds={[
        [20, 8],
        [56, 62],
      ]}
      zoomControl={false}
      className="map-canvas h-full w-full"
    >
      <Scene {...props} />
    </MapContainer>
  );
}
