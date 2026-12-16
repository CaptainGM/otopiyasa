import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TR_PROVINCES } from "@/lib/tr-geo";
import { bubbleNames, bubbleRadius, cityTotals, countSteps, mergeBubbles, niceNumber, pickLabels, PROVINCES, stepOf, TURKEY_BOUNDS } from "./map-view";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

describe("il sınırları", () => {
  it("81 ilin hepsi var, adları ilan şehirleriyle aynı", () => {
    expect(PROVINCES).toHaveLength(81);
    const names = new Set(PROVINCES.map((p) => p.name));
    const missing = TR_PROVINCES.map((n) => n.replace(/\(.*\)/, "")).filter((n) => !names.has(n));
    expect(missing).toEqual([]);
  });

  it("noktalar ve ad yeri ilin sınır kutusunun içinde", () => {
    for (const p of PROVINCES) {
      const [s, w, n, e] = p.bounds;
      expect(p.rings.length, p.name).toBeGreaterThan(0);
      for (const [lat, lng] of [...p.rings.flat(), p.label]) {
        expect(lat, p.name).toBeGreaterThanOrEqual(s - 0.002);
        expect(lat, p.name).toBeLessThanOrEqual(n + 0.002);
        expect(lng, p.name).toBeGreaterThanOrEqual(w - 0.002);
        expect(lng, p.name).toBeLessThanOrEqual(e + 0.002);
      }
    }
    expect(TURKEY_BOUNDS[0][0]).toBeGreaterThan(35.7);
    expect(TURKEY_BOUNDS[1][1]).toBeLessThan(45);
  });

  // Mobil dosya ayrı yayınla geliyor; varsa birebir aynı olmalı.
  it.skipIf(!existsSync("mobile/assets/tr_provinces.json"))("mobil uygulama aynı sınır dosyasını kullanır", () => {
    expect(read("mobile/assets/tr_provinces.json")).toBe(read("src/lib/tr-provinces.json"));
  });
});

describe("renk basamakları", () => {
  it("yuvarlak sayıya çeker", () => {
    expect([1, 3, 4, 45, 140, 260, 900].map(niceNumber)).toEqual([1, 2, 5, 50, 100, 200, 1000]);
  });

  it("eşikler verinin dağılımına uyar, artan ve tekrarsızdır", () => {
    const steps = countSteps(Array.from({ length: 81 }, (_, i) => (i + 1) * 10));
    expect(steps).toEqual([...new Set(steps)].sort((a, b) => a - b));
    expect(steps.length).toBeGreaterThanOrEqual(3);
    expect(countSteps([])).toEqual([]);
    expect(countSteps([1, 1, 1])).toEqual([]);
  });

  it("ilan yoksa 0, varsa en az 1", () => {
    expect(stepOf(0, [10, 50])).toBe(0);
    expect([1, 10, 49, 50, 900].map((n) => stepOf(n, [10, 50]))).toEqual([1, 2, 2, 3, 3]);
  });
});

describe("daireler", () => {
  const at = (p: { x: number; y: number }) => p;

  it("değen ilçeler kalabalık olanda birleşir, uzaktaki ayrı kalır", () => {
    const merged = mergeBubbles(
      [
        { id: "küçük", count: 5, x: 10, y: 0 },
        { id: "büyük", count: 900, x: 0, y: 0 },
        { id: "uzak", count: 40, x: 300, y: 0 },
      ],
      at
    );
    expect(merged.map((b) => [b.lead.id, b.count, b.members.length])).toEqual([
      ["büyük", 905, 2],
      ["uzak", 40, 1],
    ]);
  });

  it("toplam ilan sayısı birleşmede kaybolmaz", () => {
    const items = Array.from({ length: 60 }, (_, i) => ({ count: i + 1, x: (i * 37) % 200, y: (i * 53) % 150 }));
    expect(mergeBubbles(items, at).reduce((sum, b) => sum + b.count, 0)).toBe(60 * 61 / 2);
  });

  it("yarıçap sayıyla büyür, sınırı aşmaz", () => {
    expect(bubbleRadius(1)).toBe(13);
    expect(bubbleRadius(300)).toBeGreaterThan(bubbleRadius(30));
    expect(bubbleRadius(10_000_000)).toBe(32);
  });
});

it("ilçe adı komşu daireye değiyorsa yazılmaz", () => {
  const b = (x: number, y: number) => ({ lead: null, members: [], count: 1, x, y, r: 15 });
  expect([...bubbleNames([b(0, 0), b(0, 34), b(200, 0)], () => 50)]).toEqual([1, 2]);
});

it("çakışan etiket atlanır, sıradaki yer bulursa yazılır", () => {
  const box = (x: number) => ({ x, y: 0, width: 40, height: 20 });
  expect(pickLabels([box(0), box(30), box(60)])).toEqual([0, 2]);
});

it("il toplamı ilçelerin toplamıdır, en düşük fiyatta sıfır sayılmaz", () => {
  const c = (city: string, count: number, minPrice: number) => ({ key: "", city, district: "", districtLabel: "", lat: 0, lng: 0, count, minPrice, level: "district" as const });
  expect(cityTotals([c("Ankara", 3, 0), c("İzmir", 9, 50), c("Ankara", 4, 90)])).toEqual([
    { city: "İzmir", count: 9, minPrice: 50 },
    { city: "Ankara", count: 7, minPrice: 90 },
  ]);
});
