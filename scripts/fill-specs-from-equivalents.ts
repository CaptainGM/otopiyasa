/**
 * Eşdeğer ilanlardan teknik alan doldurmasının elle çalıştırılması (motor bunu saatlik piyasa turunda kendisi yapar; bkz.
 * lib/spec-fill-job.ts). Kural ve eşikler: lib/spec-fill.ts.
 *
 *   npx tsx scripts/fill-specs-from-equivalents.ts            kuru çalışma: neyin değişeceğini sayar, örnek gösterir
 *   npx tsx scripts/fill-specs-from-equivalents.ts --apply    yazar (beygir/motor hacmi değişen ilanın adil değeri silinir)
 *   npx tsx scripts/fill-specs-from-equivalents.ts --undo     tüm doldurmaları geri alır (kaynağın kaydettiği değerlere döner)
 */
import { loadEnv } from "./load-env";
loadEnv();

async function undo() {
  const { Car } = await import("@/models/Car");
  const docs = await Car.find({ "features.filledFrom": { $exists: true } })
    .select("features.filledFrom features.horsepowerRange features.engineSizeRaw")
    .lean<Array<{ _id: unknown; features?: { filledFrom?: Record<string, string | null>; horsepowerRange?: number[]; engineSizeRaw?: number } }>>();
  let ops: Array<Record<string, unknown>> = [];
  let reverted = 0;
  for (const d of docs) {
    const f = d.features || {};
    const filled = f.filledFrom || {};
    const set: Record<string, unknown> = {};
    const unset: Record<string, 1> = { "features.filledFrom": 1 };
    if (filled.horsepower) {
      // Aralıktan seçilmiş tam değer: kaynağın alt sınırına dönülür; boş alana yazılmış değer silinir.
      if (Array.isArray(f.horsepowerRange) && f.horsepowerRange.length === 2) set["features.horsepower"] = f.horsepowerRange[0];
      else unset["features.horsepower"] = 1;
      unset["market.fairAt"] = 1;
    }
    if (filled.engineSize) {
      if (typeof f.engineSizeRaw === "number") set["features.engineSize"] = f.engineSizeRaw;
      else unset["features.engineSize"] = 1;
      unset["features.engineSizeRaw"] = 1;
      unset["market.fairAt"] = 1;
    }
    if (filled.drivetrain) unset["features.drivetrain"] = 1;
    if (filled.fuelTank) unset["features.fuelTank"] = 1;
    ops.push({ updateOne: { filter: { _id: d._id }, update: { ...(Object.keys(set).length ? { $set: set } : {}), $unset: unset }, timestamps: false } });
    reverted++;
    if (ops.length >= 1000) {
      await Car.bulkWrite(ops as never, { ordered: false });
      ops = [];
    }
  }
  if (ops.length) await Car.bulkWrite(ops as never, { ordered: false });
  console.log(`geri alınan ilan: ${reverted}`);
}

async function main() {
  const { connectDB } = await import("@/lib/mongodb");
  await connectDB();
  if (process.argv.includes("--undo")) {
    await undo();
    process.exit(0);
  }
  const apply = process.argv.includes("--apply");
  const { buildFillReference, runSpecFill } = await import("@/lib/spec-fill-job");
  const t0 = Date.now();
  const ref = await buildFillReference();
  console.log(`referans: ${ref.docs} ilan (${Math.round((Date.now() - t0) / 1000)} sn)`);
  const samples: string[] = [];
  const byMethod: Record<string, number> = {};
  const res = await runSpecFill(ref, {
    apply,
    onPlan: (doc, plan) => {
      for (const [path, value] of Object.entries(plan.set)) {
        if (path.startsWith("features.filledFrom.")) byMethod[`${path.slice(20)}:${value}`] = (byMethod[`${path.slice(20)}:${value}`] ?? 0) + 1;
      }
      if (samples.length < 25 && Math.random() < 0.01) {
        const f = doc.features || {};
        const parts = plan.fields.map((field) => `${field} ${JSON.stringify((f as Record<string, unknown>)[field] ?? null)} → ${JSON.stringify(plan.set[`features.${field}`])}`);
        samples.push(`${doc.sourceSite} | ${(doc.title || "").slice(0, 60)} ${doc.year} | ${parts.join("; ")}`);
      }
    },
  });
  console.log(`${apply ? "YAZILDI" : "kuru çalışma"}: taranan ${res.scanned}, değişen ilan ${res.updated}, adil değeri silinen ${res.fairReset} (${Math.round(res.ms / 1000)} sn)`);
  console.log("alan:", res.byField);
  console.log("yöntem:", byMethod);
  console.log("kaynak:", res.bySource);
  for (const s of samples) console.log("  ", s);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
