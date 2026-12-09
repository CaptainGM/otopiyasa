import { constants, monitorEventLoopDelay, PerformanceObserver, type IntervalHistogram } from "node:perf_hooks";

/**
 * Süreç sağlığı (yönetici önbellek ucu için): olay döngüsü gecikmesi ve çöp toplama (GC) duraklamaları.
 *
 * Render'ın 0,1 çekirdeğinde ara ara 2-3,5 sn'lik beklemeler görülüyordu (9 Ara 2026: 23 dk boşta kalınca ilk turda
 * önemsiz /api/app-version 3,5 sn, hemen ardından 74 ms). Kaynağın arka plan yenilemesi mi (döngü gecikmesi yüksek,
 * büyük GC yok) yoksa büyük çöp toplama mı (büyük GC süresi döngü gecikmesine yakın) olduğunu ayırmak için. İkisi de
 * duvar saatiyle ölçülür, işlemci kısıtlamasında geçen bekleme dahildir.
 */
interface RuntimeProbe {
  loop: IntervalHistogram;
  overallMaxMs: number;
  /** 10 sn'lik pencereler: her pencerenin en uzun döngü gecikmesi (son 60 pencere = 10 dk). */
  windows: Array<{ at: number; maxMs: number; p99Ms: number }>;
  gc: { minor: number; major: number; majorTotalMs: number; majorMaxMs: number; recentMajor: Array<{ at: number; ms: number }> };
}

declare global {
  var __otopiyasa_runtime_probe: RuntimeProbe | undefined;
}

const WINDOW_MS = 10_000;
const MAX_WINDOWS = 60;
const MAX_RECENT_GC = 30;
const nsToMs = (ns: number) => Math.round(ns / 1e5) / 10;

/** Sunucu açılışında bir kez başlatılır (instrumentation.ts); tekrar çağrı aynı ölçeri döndürür. */
export function startRuntimeProbe(): RuntimeProbe {
  if (globalThis.__otopiyasa_runtime_probe) return globalThis.__otopiyasa_runtime_probe;

  const loop = monitorEventLoopDelay({ resolution: 20 });
  loop.enable();
  const probe: RuntimeProbe = {
    loop,
    overallMaxMs: 0,
    windows: [],
    gc: { minor: 0, major: 0, majorTotalMs: 0, majorMaxMs: 0, recentMajor: [] },
  };

  const timer = setInterval(() => {
    const maxMs = nsToMs(loop.max);
    probe.windows.push({ at: Date.now(), maxMs, p99Ms: nsToMs(loop.percentile(99)) });
    if (probe.windows.length > MAX_WINDOWS) probe.windows.shift();
    probe.overallMaxMs = Math.max(probe.overallMaxMs, maxMs);
    loop.reset();
  }, WINDOW_MS);
  timer.unref?.();

  try {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const kind = (entry as { detail?: { kind?: number }; kind?: number }).detail?.kind ?? (entry as { kind?: number }).kind;
        if (kind !== constants.NODE_PERFORMANCE_GC_MAJOR) {
          probe.gc.minor++;
          continue;
        }
        const ms = Math.round(entry.duration);
        probe.gc.major++;
        probe.gc.majorTotalMs += ms;
        probe.gc.majorMaxMs = Math.max(probe.gc.majorMaxMs, ms);
        probe.gc.recentMajor.push({ at: Date.now(), ms });
        if (probe.gc.recentMajor.length > MAX_RECENT_GC) probe.gc.recentMajor.shift();
      }
    });
    observer.observe({ entryTypes: ["gc"] });
  } catch {
    // GC gözlemi desteklenmiyorsa yalnız döngü gecikmesi tutulur.
  }

  globalThis.__otopiyasa_runtime_probe = probe;
  return probe;
}

/** Ölçer başlatılmamışsa null (geliştirme sunucusu, derleme). */
export function runtimeStats() {
  const probe = globalThis.__otopiyasa_runtime_probe;
  if (!probe) return null;
  const now = Date.now();
  return {
    eventLoop: {
      overallMaxMs: Math.max(probe.overallMaxMs, nsToMs(probe.loop.max)),
      currentWindowMaxMs: nsToMs(probe.loop.max),
      windows: probe.windows.slice(-30).map((w) => ({ agoSec: Math.round((now - w.at) / 1000), maxMs: w.maxMs, p99Ms: w.p99Ms })),
    },
    gc: {
      ...probe.gc,
      recentMajor: probe.gc.recentMajor.map((g) => ({ agoSec: Math.round((now - g.at) / 1000), ms: g.ms })),
    },
  };
}
