import { describe, expect, it, vi } from "vitest";
import { cached, invalidateCache, refreshesSettled, staleWindowFor } from "./cache";

describe("staleWindowFor", () => {
  const HOUR = 60 * 60 * 1000;
  it("pahalı ve uzun süreli kayıt 24 saat bayat sunulur", () => {
    expect(staleWindowFor(15 * 60 * 1000, 1300)).toBe(24 * HOUR);
    expect(staleWindowFor(5 * 60 * 1000, 500)).toBe(24 * HOUR);
  });
  it("ucuz ya da kısa süreli kayıt 5 dk'da kalır", () => {
    expect(staleWindowFor(15 * 60 * 1000, 120)).toBe(5 * 60 * 1000);
    // Kısa süreli kayıt (sayım, sağlık durumu) tazelik ister: pahalı olsa da uzatılmaz.
    expect(staleWindowFor(60 * 1000, 4000)).toBe(5 * 60 * 1000);
  });
  it("açıkça verilen pencereye dokunmaz", () => {
    expect(staleWindowFor(15 * 60 * 1000, 5000, 5 * 60 * 1000)).toBe(5 * 60 * 1000);
    expect(staleWindowFor(60 * 1000, 10, 6 * HOUR)).toBe(6 * HOUR);
  });
});

