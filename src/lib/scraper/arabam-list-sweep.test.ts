import { describe, expect, it } from "vitest";
import { Types } from "mongoose";
import {
  LIST_STALE_MS,
  LIST_SWEEP,
  SWEEP_MAX_SPAN_MS,
  familyKeyOf,
  findBrandNodes,
  findModelNode,
  listSlug,
  matchModelPath,
  neededListCheck,
  needsListCheckExpr,
  pickFamily,
  pickListMissing,
  skipMsForError,
  sweepCompleteForMissing,
  sweepRatio,
} from "./arabam-list-sweep";
import type { ArabamCategoryNode, ArabamListDoc, ArabamListPage } from "./arabam-list";

const fam = (over: Record<string, unknown>) =>
  ({ key: "k", brand: "Chevrolet", model: "Captiva", unverified: 0, ours: 0, nextPage: 1, pagesFetched: 0, matched: 0, total: null, ...over }) as any;

const now = new Date("2026-10-06T12:00:00Z");

describe("sweepRatio / pickFamily", () => {
  it("kaynakta bizim ilan oranı yüksek olan aileyi seçer", () => {
    const captiva = fam({ key: "captiva", unverified: 300, total: 614 });
    const egea = fam({ key: "egea", unverified: 520, total: 8008 });
    expect(sweepRatio(captiva)).toBeCloseTo(300 / 614);
    expect(pickFamily([egea, captiva], now)?.key).toBe("captiva");
  });

  it("oranı ilan sayfası kontrolünden düşük aileyi taramaz", () => {
    const huge = fam({ key: "x", unverified: 100, total: 100 / (LIST_SWEEP.minRatio / 2) });
    expect(pickFamily([huge], now)).toBeNull();
  });

  it("toplamı bilinmeyen aile yeterince doğrulanmamış ilanı varsa bir kez denenir", () => {
    expect(pickFamily([fam({ key: "yeni", unverified: LIST_SWEEP.minUnverifiedToProbe })], now)?.key).toBe("yeni");
    expect(pickFamily([fam({ key: "az", unverified: LIST_SWEEP.minUnverifiedToProbe - 1 })], now)).toBeNull();
  });

  it("bekleme süresindeki ve plan kaydını seçmez", () => {
    const waiting = fam({ key: "a", unverified: 300, total: 600, skipUntil: new Date(now.getTime() + 1000) });
    const plan = fam({ key: "__plan__", unverified: 999, total: 1000 });
    expect(pickFamily([waiting, plan], now)).toBeNull();
    const expired = fam({ key: "a", unverified: 300, total: 600, skipUntil: new Date(now.getTime() - 1000) });
    expect(pickFamily([expired], now)?.key).toBe("a");
  });
});

describe("matchModelPath", () => {
  const page = (paths: (string | null)[]): ArabamListPage => ({
    docs: paths.map((modelPath, i) => ({ id: String(40000000 + i), modelPath }) as ArabamListDoc),
    total: paths.length,
    totalPages: 1,
    bodyTypes: [],
  });

  it("tüm ilanlar aynı model yolundaysa yolu döndürür", () => {
    expect(matchModelPath(page(["arazi-suv-pick-up/chevrolet-captiva", "arazi-suv-pick-up/chevrolet-captiva"]), "Chevrolet", "Captiva")).toBe(
      "arazi-suv-pick-up/chevrolet-captiva"
    );
  });

  it("markanın genel sayfasına ya da başka modele düşen sayfayı reddeder", () => {
    expect(matchModelPath(page(["otomobil/chevrolet-aveo", "otomobil/chevrolet-cruze"]), "Chevrolet", "Captiva")).toBeNull();
    expect(matchModelPath(page(["otomobil/chevrolet-aveo"]), "Chevrolet", "Captiva")).toBeNull();
    expect(matchModelPath(page([]), "Chevrolet", "Captiva")).toBeNull();
  });

  it("kaynağın kısalttığı model adını kabul eder", () => {
    expect(matchModelPath(page(["otomobil/mercedes-benz-c"]), "Mercedes-Benz", "C Serisi")).toBe("otomobil/mercedes-benz-c");
    expect(matchModelPath(page(["otomobil/bmw-3-serisi"]), "BMW", "3 Serisi")).toBe("otomobil/bmw-3-serisi");
  });

  it("ayrı araç olan kolun sayfası kısa ada düşerse kabul etmez", () => {
    expect(matchModelPath(page(["otomobil/toyota-corolla"]), "Toyota", "Corolla Cross")).toBeNull();
  });
});

describe("skipMsForError", () => {
  it("art arda yönlendirme ve 404 veren sayfayı uzun süre bekletir", () => {
    expect(skipMsForError("page.goto: net::ERR_TOO_MANY_REDIRECTS at https://www.arabam.com/ikinci-el/otomobil/tesla-model-y")).toBe(LIST_SWEEP.brokenPageRetryMs);
    expect(skipMsForError("HTTP 404")).toBe(LIST_SWEEP.brokenPageRetryMs);
  });

  it("diğer hatalarda kısa süre bekletir ama aileyi yine de sıradan çıkarır", () => {
    expect(skipMsForError("Timeout 30000ms exceeded")).toBe(LIST_SWEEP.errorRetryMs);
    expect(LIST_SWEEP.errorRetryMs).toBeGreaterThan(0);
    expect(LIST_SWEEP.errorRetryMs).toBeLessThan(LIST_SWEEP.brokenPageRetryMs);
  });
});

