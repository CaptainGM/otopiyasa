import { describe, expect, it } from "vitest";
import { LIST_STALE_MS, LIST_SWEEP, matchModelPath, needsListCheckExpr, pickFamily, skipMsForError, sweepRatio } from "./arabam-list-sweep";
import type { ArabamListDoc, ArabamListPage } from "./arabam-list";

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
