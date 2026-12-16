import { useId, type KeyboardEvent, type ReactNode } from "react";
import {
  CAR_BODY,
  CAR_CREASES,
  CAR_GLASS,
  CAR_HEADLIGHTS,
  CAR_PANELS,
  CAR_TAILLIGHTS,
  CAR_WHEELS,
  leaderPath,
  PANEL_STATE_LABEL,
  PANEL_TONE,
  type PanelId,
  type PanelState,
} from "@/lib/car-panels";

export const MAP_W = 340;
/** Yan etiket sütununun genişliği (çizim genişliğinin oranı). */
export const MAP_LABEL_COLUMN = 0.29;

export interface PanelLabel {
  id: PanelId;
  name: string;
  state: PanelState;
  side: "left" | "right" | "top" | "bottom";
  /** Etiketin ortası (çizim birimi). */
  y: number;
}

const DAMAGED = ["degisen", "boyali", "lokal"] as const;

/**
 * Üstten görünüşlü araç: her parça kendi durumunun rengini alır, dokunulmamış parçalar metal gri kalır. Lokal boya taralı çizilir:
 * parçanın yalnız bir bölümünün boyandığı renk bilinmeden de anlaşılır. Etiketler SVG dışında gerçek metindir; çizim küçülünce yazı
 * küçülmez ve ad kesilmez. `onToggle` verilirse parçalar ve etiketler düğme olur (tahmin formu).
 */
