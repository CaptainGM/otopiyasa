import { mkdtemp, mkdir, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pruneIsrListings } from "./isr-prune";

let dir = "";

afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe("pruneIsrListings", () => {
  it("yalnız eski ilan dosyalarını siler, derleme çıktısına dokunmaz", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "isr-"));
    const now = Date.now();
    const old = new Date(now - 4 * 60 * 60 * 1000);
    const fresh = new Date(now - 10 * 60 * 1000);
    await mkdir(path.join(dir, "[id]"));
    await writeFile(path.join(dir, "[id]", "page.js"), "x");
    await utimes(path.join(dir, "[id]"), old, old);
    for (const [name, time] of [
      ["6b159382e8057be5de44d3a8.html", old],
      ["6b159382e8057be5de44d3a8.rsc", old],
      ["6b167b96e5e5748d1f4fab73.html", fresh],
      ["page.js", old],
    ] as const) {
      await writeFile(path.join(dir, name), "x");
      await utimes(path.join(dir, name), time, time);
    }
    const res = await pruneIsrListings(now, dir);
    expect(res).toEqual({ removed: 2, kept: 1 });
    expect((await readdir(dir)).sort()).toEqual(["6b167b96e5e5748d1f4fab73.html", "[id]", "page.js"]);
  });

  it("klasör yoksa sessizce geçer", async () => {
    expect(await pruneIsrListings(Date.now(), path.join(tmpdir(), "yok-boyle-bir-klasor-isr"))).toEqual({ removed: 0, kept: 0 });
  });
});
