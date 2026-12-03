import { NextResponse } from "next/server";
import { displayTransmission } from "@/lib/transmission-label";
import { connectDB } from "@/lib/mongodb";
import { Car } from "@/models/Car";
import { clusterKeyFor, buildMapQuery, distanceKm } from "@/lib/map-clusters";

export const dynamic = "force-dynamic";

/** Bir haritada bir işarete tıklandığında gösterilecek ilan sayısı. */
const POPUP_LIMIT = 100;

interface LeanCar {
  _id: { toString(): string };
  title: string;
  brand: string;
  model?: string;
  year: number;
  price: number;
  mileage: number;
  city: string;
  address?: string;
  description?: string;
  imageUrl: string;
  sourceSite?: string;
  features?: { fuelType?: string; transmission?: string };
  priceHistory?: { price: number; recordedAt: string }[];
}

/**
 * Tek bir harita kümesindeki ilanlar. Küme anahtarı "il|ilçe" biçiminde gelir
 * (bkz. lib/map-clusters.ts); ilçe boşsa yalnızca il bilgisi olan ilanlardır.
 *
 * Harita ilk yüklemede ilanları HİÇ indirmez; bu uç nokta yalnızca kullanıcı bir
 * işarete tıkladığında çağrılır.
 */
export async function GET(request: Request) {
  try {
    await connectDB();
    const params = new URL(request.url).searchParams;
    const key = params.get("key");
    if (!key) {
      return NextResponse.json({ error: "Küme anahtarı gerekli." }, { status: 400 });
    }

    // Türkçe harfler (İ, ş…) farklı Unicode gösterimleriyle gelebilir
    // (URL/kopyala-yapıştır kaynaklı); NFC'ye normalleştirilmezse şehir eşleşmez.
    const normalizedKey = key.normalize("NFC");
    const [city] = normalizedKey.split("|");
    const query = { ...buildMapQuery(params), city };

    // Şehir bazında daralt, ardından küme anahtarına göre ele. Bir şehirdeki ilan
    // sayısı sınırlı olduğu için bu adım ucuz.
    // `description` kümeleme sırasında konum çıkarımı için gerekiyor; /api/map
    // ile AYNI alanlar gelmezse burada hesaplanan küme anahtarı farklı çıkar ve
    // popup "İlan bulunamadı" derdi.
    const sortParam = params.get("sort") || "price_asc";
    const sortObj: Record<string, 1 | -1> =
      sortParam === "price_desc"
        ? { price: -1 }
        : sortParam === "year_desc"
        ? { year: -1 }
        : sortParam === "mileage_asc"
        ? { mileage: 1 }
        : sortParam === "newest"
        ? { _id: -1 }
        : { price: 1 };

    const wholeCity = params.get("scope") === "city";

    /**
     * "Yakınımdakiler" modu: istemci konumunu ve yarıçapı gönderir; yarıçap
     * DIŞINDAKİ ilanlar listeden tamamen çıkarılır.
     */
    const nearParam = params.get("near");
    const radiusKm = Number(params.get("radiusKm"));
    const me = (() => {
      if (!nearParam) return null;
      const [lat, lng] = nearParam.split(",").map(Number);
      return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
    })();
    const radius = me && Number.isFinite(radiusKm) && radiusKm > 0 ? radiusKm : null;

    const projection = {
      title: 1,
      brand: 1,
      model: 1,
      year: 1,
      price: 1,
      mileage: 1,
      city: 1,
      address: 1,
      ...(wholeCity && !(me && radius) ? {} : { description: 1 }),
      imageUrl: 1,
      sourceSite: 1,
      "features.fuelType": 1,
      "features.transmission": 1,
      priceHistory: 1,
    };

    let matched: LeanCar[];
    if (wholeCity && !(me && radius)) {
      // Tüm şehir istendiğinde ilçe eşleştirme gerekmez; doğrudan ilk POPUP_LIMIT kaydı al (20 bin kaydı belleğe yükleme).
      matched = (await Car.find(query, projection)
        .sort(sortObj)
        .limit(POPUP_LIMIT)
        .lean()) as unknown as LeanCar[];
    } else {
      // İlçe ya da yarıçap süzgeci: imleçle (cursor) akışlı oku, POPUP_LIMIT dolunca hemen dur.
      matched = [];
      const cursor = Car.find(query, projection)
        .sort(sortObj)
        .lean<LeanCar>()
        .cursor({ batchSize: 300 });
      try {
        for await (const car of cursor) {
          const placed = clusterKeyFor(car);
          if (me && radius) {
            if (!placed || placed.level !== "district") continue;
            if (distanceKm(me, placed) > radius) continue;
          } else if (placed?.key.normalize("NFC") !== normalizedKey) {
            continue;
          }
          matched.push(car);
          if (matched.length >= POPUP_LIMIT) break;
        }
      } finally {
        await cursor.close();
      }
    }

    const items = matched.map((car) => {
        const history = car.priceHistory || [];
        const hasDropped =
          history.length > 1 && history[0].price > car.price;
        const dropAmount = hasDropped ? history[0].price - car.price : 0;

        return {
          _id: car._id.toString(),
          title: car.title,
          brand: car.brand,
          model: car.model || "",
          year: car.year,
          price: car.price,
          mileage: car.mileage,
          city: car.city,
          address: car.address || "",
          imageUrl: car.imageUrl,
          sourceSite: car.sourceSite || "arabam",
          fuelType: car.features?.fuelType || "Bilinmiyor",
          // Bilinmeyen vites "Manuel" diye uydurulmaz (yakıttaki gibi).
          transmission: displayTransmission(car.features?.transmission || "Bilinmiyor"),
          hasDropped,
          dropAmount,
        };
      });

    return NextResponse.json({ items });
  } catch (error) {
    console.error("GET /api/map/cars error:", error);
    return NextResponse.json({ error: "İlanlar alınamadı." }, { status: 500 });
  }
}