describe("cached", () => {
  it("pahalı kayıt boşta 20 dk'yı geçince silinmez, bayatı anında döner (eskiden 15 + 5 dk sonra siliniyordu)", async () => {
    vi.useFakeTimers();
    try {
      invalidateCache();
      let calls = 0;
      const slow = async () => {
        calls++;
        vi.advanceTimersByTime(800); // hesap 800 ms sürmüş gibi
        return calls;
      };
      expect(await cached("t:pahali", 15 * 60 * 1000, slow)).toBe(1);
      vi.advanceTimersByTime(3 * 60 * 60 * 1000); // 3 saat kimse bakmadı
      await cached("t:baska", 1000, async () => 0); // temizliği tetikler
      expect(await cached("t:pahali", 15 * 60 * 1000, slow)).toBe(1); // beklemeden bayat değer
      await vi.runAllTimersAsync();
      expect(calls).toBe(2); // arka planda yenilendi
    } finally {
      vi.useRealTimers();
    }
  });

  it("ucuz kayıt eskisi gibi 5 dk bayat pencereden sonra yeniden hesaplanır", async () => {
    vi.useFakeTimers();
    try {
      invalidateCache();
      let calls = 0;
      const cheap = async () => ++calls;
      expect(await cached("t:ucuz", 15 * 60 * 1000, cheap)).toBe(1);
      vi.advanceTimersByTime(3 * 60 * 60 * 1000);
      expect(await cached("t:ucuz", 15 * 60 * 1000, cheap)).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("aynı anda gelen ilk istekler hesabı bir kez yapar", async () => {
    invalidateCache();
    let calls = 0;
    const fn = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 20));
      return calls;
    };
    const results = await Promise.all([cached("t:ayni-anda", 60_000, fn), cached("t:ayni-anda", 60_000, fn), cached("t:ayni-anda", 60_000, fn)]);
    expect(results).toEqual([1, 1, 1]);
    expect(calls).toBe(1);
  });

  it("hesap hata verirse bekleyenler de hatayı alır, sonraki istek yeniden dener", async () => {
    invalidateCache();
    let calls = 0;
    const flaky = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 10));
      if (calls === 1) throw new Error("gecici");
      return calls;
    };
    const first = await Promise.allSettled([cached("t:hata", 60_000, flaky), cached("t:hata", 60_000, flaky)]);
    expect(first.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(await cached("t:hata", 60_000, flaky)).toBe(2);
  });

  it("aynı anahtar için fn'i bir kez çağırır (TTL içinde)", async () => {
    let calls = 0;
    const fn = async () => {
      calls++;
      return calls;
    };
    const a = await cached("t:1", 1000, fn);
    const b = await cached("t:1", 1000, fn);
    expect(a).toBe(1);
    expect(b).toBe(1); 
    expect(calls).toBe(1);
  });


  it("TTL dolunca eski değeri anında döndürüp arka planda tazeler", async () => {
    let calls = 0;
    const fn = async () => ++calls;

    expect(await cached("t:2", 1, fn)).toBe(1);
    await new Promise((r) => setTimeout(r, 5));

 
    expect(await cached("t:2", 1, fn)).toBe(1);
    expect(calls).toBe(2);

   
    await new Promise((r) => setTimeout(r, 10));
    expect(await cached("t:2", 60_000, fn)).toBe(2);
  });

  it("aynı anda tek bir arka plan tazelemesi başlatır", async () => {
    let calls = 0;
    const fn = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 20));
      return calls;
    };
    await cached("t:swr", 1, fn);
    await new Promise((r) => setTimeout(r, 5));

  
    await Promise.all([cached("t:swr", 1, fn), cached("t:swr", 1, fn), cached("t:swr", 1, fn)]);
    expect(calls).toBe(2);
  });

  it("arka plan yenilemeleri sırayla çalışır: ikinci yenileme ilki bitince başlar", async () => {
    invalidateCache();
    await refreshesSettled(); // önceki testten süren yenileme sırayı tutmasın
    const events: string[] = [];
    let release: () => void = () => {};
    let aCalls = 0;
    let bCalls = 0;
    const a = async () => {
      aCalls++;
      if (aCalls === 1) return "a1";
      events.push("a başladı");
      await new Promise<void>((resolve) => (release = resolve));
      events.push("a bitti");
      return "a2";
    };
    const b = async () => {
      bCalls++;
      if (bCalls > 1) events.push("b başladı");
      return `b${bCalls}`;
    };
    await cached("t:sira:a", 1, a);
    await cached("t:sira:b", 1, b);
    await new Promise((r) => setTimeout(r, 5));

    expect(await cached("t:sira:a", 1, a)).toBe("a1"); // bayat döner, yenileme hemen başlar
    expect(await cached("t:sira:b", 1, b)).toBe("b1"); // bayat döner, yenileme sıraya girer
    await new Promise((r) => setTimeout(r, 5));
    expect(events).toEqual(["a başladı"]);

    release();
    await new Promise((r) => setTimeout(r, 5));
    expect(events).toEqual(["a başladı", "a bitti", "b başladı"]);
    expect(await cached("t:sira:b", 60_000, b)).toBe("b2");
  });

  it("sırada beklerken kayıt yenisiyle değişirse eski yenileme hesaplanmaz", async () => {
    invalidateCache();
    await refreshesSettled();
    let release: () => void = () => {};
    let blockerCalls = 0;
    const blocker = async () => {
      blockerCalls++;
      if (blockerCalls > 1) await new Promise<void>((resolve) => (release = resolve));
      return blockerCalls;
    };
    let calls = 0;
    const fn = async () => ++calls;
    await cached("t:engel", 1, blocker);
    await cached("t:degisen", 1, fn);
    await new Promise((r) => setTimeout(r, 5));
    await cached("t:engel", 1, blocker); // sırayı tutan yenileme
    expect(await cached("t:degisen", 1, fn)).toBe(1); // yenilemesi sırada bekliyor
    invalidateCache("t:degisen");
    expect(await cached("t:degisen", 60_000, fn)).toBe(2); // yeni hesap (sıradaki iş değil)
    release();
    await new Promise((r) => setTimeout(r, 5));
    expect(calls).toBe(2); // sıradaki iş kaydın değiştiğini görüp hesaplamadı
  });

  it("bayat pencere verilmişse süresi geçen değeri o pencere içinde anında döner, dışında bekletir", async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const fn = async () => ++calls;
      expect(await cached("t:stale", 1000, fn, 60 * 60 * 1000)).toBe(1);
      vi.advanceTimersByTime(30 * 60 * 1000); // varsayılan 5 dk penceresinin çok dışında, verilen 1 saatin içinde
      expect(await cached("t:stale", 1000, fn, 60 * 60 * 1000)).toBe(1);
      await vi.runAllTimersAsync();
      expect(calls).toBe(2);
      vi.advanceTimersByTime(2 * 60 * 60 * 1000); // pencerenin dışında: yeni değer beklenerek hesaplanır
      expect(await cached("t:stale", 1000, fn, 60 * 60 * 1000)).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("başka kayıt eklenirken temizlik uzun bayat penceresi olan kaydı silmez", async () => {
    vi.useFakeTimers();
    try {
      invalidateCache();
      let calls = 0;
      const fn = async () => ++calls;
      await cached("t:long", 1000, fn, 24 * 60 * 60 * 1000);
      vi.advanceTimersByTime(60 * 60 * 1000); // süresi 1 saat önce doldu: varsayılan 5 dk'yı aştı, 24 saatin içinde
      await cached("t:other", 1000, async () => 0); // yeni kayıt temizliği tetikler
      expect(await cached("t:long", 1000, fn, 24 * 60 * 60 * 1000)).toBe(1); // bayat değer anında döner
    } finally {
      vi.useRealTimers();
    }
  });

  it("yer açarken en uzun süredir okunmayanı atar, sık okunanı tutar", async () => {
    invalidateCache();
    let hotCalls = 0;
    await cached("t:hot", 60_000, async () => ++hotCalls);
    for (let i = 0; i < 500; i++) {
      await cached(`t:fill:${i}`, 60_000, async () => i);
      await cached("t:hot", 60_000, async () => ++hotCalls); // her turda okunur
    }
    expect(hotCalls).toBe(1);
    let coldCalls = 0;
    await cached("t:fill:0", 60_000, async () => ++coldCalls); // ilk dolgular çoktan atıldı
    expect(coldCalls).toBe(1);
  });

  it("yer açarken önce kısa ömürlü kayıtları atar; okunmamış olsa da uzun pencereli (pahalı) kaydı tutar", async () => {
    invalidateCache();
    let expensiveCalls = 0;
    await cached("t:pahali", 60_000, async () => ++expensiveCalls, 24 * 60 * 60 * 1000); // ısıtıldı, sonra hiç okunmadı
    for (let i = 0; i < 1000; i++) await cached(`t:ucuz:${i}`, 60_000, async () => i); // akış dilimleri, filtreler...
    expect(await cached("t:pahali", 60_000, async () => ++expensiveCalls, 24 * 60 * 60 * 1000)).toBe(1);
    expect(expensiveCalls).toBe(1);
  });

  it("uzun pencereli kayıtlardan önce yeniden hesaplaması ucuz olanı atar; okunmamış pahalı kaydı tutar", async () => {
    vi.useFakeTimers();
    try {
      invalidateCache();
      let placementCalls = 0;
      // Şehir yerleşimi gibi: hesap 6 sn sürdü, 24 saat bayat tutulur, ısıtıldıktan sonra hiç okunmadı (~2 MB).
      const placement = async () => {
        placementCalls++;
        vi.advanceTimersByTime(6000);
        return "x".repeat(1_000_000);
      };
      await cached("t:yerlesim", 15 * 60_000, placement, 24 * 60 * 60_000);
      // Tahmin satırları gibi: ucuz (300 ms) ama büyük (~3,8 MB) uzun pencereli kayıtlar 24 MB sınırını aşar.
      const rows = "y".repeat(1_900_000);
      let rowCalls = 0;
      const loadRows = async () => {
        rowCalls++;
        vi.advanceTimersByTime(300);
        return rows;
      };
      for (let i = 0; i < 10; i++) await cached(`t:satirlar:${i}`, 10 * 60_000, loadRows, 10 * 60_000);
      expect(rowCalls).toBe(10);
      // Pahalı kayıt yerinde: yeniden hesaplanmadan döner (eskiden en eski okunan olduğu için ilk o atılıyordu).
      expect(await cached("t:yerlesim", 15 * 60_000, placement, 24 * 60 * 60_000)).toHaveLength(1_000_000);
      expect(placementCalls).toBe(1);
      // Yer, ucuz kayıtların en eskisinden açıldı.
      await cached("t:satirlar:0", 10 * 60_000, loadRows, 10 * 60_000);
      expect(rowCalls).toBe(11);
    } finally {
      vi.useRealTimers();
      invalidateCache();
    }
  });

  it("invalidateCache önekle temizler", async () => {
    let calls = 0;
    const fn = async () => ++calls;
    await cached("home:x", 10_000, fn);
    invalidateCache("home:");
    await cached("home:x", 10_000, fn);
    expect(calls).toBe(2);
  });

  it("fn hata verirse önbelleğe yazmaz", async () => {
    let calls = 0;
    const fn = async () => {
      calls++;
      throw new Error("boom");
    };
    await expect(cached("t:3", 10_000, fn)).rejects.toThrow();
    await expect(cached("t:3", 10_000, fn)).rejects.toThrow();
    expect(calls).toBe(2); 
  });


  it("giriş sayısı sınırı aşınca en eski kayıtları düşürür", async () => {
    invalidateCache();
    for (let i = 0; i < 700; i++) {
      await cached(`bulk:${i}`, 60_000, async () => i);
    }

    let recomputed = false;

    await cached("bulk:0", 60_000, async () => {
      recomputed = true;
      return -1;
    });
    expect(recomputed).toBe(true);

    
    let touched = false;
    const last = await cached("bulk:699", 60_000, async () => {
      touched = true;
      return -1;
    });
    expect(touched).toBe(false);
    expect(last).toBe(699);
    invalidateCache();
  });
});
