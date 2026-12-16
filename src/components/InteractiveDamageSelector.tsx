"use client";

import { useState, useMemo } from "react";
import type { Condition } from "@/lib/price-prediction";

import { CarPanelMap } from "@/components/CarPanelMap";
import { Icon, type IconName } from "@/components/Icon";
import { PANEL_STATE_LABEL, PANEL_TONE } from "@/lib/car-panels";
import {
  INITIAL_PARTS,
  markedParts,
  nextPartState,
  REGIONS,
  summarizeParts,
  type CarPart,
  type MarkedPart,
  type PartState,
} from "@/lib/car-parts-layout";

const PRESETS: { value: Condition; icon: IconName; title: string; hint: string; tone: string }[] = [
  { value: "clean", icon: "shield", title: "Hatasız", hint: "Boya ve değişen yok", tone: "ok" },
  { value: "painted", icon: "spark", title: "Boyalı / değişen", hint: "Boya ya da parça değişimi var", tone: "warn" },
  { value: "damaged", icon: "warning", title: "Ağır hasar kaydı", hint: "Pert ya da ağır hasarlı", tone: "bad" },
];

const LEGEND: PartState[] = ["orijinal", "lokal", "boyali", "degisen"];

interface InteractiveDamageSelectorProps {
  condition: Condition;
  /**
   * parts: şemada işaretlenen parçalar (tahmine adet olarak gider). null: adet belirtilmedi (yalnız hazır durum seçildi);
   * boş dizi: tüm parçalar orijinal.
   */
  onChange: (condition: Condition, summaryNote?: string, parts?: MarkedPart[] | null) => void;
  /**
   * Parça durumları dışarıdan yönetilecekse (ör. fotoğraf uyarısından tek dokunuşla işaretleme): o zaman parçaları değiştiren her
   * işlem onPartsChange ile bildirilir. Verilmezse bileşen kendi durumunu tutar.
   */
  parts?: CarPart[];
  onPartsChange?: (parts: CarPart[]) => void;
}

