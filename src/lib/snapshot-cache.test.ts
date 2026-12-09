import { beforeEach, describe, expect, it, vi } from "vitest";

/** Bellekte StatSnapshot: findOne(...).select(...).lean() ve updateOne zinciri. */
const docs = new Map<string, { name: string; json?: string; hash?: string; computedAt: Date }>();
const calls = { jsonReads: 0, writes: 0, touches: 0 };

function query(name: string) {
  let fields = "";
  const q = {
    select(f: string) {
      fields = f;
      return q;
    },
    lean: async () => {
      const doc = docs.get(name);
      if (!doc) return null;
      if (fields.includes("json")) calls.jsonReads++;
      return { ...doc };
    },
  };
  return q;
}

vi.mock("@/lib/mongodb", () => ({ connectDB: async () => undefined }));
vi.mock("@/models/StatSnapshot", () => ({
  StatSnapshot: {
    findOne: ({ name }: { name: string }) => query(name),
    updateOne: async ({ name }: { name: string }, update: { $set: Record<string, unknown> }) => {
      const prev = docs.get(name);
      if ("json" in update.$set) calls.writes++;
      else calls.touches++;
      docs.set(name, { ...(prev ?? { name }), ...(update.$set as object), name } as never);
    },
  },
}));

import { readSnapshot, snapshotCached, snapshotHash, writeSnapshot } from "./snapshot-cache";
import { invalidateCache } from "./cache";

beforeEach(() => {
  docs.clear();
  calls.jsonReads = 0;
  calls.writes = 0;
  calls.touches = 0;
  invalidateCache();
});

describe("writeSnapshot", () => {
  it("içerik aynıysa yalnız tarihi günceller, değişince yeniden yazar", async () => {
    expect(await writeSnapshot("a", { x: 1 })).toMatchObject({ changed: true });
    expect(await writeSnapshot("a", { x: 1 })).toMatchObject({ changed: false });
    expect(await writeSnapshot("a", { x: 2 })).toMatchObject({ changed: true });
    expect(calls).toMatchObject({ writes: 2, touches: 1 });
    expect(docs.get("a")?.hash).toBe(snapshotHash(JSON.stringify({ x: 2 })));
  });
});

describe("readSnapshot", () => {
  it("yoksa ya da çok eskiyse null döner", async () => {
    expect(await readSnapshot("yok", 60_000)).toBeNull();
    docs.set("eski", { name: "eski", json: "[1]", hash: "h", computedAt: new Date(Date.now() - 120_000) });
    expect(await readSnapshot("eski", 60_000)).toBeNull();
  });

  it("karma değişmediyse kaydı yeniden indirmeden aynı nesneyi döner", async () => {
    await writeSnapshot("b", { list: [1, 2, 3] });
    const first = await readSnapshot<{ list: number[] }>("b", 60_000);
    const second = await readSnapshot<{ list: number[] }>("b", 60_000);
    expect(first).toEqual({ list: [1, 2, 3] });
    expect(second).toBe(first);
    expect(calls.jsonReads).toBe(1);
    // Motor aynı içeriği yeniden yazdı (yalnız tarih): yine indirilmez.
    await writeSnapshot("b", { list: [1, 2, 3] });
    expect(await readSnapshot("b", 60_000)).toBe(first);
    expect(calls.jsonReads).toBe(1);
    await writeSnapshot("b", { list: [4] });
    expect(await readSnapshot("b", 60_000)).toEqual({ list: [4] });
    expect(calls.jsonReads).toBe(2);
  });

  it("sayı gibi düz değerleri de saklar", async () => {
    await writeSnapshot("n", 42);
    expect(await readSnapshot("n", 60_000)).toBe(42);
    expect(await readSnapshot("n", 60_000)).toBe(42);
    expect(calls.jsonReads).toBe(1);
  });
});

describe("snapshotCached", () => {
  it("kayıt varsa hesaplamaz", async () => {
    await writeSnapshot("c", { v: "motor" });
    const compute = vi.fn(async () => ({ v: "site" }));
    expect(await snapshotCached("c", 60_000, compute, { maxAgeMs: 60_000 })).toEqual({ v: "motor" });
    expect(compute).not.toHaveBeenCalled();
  });

  it("kayıt yoksa hesaplar ve sonraki örnekler için yazar", async () => {
    const compute = vi.fn(async () => ({ v: "site" }));
    expect(await snapshotCached("d", 60_000, compute, { maxAgeMs: 60_000 })).toEqual({ v: "site" });
    expect(compute).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(docs.get("d")?.json).toBe(JSON.stringify({ v: "site" })));
  });

  it("motor durduysa (kayıt çok eski) site kendisi hesaplar", async () => {
    docs.set("e", { name: "e", json: JSON.stringify({ v: "eski" }), hash: "x", computedAt: new Date(Date.now() - 5 * 60_000) });
    const compute = vi.fn(async () => ({ v: "yeni" }));
    expect(await snapshotCached("e", 60_000, compute, { maxAgeMs: 60_000 })).toEqual({ v: "yeni" });
  });

  it("hesap hata verirse önbelleğe yazılmaz", async () => {
    const compute = vi.fn(async () => {
      throw new Error("db");
    });
    await expect(snapshotCached("f", 60_000, compute, { maxAgeMs: 60_000 })).rejects.toThrow("db");
    compute.mockImplementation(async () => ({ ok: true }) as never);
    expect(await snapshotCached("f", 60_000, compute, { maxAgeMs: 60_000 })).toEqual({ ok: true });
  });
});
