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

  it("ağır işleri (200 ms üstü) şu anki pencereye yazar, kısaları atar", () => {
    const probe = startRuntimeProbe();
    probe.note("kisa:is", 50);
    probe.note("nearby:city|İstanbul", 3705);
    probe.note("map:default_clusters", 900);
    expect(probe.work.map((w) => w.label)).toEqual(["nearby:city|İstanbul", "map:default_clusters"]);
    // Taşma: pencere başına sınır aşılınca en uzunlar kalır.
    for (let i = 0; i < 40; i++) probe.note(`is:${i}`, 300 + i);
    expect(probe.work.length).toBeLessThanOrEqual(24);
    expect(probe.work.some((w) => w.label === "nearby:city|İstanbul")).toBe(true);
  });
});
