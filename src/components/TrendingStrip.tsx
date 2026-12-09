import { CarStrip, MiniCarCard } from "@/components/CarStrip";
import { findTrending } from "@/lib/trending-server";
import { Car as CarType } from "@/types";

/** Şeritte gösterilen kart sayısı (ana sayfa HTML'i şişmesin). */
const STRIP_LIMIT = 12;

export async function TrendingStrip() {
  // Liste mobil ana sayfayla ortak (bkz. lib/trending-server.ts); veritabanı hatasında şerit gösterilmez.
  const trending = await findTrending().catch((): CarType[] => []);
  if (trending.length === 0) return null;
  const shown = trending.slice(0, STRIP_LIMIT);

  return (
    <CarStrip eyebrow="Ziyaretçilerin ilgisi" title="En çok bakılanlar">
      {shown.map((car) => (
        <MiniCarCard key={car._id} car={car} tag={`${(car.viewCount ?? 0).toLocaleString("tr-TR")} görüntülenme`} />
      ))}
    </CarStrip>
  );
}
