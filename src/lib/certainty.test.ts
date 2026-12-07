import { describe, expect, it } from "vitest";
import { horsepowerText, isCertainEquipmentSource, isCertainSpec, isFilledField } from "./certainty";

describe("isCertainSpec (alan bazında)", () => {
  it("ilanın kendi değeri, eşdeğer ilanlar ve resmi site kesin; katalog ve türetilmiş tahmin", () => {
    const specs = {
      specSource: "derived",
      fieldSource: { fuelTank: "equivalent", acceleration: "derived", torque: "web", topSpeed: "catalog", curbWeight: "listing" },
    } as const;
    expect(isCertainSpec(specs, "fuelTank")).toBe(true);
    expect(isCertainSpec(specs, "torque")).toBe(true);
    expect(isCertainSpec(specs, "curbWeight")).toBe(true);
    expect(isCertainSpec(specs, "acceleration")).toBe(false);
    expect(isCertainSpec(specs, "topSpeed")).toBe(false);
  });

  it("alan kaynağı yoksa bloğun kaynağına bakılır", () => {
    expect(isCertainSpec({ specSource: "web" }, "acceleration")).toBe(true);
    expect(isCertainSpec({ specSource: "listing" }, "torque")).toBe(true);
    expect(isCertainSpec({ specSource: "catalog" }, "torque")).toBe(false);
    expect(isCertainSpec(null, "torque")).toBe(false);
  });
});

describe("isCertainEquipmentSource", () => {
  it("ilan ve yasal zorunluluk kesin; paket payı, kural ve dayanaksız tahmin", () => {
    expect(isCertainEquipmentSource("ilan")).toBe(true);
    expect(isCertainEquipmentSource("mevzuat")).toBe(true);
    expect(isCertainEquipmentSource("paket")).toBe(false);
    expect(isCertainEquipmentSource("kural")).toBe(false);
    expect(isCertainEquipmentSource(undefined)).toBe(false);
  });
});

describe("horsepowerText", () => {
  it("kaynağın aralığı aralık olarak yazılır", () => {
    expect(horsepowerText({ horsepower: 101, horsepowerRange: [101, 125] }, "otomerkezi")).toBe("101–125 HP");
    expect(horsepowerText({ horsepower: 50, horsepowerRange: [0, 50] }, "arabam")).toBe("50 HP'ye kadar");
  });

  it("eski kayıttaki alt sınır aralık sayılır; tam değer ve başka kaynak olduğu gibi", () => {
    expect(horsepowerText({ horsepower: 101 }, "arabam")).toBe("101–125 HP");
    expect(horsepowerText({ horsepower: 115 }, "arabam")).toBe("115 HP");
    expect(horsepowerText({ horsepower: 101 }, "otokoc")).toBe("101 HP");
  });

  it("doldurulmuş değer tam sayıdır; bilinmeyen null", () => {
    expect(horsepowerText({ horsepower: 115, horsepowerRange: [101, 125], filledFrom: { horsepower: "esdeger" } }, "arabam")).toBe("115 HP");
    expect(horsepowerText({ horsepower: 101, filledFrom: { horsepower: null } }, "arabam")).toBe("101–125 HP");
    expect(horsepowerText({ horsepower: 0 }, "arabam")).toBeNull();
    expect(horsepowerText(null, "arabam")).toBeNull();
  });
});

describe("isFilledField", () => {
  it("boş ya da null işaret doldurulmamış demektir", () => {
    expect(isFilledField({ filledFrom: { fuelTank: "esdeger" } }, "fuelTank")).toBe(true);
    expect(isFilledField({ filledFrom: { fuelTank: null } }, "fuelTank")).toBe(false);
    expect(isFilledField({}, "horsepower")).toBe(false);
  });
});
