import { describe, expect, it } from "vitest";
import { accuracyInputLevel, predictionAccuracy } from "./prediction-accuracy";

describe("predictionAccuracy", () => {
  it("emsal sayısına göre kademe; şema ve paket girilince ölçülen isabet daha yüksek", () => {
    const temel = predictionAccuracy(40, "segment")!;
    const paket = predictionAccuracy(40, "segment", "paket")!;
    expect(temel.level).toBe("yuksek");
    expect(temel.input).toBe("temel");
    expect(paket.within10Pct).toBeGreaterThan(temel.within10Pct);
    expect(predictionAccuracy(12, "segment")!.level).toBe("orta");
    expect(predictionAccuracy(3, "segment")!.level).toBe("sinirli");
    expect(predictionAccuracy(1, "segment")!.level).toBe("dusuk");
  });

  it("emsalsiz ya da ortalamaya düşen tahminde isabet uydurulmaz", () => {
    expect(predictionAccuracy(0, "brand")).toBeNull();
    expect(predictionAccuracy(50, "average")).toBeNull();
  });

  it("paket tek başına ölçülmediği için şema olmadan temel düzey kullanılır", () => {
    expect(accuracyInputLevel({ partsMarked: false, variant: true })).toBe("temel");
    expect(accuracyInputLevel({ partsMarked: true, variant: false })).toBe("sema");
    expect(accuracyInputLevel({ partsMarked: true, variant: true })).toBe("paket");
  });
});
