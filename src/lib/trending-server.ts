import { connectDB } from "@/lib/mongodb";
import { Car } from "@/models/Car";
import { PUBLIC_LISTING_FILTER } from "@/lib/listing-visibility";
import { attachMarketToCars, isLeanCarDoc } from "@/lib/serialize-car";
import { pickTrending } from "@/lib/trending";
import { cached, CACHE_TTL } from "@/lib/cache";
import type { Car as CarType } from "@/types";

/** "En çok bakılanlar" listesindeki ilan sayısı. Web şeridi ilk 12'sini, mobil ana sayfa tamamını gösterir. */
export const TRENDING_LIMIT = 16;

/**
 * En çok görüntülenen ilanlar. Web ana sayfa şeridi (TrendingStrip) ve mobilin kullandığı /api/trending aynı listeyi ve
 * aynı önbellek kaydını kullanır. Eskiden iki ayrı hesap aynı anahtarı paylaşıyordu (web 16 ilan, API 30): hangisi
 * önce hesaplarsa öbürü onun sonucunu alıyordu (9 Ara 2026).
 * Hata önbelleğe yazılmaz (boş liste 15 dk saklanmasın); çağıran yakalar.
 */
export function findTrending(): Promise<CarType[]> {
  return cached("home:trending:v2", CACHE_TTL.long, async () => {
    await connectDB();
    const docs = ((await Car.find({ ...PUBLIC_LISTING_FILTER, viewCount: { $gt: 0 } })
      .sort({ viewCount: -1 })
      .limit(24)
      .slice("images", 2)
      .lean()) as unknown[]).filter(isLeanCarDoc);
    // Kartlar piyasa karşılaştırma alanlarını göstermiyor; ikinci bir toplu piyasa sorgusu gereksiz gecikme yaratır.
    return pickTrending(attachMarketToCars(docs, new Map()), TRENDING_LIMIT);
  });
}
