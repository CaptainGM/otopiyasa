// AÇIKLAMADAN HASAR GERİ DOLDURMA: açıklaması olan her ilana (yayında ve arşivde) Car.descDamage yazar
// (bkz. src/lib/description-damage.ts, src/lib/damage-effective.ts).
//
// Yeni ve açıklaması değişen ilanlar kayıt anında hesaplanır (run-scrape.ts saveListing). Bu betik eski kayıtlar ve
// ayrıştırıcı sürümü (DESC_DAMAGE_VERSION) artırıldığında çalıştırılır; yalnızca sürümü eski olan kayıtlara dokunur.
// Arşiv kayıtları da doldurulur: piyasa değerinin eğitim verisi onlardır. updatedAt ("son değişiklik") oynamaz.
//
// Varsayılan DENEME modudur (hiçbir şey yazmaz). Yazmak için --apply.
//
//   npx tsx scripts/backfill-desc-damage.ts            (deneme: kaç kayıt değişir, özet dağılımı)
//   npx tsx scripts/backfill-desc-damage.ts --apply    (yaz)
import mongoose from "mongoose";
import { loadEnv } from "./load-env";

loadEnv(process.cwd());

async function main() {
  const apply = process.argv.includes("--apply");
  const { connectDB } = await import("@/lib/mongodb");
  const { Car } = await import("@/models/Car");
  const { buildDescDamage } = await import("@/lib/damage-effective");
  const { DESC_DAMAGE_VERSION } = await import("@/lib/description-damage");
  await connectDB();

  const filter = { description: { $exists: true, $nin: ["", null] }, "descDamage.v": { $ne: DESC_DAMAGE_VERSION } };
  const total = await Car.countDocuments(filter);
  console.log(`${apply ? "YAZ" : "DENEME"}: sürümü eski ${total.toLocaleString("tr-TR")} kayıt (ayrıştırıcı sürümü ${DESC_DAMAGE_VERSION}).`);

  const cursor = Car.find(filter).select("_id description").lean<Array<{ _id: unknown; description: string }>>().cursor({ batchSize: 1000 });
  let ops: Parameters<typeof Car.bulkWrite>[0] = [];
  let seen = 0;
  let withSummary = 0;
  let withTramer = 0;
  const kinds = new Map<string, number>();
  const flush = async () => {
    if (apply && ops.length > 0) await Car.bulkWrite(ops, { ordered: false, timestamps: false });
    ops = [];
  };
  for await (const doc of cursor) {
    seen++;
    const record = buildDescDamage(doc.description);
    if (record.summary) {
      withSummary++;
      const kind = record.summary === "Tamamı orjinal" ? "temiz" : record.summary === "Tamamı boyalı" ? "tamamı boyalı" : "işlemli";
      kinds.set(kind, (kinds.get(kind) || 0) + 1);
    }
    if (record.tramer !== undefined) withTramer++;
    ops.push({ updateOne: { filter: { _id: doc._id }, update: { $set: { descDamage: record } }, timestamps: false } });
    if (ops.length >= 1000) await flush();
    if (seen % 20000 === 0) console.log(`  ${seen.toLocaleString("tr-TR")} / ${total.toLocaleString("tr-TR")}`);
  }
  await flush();
  const pct = (n: number) => (seen ? `%${((n / seen) * 100).toFixed(1)}` : "%0");
  console.log(`${seen.toLocaleString("tr-TR")} kayıt işlendi${apply ? " ve yazıldı" : " (yazılmadı)"}.`);
  console.log(`  özet çıkan: ${withSummary.toLocaleString("tr-TR")} (${pct(withSummary)}) → ${[...kinds].map(([k, n]) => `${k} ${n.toLocaleString("tr-TR")}`).join(", ")}`);
  console.log(`  tramer bilgisi: ${withTramer.toLocaleString("tr-TR")} (${pct(withTramer)})`);
  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
