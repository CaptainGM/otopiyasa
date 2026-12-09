import { beforeEach, describe, expect, it } from "vitest";
import { markReady, READY_CAP_SEC, readiness, resetReadinessForTest } from "./readiness";

beforeEach(() => resetReadinessForTest());

describe("readiness", () => {
  it("ısıtma bitene kadar hazır değil", () => {
    expect(readiness(5)).toMatchObject({ ready: false });
  });

  it("ısıtma bitince hazır ve bir daha geri dönmez", () => {
    markReady("isitma-bitti");
    expect(readiness(6)).toMatchObject({ ready: true, reason: "isitma-bitti" });
    markReady("baska");
    expect(readiness(7)).toMatchObject({ ready: true, reason: "isitma-bitti" });
  });

  it("ısıtma takılsa da süre sınırında hazır sayılır (Render'ın 60 sn yeniden başlatma kuralının altında)", () => {
    expect(READY_CAP_SEC).toBeLessThan(60);
    expect(readiness(READY_CAP_SEC - 1).ready).toBe(false);
    expect(readiness(READY_CAP_SEC)).toMatchObject({ ready: true, reason: "sure-siniri" });
    expect(readiness(1).ready).toBe(true);
  });
});
