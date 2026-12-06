import { describe, expect, it } from "vitest";
import { parseFormPredictInput } from "./predict-form-input";

describe("parseFormPredictInput", () => {
  it("vites ve yakıt beyaz listeden geçer; tanınmayan değer yok sayılır", () => {
    expect(parseFormPredictInput({ transmission: "Otomatik", fuelType: "Dizel" }).features).toEqual({ transmission: "Otomatik", fuelType: "Dizel" });
    expect(parseFormPredictInput({ transmission: "DSG", fuelType: "LPG" }).features).toEqual({ transmission: "Otomatik", fuelType: "LPG & Benzin" });
    expect(parseFormPredictInput({ transmission: "uçan", fuelType: "nükleer" }).features).toBeUndefined();
    expect(parseFormPredictInput({}).features).toBeUndefined();
  });

  it("paket anahtarı yalnızca küçük harf, rakam ve tireyse kabul edilir", () => {
    expect(parseFormPredictInput({ variant: "fiat-egea-1-4-fire-easy" }).variant).toBe("fiat-egea-1-4-fire-easy");
    expect(parseFormPredictInput({ variant: "Fiat Egea <script>" }).variant).toBeNull();
    expect(parseFormPredictInput({ variant: "a".repeat(200) }).variant).toBeNull();
    expect(parseFormPredictInput({ variant: 12 }).variant).toBeNull();
  });

  it("parça şemasından değişen, boyalı ve lokal boyalı adetleri ayrı sayılır; parça adı kimlikten gelir", () => {
    const form = parseFormPredictInput({
      condition: "painted",
      parts: [
        { id: "kaput", state: "degisen" },
        { id: "sol_on_kapi", state: "boyali" },
        { id: "sag_on_kapi", state: "boyali" },
        { id: "tavan", state: "lokal" },
        { id: "kaput", state: "boyali" },
        { id: "uydurma_parca", state: "degisen" },
        { id: "bagaj", state: "eritilmis" },
      ],
    });
    expect(form.damage).toEqual({ changedParts: 1, paintedParts: 2, localParts: 1, paintUnknown: 0 });
    expect(form.paintSummary).toBe("1 değişen, 2 boyalı, 1 lokal boyalı");
    expect(form.damageParts).toEqual([
      { name: "Ön Kaput", state: "Değişmiş" },
      { name: "Sol Ön Kapı", state: "Boyanmış" },
      { name: "Sağ Ön Kapı", state: "Boyanmış" },
      { name: "Tavan", state: "Lokal Boyanmış" },
    ]);
  });

  it("şemada parça işaretliyse araç temiz sayılmaz; ağır hasar beyanı korunur", () => {
    expect(parseFormPredictInput({ condition: "clean", parts: [{ id: "kaput", state: "lokal" }] }).condition).toBe("painted");
    expect(parseFormPredictInput({ condition: "damaged", parts: [{ id: "kaput", state: "degisen" }] }).condition).toBe("damaged");
  });

  it("şema boşsa adet uydurulmaz: boyalı seçimde hasar adedi verilmez, temiz seçimde sıfırdır", () => {
    const painted = parseFormPredictInput({ condition: "painted", parts: [] });
    expect(painted.damage).toBeUndefined();
    expect(painted.damageParts).toBeNull();
    expect(painted.paintSummary).toBeNull();
    expect(parseFormPredictInput({ condition: "clean" }).damage).toEqual({ changedParts: 0, paintedParts: 0, localParts: 0, paintUnknown: 0 });
  });
});
