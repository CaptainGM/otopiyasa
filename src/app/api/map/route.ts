import { NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { Car } from "@/models/Car";
import { buildClusters, buildMapQuery, type ClusterInput } from "@/lib/map-clusters";
import { getDefaultMapClusters } from "@/lib/nearby";
import { getMapOptions } from "@/lib/map-options";

export const dynamic = "force-dynamic";

/**
 * Harita kümeleri + filtre seçenekleri.
 *
 * İstemciye 5511 ilan yerine birkaç yüz KÜME gönderir (koordinat + adet + en
 * düşük fiyat). İlanların kendisi yalnızca bir kümeye tıklanınca
 * `/api/map/cars` ile çekilir.
 */
export async function GET(request: Request) {
  try {
    await connectDB();
    const params = new URL(request.url).searchParams;
    const query = buildMapQuery(params);
    const requestedClass = params.get("vehicleClass");
    const hasFilter = params.toString().length > 0;

    const [mapData, options] = await Promise.all([
      hasFilter
        ? (async () => {
            const rows = await Car.aggregate<{
              _id: { city?: string; address?: string };
              count: number;
              minPrice: number;
            }>([
              { $match: query },
              {
                $group: {
                  _id: { city: "$city", address: "$address" },
                  count: { $sum: 1 },
                  minPrice: { $min: "$price" },
                },
              },
            ]);
            const input: ClusterInput[] = rows.map((r) => ({
              city: r._id.city || "",
              address: r._id.address,
              price: r.minPrice || 0,
              count: r.count,
            }));
            return buildClusters(input);
          })()
        : getDefaultMapClusters(),

      getMapOptions(requestedClass),
    ]);

    return NextResponse.json(
      {
        clusters: mapData.clusters,
        total: mapData.total,
        unmapped: mapData.unmapped,
        options,
      },
      // 93 KB'lık yanıt herkes için aynı; her harita açılışında sunucuya gitmesin.
      { headers: { "Cache-Control": "public, s-maxage=600, stale-while-revalidate=3600" } }
    );
  } catch (error) {
    console.error("GET /api/map error:", error);
    return NextResponse.json({ error: "Harita verisi alınamadı." }, { status: 500 });
  }
}
