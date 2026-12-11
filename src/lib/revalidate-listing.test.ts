import { describe, expect, it, vi } from "vitest";

const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath }));

const { cached } = await import("./cache");
const { carDocCacheKey, revalidateListing } = await import("./revalidate-listing");

describe("revalidateListing", () => {
  it("sayfayı yenilerken ilan belgesinin sunucu önbelleğini de siler (eski son kontrol tarihi okunmaz)", async () => {
    const id = "6b11e16c30c0e798c2fd26b0";
    const load = vi.fn().mockResolvedValueOnce({ lastVerifiedAt: "eski" }).mockResolvedValueOnce({ lastVerifiedAt: "yeni" });
    expect(await cached(carDocCacheKey(id), 60_000, load)).toEqual({ lastVerifiedAt: "eski" });
    expect(await cached(carDocCacheKey(id), 60_000, load)).toEqual({ lastVerifiedAt: "eski" });

    revalidateListing(id);

    expect(revalidatePath).toHaveBeenCalledWith(`/cars/${id}`);
    expect(await cached(carDocCacheKey(id), 60_000, load)).toEqual({ lastVerifiedAt: "yeni" });
    expect(load).toHaveBeenCalledTimes(2);
  });
});
