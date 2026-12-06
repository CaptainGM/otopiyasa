/**
 * Paket donanım istatistiğini bir kez elle hesaplayıp kaydeder (ilk kurulum ya da desen değişikliğinden sonra). Motor bunu günde bir
 * kendisi yapar (scripts/daemon.ts). Kullanım: npx tsx scripts/build-package-equipment.ts
 */
import { loadEnv } from "./load-env";
loadEnv();

async function main() {
  const { connectDB } = await import("@/lib/mongodb");
  const { refreshPackageEquipment } = await import("@/lib/package-equipment");
  await connectDB();
  const res = await refreshPackageEquipment();
  console.log(`paket-yıl grubu ${res.groups} | sayılan ilan ${res.counted} | taranan ${res.scanned} | ${Math.round(res.ms / 1000)} sn`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