/** needsListCheckExpr'i belge üstünde değerlendirir (yalnızca kullandığı $or/$and/$not/$ifNull/$in/$lt işleçleri). */
function evalExpr(expr: any, doc: Record<string, any>): any {
  if (typeof expr === "string" && expr.startsWith("$")) return doc[expr.slice(1)];
  if (expr === null || typeof expr !== "object" || expr instanceof Date || Array.isArray(expr)) return Array.isArray(expr) ? expr.map((e) => evalExpr(e, doc)) : expr;
  const [op, arg] = Object.entries(expr)[0] as [string, any];
  if (op === "$or") return arg.some((e: any) => evalExpr(e, doc));
  if (op === "$and") return arg.every((e: any) => evalExpr(e, doc));
  if (op === "$not") return !evalExpr(arg[0], doc);
  if (op === "$ifNull") return evalExpr(arg[0], doc) ?? evalExpr(arg[1], doc);
  if (op === "$in") return (evalExpr(arg[1], doc) as unknown[]).includes(evalExpr(arg[0], doc));
  if (op === "$lt") return evalExpr(arg[0], doc) < evalExpr(arg[1], doc);
  throw new Error(`işleç yok: ${op}`);
}

describe("needsListCheckExpr", () => {
  const verifiedGear = { featuresVerifiedAt: new Date(now.getTime() - 30 * 86400_000), verifiedFeatures: ["transmission"] };
  it("vitesi doğrulanmış ama 7+ gündür canlı teyit edilmemiş ilanı liste taramasına sayar (kasım ortasından beri sayılmıyordu)", () => {
    expect(evalExpr(needsListCheckExpr(now), { ...verifiedGear, lastVerifiedAt: new Date(now.getTime() - LIST_STALE_MS - 60_000) })).toBe(true);
    expect(evalExpr(needsListCheckExpr(now), { ...verifiedGear })).toBe(true);
  });
  it("yakında teyit edilmiş ve vitesi doğrulanmış ilanı saymaz; vitesi doğrulanmamışı yine sayar", () => {
    expect(evalExpr(needsListCheckExpr(now), { ...verifiedGear, lastVerifiedAt: new Date(now.getTime() - 86400_000) })).toBe(false);
    expect(evalExpr(needsListCheckExpr(now), { lastVerifiedAt: new Date(now.getTime() - 86400_000) })).toBe(true);
  });
});

describe("listSlug", () => {
  it("Türkçe dışı aksanları da atar (C-Elysée ailesinin adresi 'c-elys-e' oluyordu)", () => {
    expect(listSlug("C-Elysée")).toBe("c-elysee");
    expect(listSlug("Şahin")).toBe("sahin");
    expect(listSlug("Mercedes-Benz")).toBe("mercedes-benz");
  });
});

