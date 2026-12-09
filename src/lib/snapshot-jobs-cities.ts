import { Car } from "@/models/Car";
import { connectDB } from "@/lib/mongodb";
import { PUBLIC_LISTING_FILTER } from "@/lib/listing-visibility";

/** Yayındaki ilan sayısına göre en büyük şehirler (yakınımdaki ilanların önceden hazırlanacak yerleşimleri için). */
export async function topCities(limit: number): Promise<string[]> {
  await connectDB();
  const rows = await Car.aggregate<{ _id: string | null; n: number }>([
    { $match: PUBLIC_LISTING_FILTER },
    { $group: { _id: "$city", n: { $sum: 1 } } },
    { $sort: { n: -1 } },
    { $limit: limit + 2 },
  ]);
  return rows
    .map((r) => r._id)
    .filter((c): c is string => !!c && c !== "Turkiye" && c !== "Türkiye")
    .slice(0, limit);
}
