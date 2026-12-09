import { describe, expect, it } from "vitest";
import { runtimeStats, startRuntimeProbe } from "./runtime-stats";

describe("runtime-stats", () => {
  it("başlatılmadan null döner; başlatınca döngü gecikmesini görür, ikinci başlatma aynı ölçeri verir", async () => {
    expect(runtimeStats()).toBeNull();
    const probe = startRuntimeProbe();
    expect(startRuntimeProbe()).toBe(probe);

    // Olay döngüsünü ~80 ms kilitle: ölçer bu gecikmeyi görmeli.
    await new Promise((r) => setTimeout(r, 30));
    const until = Date.now() + 80;
    while (Date.now() < until) {
      // bilerek meşgul bekleme
    }
    await new Promise((r) => setTimeout(r, 40));

    const stats = runtimeStats();
    expect(stats).not.toBeNull();
    expect(stats!.eventLoop.overallMaxMs).toBeGreaterThanOrEqual(40);
    expect(stats!.gc.major).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(stats!.gc.recentMajor)).toBe(true);
  });
});