export function InteractiveDamageSelector({
  condition,
  onChange,
  parts: controlledParts,
  onPartsChange,
}: InteractiveDamageSelectorProps) {
  const [showDiagram, setShowDiagram] = useState(false);
  const [ownParts, setOwnParts] = useState<CarPart[]>(INITIAL_PARTS);
  const parts = controlledParts ?? ownParts;
  const setParts = (next: CarPart[]) => (onPartsChange ? onPartsChange(next) : setOwnParts(next));

  // Parça durumunu döngüsel değiştir (Orijinal -> Lokal boyalı -> Boyalı -> Değişen -> Orijinal). Eskiden tek değişen parça aracı
  // hasar kayıtlı gibi fiyatlıyordu (%10–20 düşük tahmin); durum artık summarizeParts kuralıyla türetilir.
  function togglePart(id: string) {
    const updated = parts.map((p) => (p.id === id ? { ...p, state: nextPartState(p.state) } : p));
    setParts(updated);
    const summary = summarizeParts(updated, condition);
    onChange(summary.condition, summary.note, summary.marked);
  }

  // Hızlı önayar seçimi. Eskiden "Boyalı" ve "Ağır hasar" örnek parçalar işaretliyordu (2 boyalı, 1 değişen); parça adedi artık
  // tahmine girdiği için örnek işaret uydurma adet olurdu. Şemada işaretlenmiş parça varsa korunur, yoksa adet "belirtilmedi" kalır.
  function selectPreset(c: Condition) {
    if (c === "clean") {
      setParts(parts.map((p) => ({ ...p, state: "orijinal" })));
      onChange("clean", undefined, []);
      return;
    }
    const marked = markedParts(parts);
    onChange(c, undefined, marked.length ? marked : null);
  }

  const counts = useMemo(() => {
    const total: Record<PartState, number> = { orijinal: 0, lokal: 0, boyali: 0, degisen: 0 };
    for (const part of parts) total[part.state]++;
    return total;
  }, [parts]);
  const anyMarked = counts.lokal + counts.boyali + counts.degisen > 0;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="label !mb-0">Hasar ve ekspertiz durumu</span>
        <button
          type="button"
          onClick={() => setShowDiagram(!showDiagram)}
          aria-expanded={showDiagram}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent)] transition hover:text-[var(--accent-strong)]"
        >
          <Icon name="car" size={16} />
          {showDiagram ? "Parça şemasını gizle" : "Parça şemasını aç"}
        </button>
      </div>

      <div className="grid grid-cols-3 gap-2">
        {PRESETS.map((preset) => {
          const active = condition === preset.value;
          return (
            <button
              key={preset.value}
              type="button"
              aria-pressed={active}
              onClick={() => selectPreset(preset.value)}
              data-tone={preset.tone}
              className={`flex flex-col items-start gap-1.5 rounded-xl border p-3 text-left transition ${
                active
                  ? "border-[color-mix(in_srgb,var(--tone)_60%,transparent)] bg-[color-mix(in_srgb,var(--tone)_10%,transparent)] text-[var(--tone)]"
                  : "border-[var(--border)] bg-[var(--surface-2)] text-[var(--muted)] hover:border-[var(--border-strong)] hover:text-[var(--text)]"
              }`}
            >
              <Icon name={preset.icon} size={19} />
              <span className="text-[13px] font-semibold leading-tight">{preset.title}</span>
              <span className="text-[11px] leading-snug text-[var(--muted)] max-[420px]:hidden">{preset.hint}</span>
            </button>
          );
        })}
      </div>

      {condition !== "clean" && !anyMarked && (
        <p className="notice" data-tone="warn">
          <Icon name="car" size={18} />
          <span>
          Kaç parçanın değişen, boyalı ya da lokal boyalı olduğunu{" "}
          <button type="button" onClick={() => setShowDiagram(true)} className="font-semibold underline underline-offset-2">
            parça şemasında işaretlersen
          </button>{" "}
          tahmin daha isabetli olur. İşaretlemezsen bu modeldeki boyalı ilanların ortalama adedi varsayılır.
          </span>
        </p>
      )}

      {showDiagram && (
        <div className="animate-fade-in rounded-2xl border border-[var(--border)] bg-[var(--bg-soft)] p-3 sm:p-5">
          <div className="text-center">
            <p className="font-display text-base font-semibold text-[var(--text)]">Parçaya dokunarak işaretle</p>
            <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
              Her dokunuşta sıradaki duruma geçer: orijinal, lokal boyalı, boyalı, değişen.
            </p>
          </div>

          <ul className="mt-3 flex flex-wrap justify-center gap-x-4 gap-y-1.5 text-xs">
            {LEGEND.map((state) => (
              <li key={state} className="flex items-center gap-1.5 text-[var(--muted)]">
                <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: state === "orijinal" ? "#6b7280" : PANEL_TONE[state] }} />
                {PANEL_STATE_LABEL[state]}
                <b className="num font-semibold text-[var(--text)]">{counts[state]}</b>
              </li>
            ))}
          </ul>

          <CarPanelMap
            className="mt-3 max-w-[420px]"
            ariaLabel="Araç parça şeması"
            states={Object.fromEntries(parts.map((p) => [p.id, p.state]))}
            labels={REGIONS.map((region) => {
              const part = parts.find((p) => p.id === region.id);
              return { id: region.id, name: part?.name ?? region.id, state: part?.state ?? "orijinal", ...region.label };
            })}
            onToggle={togglePart}
          />

          {anyMarked && (
            <div className="mt-2 flex justify-center">
              <button
                type="button"
                onClick={() => {
                  setParts(parts.map((p) => ({ ...p, state: "orijinal" })));
                  onChange("clean", "Tüm parçalar orijinal", []);
                }}
                className="btn btn-ghost !text-xs"
              >
                <Icon name="refresh" size={15} />
                İşaretleri temizle
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default InteractiveDamageSelector;
