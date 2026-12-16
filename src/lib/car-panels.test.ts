import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CAR_PANELS, layoutSideLabels, leaderPath, mirrorPath, panelIdOf, panelStateOf, type PanelId } from "./car-panels";

/** Yoldaki noktaların kapladığı dikdörtgen (eğri kumanda noktaları dahil). */
function bounds(path: string) {
  const n = path.match(/-?\d+(\.\d+)?/g)!.map(Number);
  const xs = n.filter((_, i) => i % 2 === 0);
  const ys = n.filter((_, i) => i % 2 === 1);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

describe("araç parça çizimi", () => {
  it("etiket çizgisinin ucu kendi parçasının içinde", () => {
    for (const panel of CAR_PANELS) {
      const b = bounds(panel.path);
      expect(panel.pin.x, panel.id).toBeGreaterThan(b.x0);
      expect(panel.pin.x, panel.id).toBeLessThan(b.x1);
      expect(panel.pin.y, panel.id).toBeGreaterThan(b.y0);
      expect(panel.pin.y, panel.id).toBeLessThan(b.y1);
    }
  });

  it("sağ taraf solun aynası; iki kez aynalanan yol kendisine döner", () => {
    const left = bounds(CAR_PANELS.find((p) => p.id === "sol_on_kapi")!.path);
    const right = bounds(CAR_PANELS.find((p) => p.id === "sag_on_kapi")!.path);
    expect(right.x0).toBeCloseTo(340 - left.x1);
    expect(right.y0).toBe(left.y0);
    const path = "M10 20 L30 40 C1 2 3 4 5 6 Z";
    expect(mirrorPath(mirrorPath(path)).replace(/\s+/g, "")).toBe(path.replace(/\s+/g, ""));
  });

  it("mobil uygulamadaki yollar web ile aynı", () => {
    const file = "mobile/lib/widgets/car_panel_map.dart";
    if (!existsSync(file)) return;
    const dart = readFileSync(file, "utf8");
    for (const panel of CAR_PANELS.filter((p) => !p.id.startsWith("sag_"))) expect(dart, panel.id).toContain(panel.path);
  });
});

describe("parça adı → şemadaki yer", () => {
  it.each<[string, PanelId | null]>([
    ["Motor Kaputu", "kaput"],
    ["Kaput", "kaput"],
    ["Arka Kaput", "bagaj"],
    ["Bagaj Kaputu", "bagaj"],
    ["Bagaj Kapağı", "bagaj"],
    ["Tavan", "tavan"],
    ["Ön Tampon", "on_tampon"],
    ["Arka Tampon", "arka_tampon"],
    ["Sol Ön Çamurluk", "sol_on_camurluk"],
    ["Sağ Arka Çamurluk", "sag_arka_camurluk"],
    ["Sağ Ön Kapı", "sag_on_kapi"],
    ["Sol Arkı Kapı", "sol_arka_kapi"],
    ["Sol Önkapı", "sol_on_kapi"],
    ["Sol Ayna", "sol_ayna"],
    // Yeri bilinmeyen parça tahminle bir yere konmaz.
    ["Sol Marşpiyel", null],
    ["Sağ B Direği", null],
    ["Ön Çamurluk", null],
    ["Sol Kapı", null],
  ])("%s → %s", (name, id) => expect(panelIdOf(name)).toBe(id));

  it("durum adları", () => {
    expect(panelStateOf("Lokal Boyanmış")).toBe("lokal");
    expect(panelStateOf("Boyanmış")).toBe("boyali");
    expect(panelStateOf("Değişmiş")).toBe("degisen");
    expect(panelStateOf("Orijinal")).toBe("orijinal");
    expect(panelStateOf("Belirtilmemiş")).toBeNull();
  });
});

describe("etiket yerleşimi", () => {
  const area = { top: 74, bottom: 332, gap: 54 };
  const all = CAR_PANELS.map((p) => ({ id: p.id }));

  it("sol parça solda, sağ parça sağda; ortadakiler az dolu yana gider", () => {
    const rows = layoutSideLabels([{ id: "kaput" }, { id: "sag_on_kapi" }, { id: "sol_on_kapi" }, { id: "sag_arka_kapi" }] as { id: PanelId }[], area);
    const side = (id: string) => rows.find((r) => r.item.id === id)!.side;
    expect(side("sol_on_kapi")).toBe("left");
    expect(side("sag_on_kapi")).toBe("right");
    expect(side("kaput")).toBe("left");
  });

  it("bütün parçalar işaretliyken bile etiketler alanda kalır ve eşit aralıkla ayrılır", () => {
    const rows = layoutSideLabels(all, area);
    expect(rows).toHaveLength(CAR_PANELS.length);
    for (const side of ["left", "right"] as const) {
      const ys = rows.filter((r) => r.side === side).map((r) => r.y);
      const step = Math.min(area.gap, (area.bottom - area.top) / (ys.length - 1));
      for (let i = 0; i < ys.length; i++) {
        expect(ys[i]).toBeGreaterThanOrEqual(area.top - 0.01);
        expect(ys[i]).toBeLessThanOrEqual(area.bottom + 0.01);
        if (i > 0) expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(step - 0.01);
      }
    }
  });

  it("tek etiket parçasının hizasında durur", () => {
    const [row] = layoutSideLabels([{ id: "sol_arka_kapi" as PanelId }], area);
    expect(row.y).toBe(226);
    expect(leaderPath({ x: 98, y: row.y }, { x: 126, y: 226 })).toBe("M98 226 C113.4 226 110.6 226 126 226");
  });
});
