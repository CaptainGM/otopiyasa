import { beforeEach, describe, expect, it, vi } from "vitest";

/** Kaynağın sayfaları: adres → gömülü veri (AbsolutePath + kategori ağacı). Listede olmayan adres 404 sayfasıdır. */
const pages = new Map<string, Record<string, unknown>>();
const fetched: string[] = [];

vi.mock("@/lib/scraper/browser-scrape", () => ({
  fetchPageWithBrowser: async (url: string) => {
    fetched.push(url);
    const path = url.replace("https://www.arabam.com/ikinci-el/", "");
    const model = pages.get(path);
    if (!model) return { status: 404, html: "<html>bulunamadı</html>" };
    return { status: 200, html: `<html><script>var model = ${JSON.stringify(model)};</script></html>` };
  },
  isCloudflareChallenge: () => false,
}));
vi.mock("@/lib/scraper/verify-listing", () => ({ waitForArabamTurn: async () => {} }));

import { clearCategoryTreeCache, resolveFromCategoryTree } from "./arabam-list-sweep";

const n = (Name: string, AbsoluteUrl: string, Level: number, SubCategories: unknown[] = []) => ({ Name, AbsoluteUrl, Level, Count: 5, SubCategories });
const page = (absolutePath: string, items: unknown[]) => ({ AbsolutePath: absolutePath, Total: 0, TotalPages: 0, Documents: [], CategoryFacets: [{ Items: [], MobileItems: items }] });

beforeEach(() => {
  pages.clear();
  fetched.length = 0;
  clearCategoryTreeCache();
  pages.set("otomobil", page("otomobil", [n("Otomobil", "otomobil", 1, [n("DS Automobiles", "otomobil/ds-automobiles", 2), n("MINI", "otomobil/mini", 2)])]));
  pages.set("arazi-suv-pick-up", page("arazi-suv-pick-up", [n("Arazi, SUV, Pick-up", "arazi-suv-pick-up", 1, [n("DS Automobiles", "arazi-suv-pick-up/ds-automobiles", 2)])]));
  pages.set(
    "otomobil/ds-automobiles",
    page("otomobil/ds-automobiles", [
      n("Otomobil", "otomobil", 1, [n("DS Automobiles", "otomobil/ds-automobiles", 2, [n("DS 4", "otomobil/ds-automobiles-ds-4", 3), n("DS 9", "otomobil/ds-automobiles-ds-9", 3)])]),
    ])
  );
  pages.set(
    "arazi-suv-pick-up/ds-automobiles",
    page("arazi-suv-pick-up/ds-automobiles", [
      n("Arazi, SUV, Pick-up", "arazi-suv-pick-up", 1, [n("DS Automobiles", "arazi-suv-pick-up/ds-automobiles", 2, [n("DS 7 Crossback", "arazi-suv-pick-up/ds-automobiles-ds-7-crossback", 3)])]),
    ])
  );
  pages.set(
    "otomobil/mini",
    page("otomobil/mini", [n("Otomobil", "otomobil", 1, [n("MINI", "otomobil/mini", 2, [n("Cooper", "otomobil/mini-cooper", 3), n("Cooper Countryman", "otomobil/mini-cooper-countryman", 3)])])])
  );
});

describe("resolveFromCategoryTree", () => {
  it("adı farklı yazılmış markanın model sayfasını kategori sayfasından bulur ve ağacı aynı markanın diğer ailelerine saklar", async () => {
    const counter = { requests: 0 };
    const first = await resolveFromCategoryTree({ brand: "DS", model: "DS4" }, ["otomobil", "arazi-suv-pick-up"], counter);
    expect(first).toEqual({ kind: "ok", node: expect.objectContaining({ path: "otomobil/ds-automobiles-ds-4" }) });
    // tahmini marka adresi (404) + kategori sayfası + kaynağın marka sayfası
    expect(counter.requests).toBe(3);

    const again = { requests: 0 };
    const second = await resolveFromCategoryTree({ brand: "DS", model: "DS9" }, ["otomobil", "arazi-suv-pick-up"], again);
    expect(second).toEqual({ kind: "ok", node: expect.objectContaining({ path: "otomobil/ds-automobiles-ds-9" }) });
    expect(again.requests).toBe(0);
  });

  it("ilk kategoride yoksa ikinci kategorinin marka sayfasına bakar", async () => {
    const counter = { requests: 0 };
    const res = await resolveFromCategoryTree({ brand: "DS", model: "7 Crossback" }, ["otomobil", "arazi-suv-pick-up"], counter);
    expect(res).toEqual({ kind: "ok", node: expect.objectContaining({ path: "arazi-suv-pick-up/ds-automobiles-ds-7-crossback" }) });
  });

  it("'sonu bizim ad' kuralını yalnızca hiçbir kategoride aynı ad yoksa uygular", async () => {
    const res = await resolveFromCategoryTree({ brand: "Mini", model: "Countryman" }, ["arazi-suv-pick-up", "otomobil"], { requests: 0 });
    expect(res).toEqual({ kind: "ok", node: expect.objectContaining({ path: "otomobil/mini-cooper-countryman" }) });
  });

  it("bulamazsa null döner (aile 30 gün bekletilir), uydurma yol üretmez", async () => {
    const res = await resolveFromCategoryTree({ brand: "Mini", model: "John" }, ["otomobil"], { requests: 0 });
    expect(res).toEqual({ kind: "ok", node: null });
  });
});
