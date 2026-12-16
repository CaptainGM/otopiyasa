/**
 * Fiyat tahmini formundaki araç parça şablonunun verisi (bkz. components/InteractiveDamageSelector.tsx): parça listesi, şablondaki
 * bölge geometrisi ve etiketlerin yeri. Bileşenden ayrı tutulur ki yerleşim kuralları (etiket aralığı, ok ucu) test edilebilsin.
 */

import type { PanelId, PanelState } from "@/lib/car-panels";

export type PartState = PanelState;

/** Şemada işaretlenmiş (orijinal olmayan) parça; tahmin API'sine bu biçimde gider (bkz. predict-form-input.ts). */
export interface MarkedPart {
  id: string;
  state: Exclude<PartState, "orijinal">;
}

/** Durum döngüsü, hafiften ağıra: Orijinal → Lokal boyalı → Boyalı → Değişen → Orijinal. */
export function nextPartState(state: PartState): PartState {
  return state === "orijinal" ? "lokal" : state === "lokal" ? "boyali" : state === "boyali" ? "degisen" : "orijinal";
}

export function markedParts(parts: CarPart[]): MarkedPart[] {
  return parts.filter((p): p is CarPart & MarkedPart => p.state !== "orijinal").map((p) => ({ id: p.id, state: p.state }));
}

/**
 * Şemadan formun durumu ve özeti. Değişen parça da fiyat modelinde "boya/değişen var" sınıfıdır (ilanlardaki "2 boyalı 1 değişen"
 * gibi). "Ağır hasar kaydı" ayrı bir beyandır (pert/ağır hasar kaydı): şemadan çıkarılmaz, seçildiyse korunur.
 */
export function summarizeParts(
  parts: CarPart[],
  current: "clean" | "painted" | "damaged"
): { condition: "clean" | "painted" | "damaged"; note: string; marked: MarkedPart[] } {
  const marked = markedParts(parts);
  const count = (s: PartState) => marked.filter((p) => p.state === s).length;
  const [degisen, boyali, lokal] = [count("degisen"), count("boyali"), count("lokal")];
  const condition = current === "damaged" ? "damaged" : marked.length ? "painted" : "clean";
  const note = marked.length
    ? [degisen ? `${degisen} parça değişen` : null, boyali ? `${boyali} parça boyalı` : null, lokal ? `${lokal} parça lokal boyalı` : null]
        .filter(Boolean)
        .join(", ")
    : "Tüm parçalar orijinal";
  return { condition, note, marked };
}

export interface CarPart {
  id: string;
  name: string;
  state: PartState;
}

export const INITIAL_PARTS: CarPart[] = [
  { id: "kaput", name: "Ön Kaput", state: "orijinal" },
  { id: "tavan", name: "Tavan", state: "orijinal" },
  { id: "bagaj", name: "Bagaj Kapağı", state: "orijinal" },
  { id: "sol_on_camurluk", name: "Sol Ön Çamurluk", state: "orijinal" },
  { id: "sol_on_kapi", name: "Sol Ön Kapı", state: "orijinal" },
  { id: "sol_arka_kapi", name: "Sol Arka Kapı", state: "orijinal" },
  { id: "sol_arka_camurluk", name: "Sol Arka Çamurluk", state: "orijinal" },
  { id: "sag_on_camurluk", name: "Sağ Ön Çamurluk", state: "orijinal" },
  { id: "sag_on_kapi", name: "Sağ Ön Kapı", state: "orijinal" },
  { id: "sag_arka_kapi", name: "Sağ Arka Kapı", state: "orijinal" },
  { id: "sag_arka_camurluk", name: "Sağ Arka Çamurluk", state: "orijinal" },
];

export interface Region {
  id: PanelId;
  /** Etiketin yeri: yan sütunlarda dikey konum, üst/alt etiketlerde şemanın ortası. */
  label: { side: "left" | "right" | "top" | "bottom"; y: number };
}

/**
 * Seçicideki parçaların etiket yerleri; parçaların çizimi car-panels.ts'te. Etiketler üç satıra kadar uzar (ad iki satır + durum):
 * komşu etiketler arası en az ~62 birim bırakılır, yoksa dar ekranda üst üste biner.
 */
export const REGIONS: Region[] = [
  { id: "kaput", label: { side: "top", y: 26 } },
  { id: "tavan", label: { side: "right", y: 222 } },
  { id: "bagaj", label: { side: "bottom", y: 394 } },
  { id: "sol_on_camurluk", label: { side: "left", y: 88 } },
  { id: "sol_on_kapi", label: { side: "left", y: 164 } },
  { id: "sol_arka_kapi", label: { side: "left", y: 240 } },
  { id: "sol_arka_camurluk", label: { side: "left", y: 316 } },
  { id: "sag_on_camurluk", label: { side: "right", y: 70 } },
  { id: "sag_on_kapi", label: { side: "right", y: 146 } },
  { id: "sag_arka_kapi", label: { side: "right", y: 298 } },
  { id: "sag_arka_camurluk", label: { side: "right", y: 374 } },
];
