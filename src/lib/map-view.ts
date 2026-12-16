import type { MapCluster } from "@/lib/map-clusters";
import provinces from "@/lib/tr-provinces.json";

/**
 * İlan haritasının görünüm mantığı (çizimden bağımsız): il sınırları, ilan sayısına göre renk basamakları, üst üste binen ilçe
 * işaretlerinin birleşmesi ve il adlarının çakışmadan yerleşmesi. Mobil karşılığı mobile/lib/utils/map_view.dart; iki taraf aynı
 * sınır dosyasını kullanır (tr-provinces.json, Natural Earth 1:10m, kamu malı) ve aynı sonucu verir.
 */

export interface Province {
  name: string;
  /** Adın yazılacağı nokta: sınırların içinde kalan orta yer. */
  label: [number, number];
  /** Güney, batı, kuzey, doğu. */
  bounds: [number, number, number, number];
  rings: [number, number][][];
}

/** Sıkıştırılmış sınır çizgisi (Google polyline, 3 basamak) → [enlem, boylam] noktaları. */
export function decodeRing(text: string): [number, number][] {
  const out: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const next = () => {
    let shift = 0;
    let value = 0;
    let byte: number;
    do {
      byte = text.charCodeAt(index++) - 63;
      value |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return value & 1 ? ~(value >> 1) : value >> 1;
  };
  while (index < text.length) {
    lat += next();
    lng += next();
    out.push([lat / 1000, lng / 1000]);
  }
  return out;
}

export const PROVINCES: Province[] = provinces.map((p) => ({
  name: p.n,
  label: p.c as [number, number],
  bounds: p.b as [number, number, number, number],
  rings: p.r.map(decodeRing),
}));

/** Türkiye'nin sınırları: açılışta harita buna sığdırılır. */
export const TURKEY_BOUNDS: [[number, number], [number, number]] = [
  [Math.min(...PROVINCES.map((p) => p.bounds[0])), Math.min(...PROVINCES.map((p) => p.bounds[1]))],
  [Math.max(...PROVINCES.map((p) => p.bounds[2])), Math.max(...PROVINCES.map((p) => p.bounds[3]))],
];

const NICE = [1, 2, 5];

/** 1, 2, 5, 10, 20, 50… dizisinde değere en yakın sayı. */
export function niceNumber(value: number): number {
  if (value <= 1) return 1;
  const base = 10 ** Math.floor(Math.log10(value));
  const options = [...NICE.map((n) => n * base), 10 * base];
  return options.reduce((best, n) => (Math.abs(Math.log(n / value)) < Math.abs(Math.log(best / value)) ? n : best));
}

/**
 * İl renklerinin eşikleri: ilanlı illerin %20, %45, %70 ve %90'lık dilimleri, yuvarlak sayıya çekilmiş. Süzgeç değişince (tek
 * marka gibi) eşikler de küçülür; sabit eşikte bütün harita tek renge düşüyordu. Dönen dizi artan ve tekrarsızdır.
 */
export function countSteps(counts: number[]): number[] {
  const sorted = counts.filter((n) => n > 0).sort((a, b) => a - b);
  if (sorted.length === 0) return [];
  const steps = [0.2, 0.45, 0.7, 0.9].map((q) => niceNumber(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]));
  return [...new Set(steps)].filter((n) => n > 1).sort((a, b) => a - b);
}

/** 0: ilan yok; 1…(eşik sayısı + 1): açıktan koyuya renk basamağı. */
export function stepOf(count: number, steps: number[]): number {
  if (count <= 0) return 0;
  return 1 + steps.filter((limit) => count >= limit).length;
}

export interface CityTotal {
  city: string;
  count: number;
  minPrice: number;
}

/** İlçe kümelerinden il toplamları, çok ilandan aza. */
export function cityTotals(clusters: MapCluster[]): CityTotal[] {
  const byCity = new Map<string, CityTotal>();
  for (const c of clusters) {
    const total = byCity.get(c.city);
    if (!total) byCity.set(c.city, { city: c.city, count: c.count, minPrice: c.minPrice });
    else {
      total.count += c.count;
      if (c.minPrice > 0 && (total.minPrice === 0 || c.minPrice < total.minPrice)) total.minPrice = c.minPrice;
    }
  }
  return [...byCity.values()].sort((a, b) => b.count - a.count);
}

/** İlan sayısına göre daire yarıçapı (piksel): sayı içine sığar, en kalabalık ilçe en çok iki katına çıkar. */
export function bubbleRadius(count: number): number {
  return Math.round(Math.min(32, 13 + 5.2 * Math.log10(Math.max(1, count))));
}

export interface Bubble<T> {
  /** En kalabalık üye; daire onun yerinde durur ve onun adını taşır. */
  lead: T;
  members: T[];
  count: number;
  x: number;
  y: number;
  r: number;
}

/**
 * Ekranda üst üste binen ilçeleri tek dairede toplar: kalabalıktan başlanır, değdiği daireye katılır. Yaklaştıkça noktalar
 * birbirinden uzaklaşır ve daireler kendiliğinden ayrılır.
 */
export function mergeBubbles<T extends { count: number }>(items: T[], at: (item: T) => { x: number; y: number }, gap = 3): Bubble<T>[] {
  const bubbles: Bubble<T>[] = [];
  for (const item of [...items].sort((a, b) => b.count - a.count)) {
    const { x, y } = at(item);
    const r = bubbleRadius(item.count);
    const hit = bubbles.find((b) => Math.hypot(b.x - x, b.y - y) < b.r + r + gap);
    if (hit) {
      hit.members.push(item);
      hit.count += item.count;
      hit.r = Math.max(hit.r, bubbleRadius(hit.count));
    } else bubbles.push({ lead: item, members: [item], count: item.count, x, y, r });
  }
  return bubbles;
}

export interface LabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Sırayla yerleştirir; öncekilerden birine değen etiket atlanır. Dönen dizi yazılacak etiketlerin sıra numaralarıdır. */
export function pickLabels(boxes: LabelBox[], gap = 2): number[] {
  const placed: LabelBox[] = [];
  const picked: number[] = [];
  boxes.forEach((box, index) => {
    const clash = placed.some(
      (p) => Math.abs(p.x - box.x) < (p.width + box.width) / 2 + gap && Math.abs(p.y - box.y) < (p.height + box.height) / 2 + gap
    );
    if (clash) return;
    placed.push(box);
    picked.push(index);
  });
  return picked;
}

/**
 * İlçe adları dairenin altına yazılır; başka bir daireye ya da daha kalabalık ilçenin adına değen ad yazılmaz (ad, daireye
 * dokununca zaten görünür). Dönen küme adı yazılacak dairelerin sıra numaralarıdır.
 */
export function bubbleNames<T>(bubbles: Bubble<T>[], widthOf: (bubble: Bubble<T>) => number, height = 14): Set<number> {
  const taken: LabelBox[] = bubbles.map((b) => ({ x: b.x, y: b.y, width: b.r * 2, height: b.r * 2 }));
  const named = new Set<number>();
  bubbles.forEach((bubble, index) => {
    const box = { x: bubble.x, y: bubble.y + bubble.r + 3 + height / 2, width: widthOf(bubble), height };
    const clash = taken.some(
      (p, i) => i !== index && Math.abs(p.x - box.x) < (p.width + box.width) / 2 && Math.abs(p.y - box.y) < (p.height + box.height) / 2
    );
    if (clash) return;
    taken.push(box);
    named.add(index);
  });
  return named;
}
