import { beforeEach, describe, expect, it, vi } from "vitest";
import { Types } from "mongoose";

const verifySingleListing = vi.fn();
const archiveListings = vi.fn(async () => 1);
const markSeenAlive = vi.fn(async () => undefined);
const markVerifyAttempt = vi.fn(async () => undefined);

vi.mock("@/models/Car", () => ({ Car: {} }));
vi.mock("@/models/HomeWatcher", () => ({ HOME_WATCHER_ID: "arabam-home", HomeWatcherState: {} }));
vi.mock("@/models/VerifyRequest", () => ({ VerifyRequest: {} }));
vi.mock("@/lib/scraper/listing-lifecycle", () => ({ archiveListings, markSeenAlive, markVerifyAttempt }));
vi.mock("@/lib/scraper/verify-listing", () => ({
  verifySingleListing,
  sanitizeRefresh: (listing: unknown) => listing,
}));

const { agoText, changesListingPage, verifyAndApply } = await import("./verify-request");

const car = (extra: Record<string, unknown> = {}) => ({
  _id: new Types.ObjectId(),
  title: "Test ilanı",
  sourceSite: "arabam",
  listingUrl: "https://example.com/ilan/1234567",
  ...extra,
});

describe("verifyAndApply", () => {
  beforeEach(() => vi.clearAllMocks());

  it("canlı ilanı 'görüldü' olarak işaretler, arşive dokunmaz", async () => {
    verifySingleListing.mockResolvedValueOnce({ status: "active", reason: "canlı" });
    const r = await verifyAndApply(car(), { priority: true });
    expect(r).toMatchObject({ status: "active", archived: false, updated: false });
    expect(markSeenAlive).toHaveBeenCalledTimes(1);
    expect(archiveListings).not.toHaveBeenCalled();
    expect(verifySingleListing).toHaveBeenCalledWith(expect.anything(), { priority: true });
  });

  it("güçlü kanıtla kalkan ilanı arşive alır", async () => {
    verifySingleListing.mockResolvedValueOnce({ status: "gone", strong: true, reason: "HTTP 404" });
    const r = await verifyAndApply(car());
    expect(r.archived).toBe(true);
    expect(archiveListings).toHaveBeenCalledWith([expect.any(Types.ObjectId)], "arabam: HTTP 404");
  });

  it("yönlendirme döngüsünü (zayıf kanıt) ilk seferde arşivlemez, bekletir", async () => {
    verifySingleListing.mockResolvedValueOnce({ status: "gone", strong: false, reason: "döngü" });
    const r = await verifyAndApply(car());
    expect(r).toMatchObject({ archived: false, held: true });
    expect(markVerifyAttempt).toHaveBeenCalledWith([expect.any(Types.ObjectId)], expect.any(Date), "gone-held");
    expect(archiveListings).not.toHaveBeenCalled();
  });

  it("önceki kontrol de döngü verdiyse ikinci seferde arşivler", async () => {
    verifySingleListing.mockResolvedValueOnce({ status: "gone", strong: false, reason: "döngü" });
    const r = await verifyAndApply(car({ lastVerifyStatus: "gone-held" }));
    expect(r.archived).toBe(true);
  });

  it("engel ya da hata ilana dokunmaz", async () => {
    verifySingleListing.mockResolvedValueOnce({ status: "blocked", reason: "Cloudflare" });
    const r = await verifyAndApply(car());
    expect(r).toMatchObject({ status: "blocked", archived: false });
    expect(markSeenAlive).not.toHaveBeenCalled();
    expect(markVerifyAttempt).not.toHaveBeenCalled();
    expect(archiveListings).not.toHaveBeenCalled();
  });

  it("asılı kalan kaynak isteğini süre sınırında keser", async () => {
    vi.useFakeTimers();
    verifySingleListing.mockReturnValueOnce(new Promise(() => {}));
    const pending = verifyAndApply(car({ sourceSite: "otokoc" }));
    await vi.advanceTimersByTimeAsync(15_000);
    const r = await pending;
    vi.useRealTimers();
    expect(r.status).toBe("error");
    expect(r.reason).toContain("15 sn");
  });
});

describe("agoText", () => {
  it("dakika, saat ve gün olarak yazar", () => {
    const now = Date.UTC(2026, 11, 5, 12, 0, 0);
    expect(agoText(new Date(now - 30_000), now)).toBe("1 dk önce");
    expect(agoText(new Date(now - 12 * 60_000), now)).toBe("12 dk önce");
    expect(agoText(new Date(now - 3 * 3_600_000), now)).toBe("3 saat önce");
    expect(agoText(new Date(now - 3 * 86_400_000), now)).toBe("3 gün önce");
  });
});

describe("changesListingPage", () => {
  it("ilan yayında çıkınca da sayfa yenilenir (son kontrol tarihi değişti)", () => {
    expect(changesListingPage({ status: "active" })).toBe(true);
    expect(changesListingPage({ status: "gone", archived: true })).toBe(true);
    expect(changesListingPage({ status: "active", updated: true })).toBe(true);
  });

  it("kaynağa ulaşılamayınca sayfa boşuna yenilenmez", () => {
    expect(changesListingPage({ status: "error" })).toBe(false);
    expect(changesListingPage({ status: "blocked", archived: false, updated: false })).toBe(false);
  });
});
