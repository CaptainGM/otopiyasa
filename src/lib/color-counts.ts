import { Car } from "@/models/Car";
import { connectDB } from "@/lib/mongodb";
import { PUBLIC_LISTING_FILTER } from "@/lib/listing-visibility";
import { CACHE_TTL } from "@/lib/cache";
import { snapshotCached } from "@/lib/snapshot-cache";
import { normalizeColorOptions } from "@/lib/normalize-color";

export interface ColorOption {
  color: string;
  count: number;
}

export const COLOR_OPTIONS_SNAPSHOT = "filters:colorOptions:v2";

/** Renk süzgecinin seçenekleri ve ilan sayıları: VM motoru yazar (lib/snapshot-jobs.ts), site okur. */
export function getColorOptions(): Promise<ColorOption[]> {
  return snapshotCached(COLOR_OPTIONS_SNAPSHOT, CACHE_TTL.long, computeColorOptions, { maxAgeMs: 3 * 60 * 60 * 1000 });
}

export async function computeColorOptions(): Promise<ColorOption[]> {
  await connectDB();
  const rows = await Car.aggregate<{ _id: string; count: number }>([
    {
      $match: {
        ...PUBLIC_LISTING_FILTER,
        "features.color": { $exists: true, $nin: ["", "Bilinmiyor", "Diğer", "null", "undefined"] },
      },
    },
    { $group: { _id: "$features.color", count: { $sum: 1 } } },
    { $sort: { count: -1 } },
  ]);

  return normalizeColorOptions(rows);
}