export function CarPanelMap({
  states,
  labels,
  viewTop = 0,
  viewHeight = 420,
  tint,
  onToggle,
  ariaLabel,
  className = "",
}: {
  states: Partial<Record<PanelId, PanelState>>;
  labels: PanelLabel[];
  viewTop?: number;
  viewHeight?: number;
  /** Aracın bütününe verilen hafif renk (ör. tamamı orijinal → yeşil). */
  tint?: string;
  onToggle?: (id: PanelId) => void;
  ariaLabel: string;
  className?: string;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const ref = (name: string) => `url(#${uid}${name})`;
  // Yalnız etiketi olan parça dokunulabilir: tamponlar ve aynalar seçicide gösterim içindir.
  const nameOf = (id: PanelId) => labels.find((l) => l.id === id)?.name;
  const ordered = [...CAR_PANELS].sort((a, b) => Number(isDamaged(states[a.id])) - Number(isDamaged(states[b.id])));

  return (
    <div className={`relative mx-auto w-full ${className}`} style={{ aspectRatio: `${MAP_W} / ${viewHeight}` }}>
      <svg
        viewBox={`0 ${viewTop} ${MAP_W} ${viewHeight}`}
        className="absolute inset-0 h-full w-full overflow-visible"
        role={onToggle ? "group" : "img"}
        aria-label={ariaLabel}
      >
        <defs>
          <linearGradient id={`${uid}metal`} gradientUnits="userSpaceOnUse" x1="114" y1="0" x2="226" y2="0">
            <stop offset="0" stopColor="var(--car-edge)" />
            <stop offset="0.28" stopColor="var(--car-sheen)" />
            <stop offset="0.5" stopColor="var(--car-mid)" />
            <stop offset="0.72" stopColor="var(--car-sheen)" />
            <stop offset="1" stopColor="var(--car-edge)" />
          </linearGradient>
          <linearGradient id={`${uid}glass`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#3d4a5c" />
            <stop offset="0.5" stopColor="#0f1319" />
          </linearGradient>
          <radialGradient id={`${uid}shadow`}>
            <stop offset="0" stopColor="#000" style={{ stopOpacity: "var(--car-shadow)" }} />
            <stop offset="1" stopColor="#000" stopOpacity="0" />
          </radialGradient>
          {DAMAGED.map((s) => (
            <linearGradient key={s} id={`${uid}${s}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={PANEL_TONE[s]} stopOpacity="0.95" />
              <stop offset="1" stopColor={PANEL_TONE[s]} stopOpacity="0.66" />
            </linearGradient>
          ))}
          <pattern id={`${uid}hatch`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="5" height="5" fill={PANEL_TONE.lokal} fillOpacity="0.26" />
            <rect width="2.2" height="5" fill={PANEL_TONE.lokal} fillOpacity="0.8" />
          </pattern>
          <filter id={`${uid}glow`} x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="4" />
          </filter>
        </defs>

        <ellipse cx="170" cy="206" rx="86" ry="168" fill={ref("shadow")} />
        {CAR_WHEELS.map(([x, y, w, h]) => (
          <rect key={`${x}-${y}`} x={x} y={y} width={w} height={h} rx="3.5" fill="#07080a" stroke="#2c3038" strokeWidth="0.8" />
        ))}
        <path d={CAR_BODY} fill="var(--car-gap)" />

        {ordered.map((panel) => {
          const state = states[panel.id] ?? "orijinal";
          const tone = isDamaged(state) ? PANEL_TONE[state] : null;
          const active = onToggle && nameOf(panel.id) !== undefined;
          return (
            <g key={panel.id}>
              {/* Renkli parçanın altında parlama ve metal yüzey: tarama aralığından parlama değil metal görünür. */}
              {tone && <path d={panel.path} fill={tone} opacity="0.4" filter={ref("glow")} />}
              {tone && <path d={panel.path} fill={ref("metal")} />}
              <path
                d={panel.path}
                fill={ref(state === "orijinal" ? "metal" : state === "lokal" ? "hatch" : state)}
                stroke={tone ?? "var(--car-line)"}
                strokeOpacity={tone ? 1 : 0.5}
                strokeWidth={tone ? 1.1 : 0.7}
                className={active ? "cursor-pointer outline-none transition-[filter] hover:brightness-125 focus-visible:brightness-150" : undefined}
                {...(active && {
                  role: "button",
                  tabIndex: 0,
                  "aria-label": `${nameOf(panel.id)}: ${PANEL_STATE_LABEL[state]}. Değiştirmek için dokun.`,
                  onClick: () => onToggle(panel.id),
                  onKeyDown: (event: KeyboardEvent) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    onToggle(panel.id);
                  },
                })}
              />
            </g>
          );
        })}

        <g style={{ pointerEvents: "none" }}>
          {tint && <path d={CAR_BODY} fill={tint} fillOpacity="0.14" stroke={tint} strokeOpacity="0.55" strokeWidth="1.2" />}
          {CAR_GLASS.map((d) => (
            <path key={d} d={d} fill={ref("glass")} stroke="var(--car-line)" strokeOpacity="0.35" strokeWidth="0.6" />
          ))}
          {CAR_CREASES.map((d) => (
            <path key={d} d={d} fill="none" stroke="var(--car-crease)" strokeWidth="0.8" />
          ))}
          {CAR_HEADLIGHTS.map((d) => (
            <path key={d} d={d} fill="#e8f1ff" fillOpacity="0.9" />
          ))}
          {CAR_TAILLIGHTS.map((d) => (
            <path key={d} d={d} fill="#b3303f" fillOpacity="0.9" />
          ))}

          {labels.map((label) => {
            const pin = CAR_PANELS.find((p) => p.id === label.id)!.pin;
            const tone = isDamaged(label.state) ? PANEL_TONE[label.state] : "var(--muted)";
            const d = leaderPath(labelEdge(label), pin);
            const vertical = label.side === "top" || label.side === "bottom";
            return (
              <g key={label.id} fill="none" strokeLinecap="round">
                {!vertical && <path d={d} stroke="var(--card)" strokeOpacity="0.7" strokeWidth="3.4" />}
                <path d={d} stroke={tone} strokeWidth="1.3" strokeOpacity={isDamaged(label.state) ? 1 : 0.55} />
                <circle cx={pin.x} cy={pin.y} r="3.6" fill="#14161b" stroke={tone} strokeWidth="1.6" />
                {isDamaged(label.state) && <circle cx={pin.x} cy={pin.y} r="1.4" fill="#fff" />}
              </g>
            );
          })}
        </g>
      </svg>

      {labels.map((label) => (
        <LabelBox key={label.id} label={label} viewTop={viewTop} viewHeight={viewHeight} onToggle={onToggle}>
          <span className="text-[11px] font-semibold leading-tight text-[var(--text)] max-[360px]:text-[10px]">{label.name}</span>
          <StateWord state={label.state} />
        </LabelBox>
      ))}
    </div>
  );
}

function isDamaged(state: PanelState | undefined): state is Exclude<PanelState, "orijinal"> {
  return Boolean(state) && state !== "orijinal";
}

function labelEdge({ side, y }: PanelLabel): { x: number; y: number } {
  if (side === "left") return { x: MAP_W * MAP_LABEL_COLUMN, y };
  if (side === "right") return { x: MAP_W * (1 - MAP_LABEL_COLUMN), y };
  return { x: MAP_W / 2, y: side === "top" ? y + 16 : y - 16 };
}

/** Durum sözcüğü; 340 px altındaki ekranda yer kalmadığı için gizlenir (kenar rengi durumu söylemeye devam eder). */
function StateWord({ state }: { state: PanelState }) {
  return (
    <span
      className="text-[10px] font-semibold leading-tight max-[340px]:hidden"
      style={{ color: isDamaged(state) ? `var(--part-${state})` : "var(--muted)" }}
    >
      {PANEL_STATE_LABEL[state]}
    </span>
  );
}

function LabelBox({
  label,
  viewTop,
  viewHeight,
  onToggle,
  children,
}: {
  label: PanelLabel;
  viewTop: number;
  viewHeight: number;
  onToggle?: (id: PanelId) => void;
  children: ReactNode;
}) {
  const { side, y, state } = label;
  const column = `${MAP_LABEL_COLUMN * 100}%`;
  const tone = isDamaged(state) ? PANEL_TONE[state] : "var(--border-strong)";
  const style = {
    top: `${((y - viewTop) / viewHeight) * 100}%`,
    ...(side === "left" ? { left: 0, width: column } : side === "right" ? { right: 0, width: column } : { left: "50%" }),
    // Kenar çizgisi etiketin araca bakan yanında: eğri buradan çıkar.
    ...(side === "left" ? { borderRightColor: tone } : side === "right" ? { borderLeftColor: tone } : { borderColor: tone }),
  };
  const align =
    side === "left"
      ? "items-end border-r-2 pr-2 text-right"
      : side === "right"
        ? "items-start border-l-2 pl-2 text-left"
        : "-translate-x-1/2 items-center rounded-lg border bg-[var(--surface-2)] px-2.5 py-1 text-center";
  const cls = `absolute flex -translate-y-1/2 flex-col gap-0.5 ${align}`;
  if (!onToggle) return <div className={cls} style={style}>{children}</div>;
  return (
    <button type="button" onClick={() => onToggle(label.id)} className={`${cls} min-h-9 justify-center transition hover:brightness-125`} style={style}>
      {children}
    </button>
  );
}
