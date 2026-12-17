import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyOutcome, waitForWatcher } from "./verify-client";

const reply = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response;

describe("verifyOutcome", () => {
  it("sunucunun döndürebildiği her durumun etiketi vardır", () => {
    for (const status of ["active", "gone", "redirected", "blocked", "error", "inventory", "unavailable", "queued", "timeout"]) {
      expect(verifyOutcome({ status }).label).not.toBe("Sonuç belirsiz");
    }
  });

  it("bilinmeyen ya da boş durum paneli çökertmez", () => {
    expect(verifyOutcome({ status: "yeni-durum", reason: "Açıklama" })).toMatchObject({ label: "Sonuç belirsiz", tone: "mute", reason: "Açıklama", retry: true });
    expect(verifyOutcome({}).label).toBe("Sonuç belirsiz");
    expect(verifyOutcome({ status: "constructor" }).label).toBe("Sonuç belirsiz");
  });

  it("kesin sonuç yeniden denenmez, sonuçsuz deneme yinelenebilir", () => {
    for (const status of ["active", "gone", "redirected", "inventory"]) expect(verifyOutcome({ status }).retry).toBe(false);
    for (const status of ["blocked", "unavailable", "timeout", "error"]) expect(verifyOutcome({ status }).retry).toBe(true);
    expect(verifyOutcome({ status: "error", archived: true }).retry).toBe(false);
  });

  it("arşive alınan ilanın etiketi bunu söyler, sebep yoksa mesaj kullanılır", () => {
    expect(verifyOutcome({ status: "gone", archived: true, message: "Sayfa 404" })).toMatchObject({ label: "Yayından kalkmış, arşivde", reason: "Sayfa 404" });
  });
});

describe("waitForWatcher", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("bekçi bitirince sonucu döndürür", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(reply({ done: false }))
      .mockResolvedValueOnce(reply({ done: true, status: "active" }));
    vi.stubGlobal("fetch", fetchMock);
    const waiting = waitForWatcher("abc", 90_000);
    await vi.advanceTimersByTimeAsync(3000);
    expect((await waiting).status).toBe("active");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("süre dolunca isteğin kuyrukta kaldığını söyler", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply({ done: false })));
    const waiting = waitForWatcher("abc", 4000);
    await vi.advanceTimersByTimeAsync(6000);
    expect((await waiting).status).toBe("timeout");
  });

  it("durum okunamazsa sunucunun hatasını iletir", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply({ error: "İstek bulunamadı" }, false)));
    const waiting = expect(waitForWatcher("abc", 4000)).rejects.toThrow("İstek bulunamadı");
    await vi.advanceTimersByTimeAsync(1500);
    await waiting;
  });
});