describe("kategori ağacından marka/model bulma", () => {
  const node = (level: number, name: string, path: string): ArabamCategoryNode => ({ level, name, path, count: 10 });
  const root = [
    node(1, "Otomobil", "otomobil"),
    node(2, "Citroen", "otomobil/citroen"),
    node(2, "DS Automobiles", "otomobil/ds-automobiles"),
    node(2, "Dacia", "otomobil/dacia"),
    node(2, "Ssangyong", "otomobil/ssangyong"),
  ];

  it("markayı aynı addan, takma addan ya da kaynağın uzun adından bulur", () => {
    expect(findBrandNodes(root, "Citroen").map((n) => n.path)).toEqual(["otomobil/citroen"]);
    expect(findBrandNodes(root, "DS").map((n) => n.path)).toEqual(["otomobil/ds-automobiles"]);
    expect(findBrandNodes(root, "KG Mobility").map((n) => n.path)).toEqual(["otomobil/ssangyong"]);
    expect(findBrandNodes(root, "Tesla")).toEqual([]);
  });

  const models = [
    node(3, "C-Elysée", "otomobil/citroen-c-elysee"),
    node(3, "DS 7 Crossback", "arazi-suv-pick-up/ds-automobiles-ds-7-crossback"),
    node(3, "DS 4", "otomobil/ds-automobiles-ds-4"),
    node(3, "G", "arazi-suv-pick-up/mercedes-benz-g"),
    node(3, "Cooper Countryman", "otomobil/mini-cooper-countryman"),
    node(3, "Corolla Cross", "arazi-suv-pick-up/toyota-corolla-cross"),
    node(3, "Ioniq 5", "arazi-suv-pick-up/hyundai-ioniq-5"),
    node(3, "Ioniq 6", "otomobil/hyundai-ioniq-6"),
  ];

  it("aynı adı aksan, tire ve 'Serisi' farkı gözetmeden bulur", () => {
    expect(findModelNode(models, "Citroen", "C-Elysée")?.path).toBe("otomobil/citroen-c-elysee");
    expect(findModelNode(models, "Mercedes-Benz", "G Serisi")?.path).toBe("arazi-suv-pick-up/mercedes-benz-g");
    expect(findModelNode(models, "DS", "DS4")?.path).toBe("otomobil/ds-automobiles-ds-4");
  });

  it("kaynağın marka ön ekiyle yazdığı modeli bulur", () => {
    expect(findModelNode(models, "DS", "7 Crossback")?.path).toBe("arazi-suv-pick-up/ds-automobiles-ds-7-crossback");
  });

  it("'sonu bizim ad' kuralı yalnızca istenince ve tek adayda uygulanır", () => {
    expect(findModelNode(models, "Mini", "Countryman")).toBeNull();
    expect(findModelNode(models, "Mini", "Countryman", { allowSuffix: true })?.path).toBe("otomobil/mini-cooper-countryman");
  });

  it("sonuna kelime eklenmiş başka aracı (Corolla Cross, Ioniq 5) eşleştirmez", () => {
    expect(findModelNode(models, "Toyota", "Corolla", { allowSuffix: true })).toBeNull();
    expect(findModelNode(models, "Hyundai", "Ioniq", { allowSuffix: true })).toBeNull();
  });

  it("marka adıyla aynı ya da boş model adını aramaz", () => {
    expect(findModelNode([node(3, "SsangYong", "otomobil/ssangyong-x")], "SsangYong", "SsangYong")).toBeNull();
    expect(findModelNode(models, "Citroen", "")).toBeNull();
  });
});

describe("listede görünmeyen ilanlar", () => {
  it("tur eksiksizse hüküm verir: 1. sayfadan başlamış, toplamın %90'ı görülmüş, 3 günden kısa sürmüş", () => {
    const startedAt = new Date(now.getTime() - 60 * 60_000);
    expect(sweepCompleteForMissing({ startedAt, seen: 95, total: 100 }, now)).toBe(true);
    expect(sweepCompleteForMissing({ startedAt, seen: 60, total: 100 }, now)).toBe(false); // kaynak sayfa sınırı ya da atlanan sayfa
    expect(sweepCompleteForMissing({ startedAt: null, seen: 95, total: 100 }, now)).toBe(false); // tur 1. sayfadan başlamadı
    expect(sweepCompleteForMissing({ startedAt, seen: 0, total: 0 }, now)).toBe(false);
    expect(sweepCompleteForMissing({ startedAt: new Date(now.getTime() - SWEEP_MAX_SPAN_MS - 1), seen: 100, total: 100 }, now)).toBe(false);
  });

  it("aile üyeliği plandaki anahtarla seçilir; benzer adlı başka model ve başka üst kategori hüküm dışı", () => {
    const id = () => new Types.ObjectId();
    const corolla = { _id: id(), brand: "Toyota", model: "Corolla 1.6", vehicleClass: "otomobil" };
    const cross = { _id: id(), brand: "Toyota", model: "Corolla Cross", vehicleClass: "otomobil" };
    const suv = { _id: id(), brand: "Toyota", model: "Corolla", vehicleClass: "suv-pickup" };
    const key = familyKeyOf("Toyota", "Corolla")!;
    expect(key).toBeTruthy();
    expect(pickListMissing([corolla, cross, suv], key, "otomobil")).toEqual([corolla._id]);
  });

  it("liste sayfasında görülen ilanın kontrol bekleyip beklemediği (verim ölçüsü)", () => {
    const geared = { featuresVerifiedAt: new Date(now.getTime() - 30 * 86400_000), verifiedFeatures: ["transmission"] };
    expect(neededListCheck({ ...geared, lastVerifiedAt: new Date(now.getTime() - 86400_000) }, now)).toBe(false);
    expect(neededListCheck({ ...geared, lastVerifiedAt: new Date(now.getTime() - LIST_STALE_MS - 60_000) }, now)).toBe(true);
    expect(neededListCheck({ lastVerifiedAt: new Date(now.getTime() - 86400_000) }, now)).toBe(true);
  });

  it("yarıda kalmış yeni tur, orandan bağımsız önce bitirilir; 3 günü geçen tur önceliğini kaybeder", () => {
    const fresh = fam({ key: "yarim", path: "otomobil/x-y", nextPage: 3, unverified: 0, total: 100, sweepStartedAt: new Date(now.getTime() - 3600_000) });
    const better = fam({ key: "iyi", unverified: 300, total: 600 });
    expect(pickFamily([better, fresh], now)?.key).toBe("yarim");
    const stale = fam({ ...fresh, key: "eski", sweepStartedAt: new Date(now.getTime() - SWEEP_MAX_SPAN_MS - 1) });
    expect(pickFamily([better, stale], now)?.key).toBe("iyi");
  });
});
