import { describe, expect, it, vi } from "vitest";
import { cached, invalidateCache } from "./cache";

describe("cached", () => {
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
