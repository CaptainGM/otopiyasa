import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { Car } from "@/models/Car";
import { EquipmentGuess } from "@/models/EquipmentGuess";
import { equipmentGuessKeyOf, evaluateListingsEquipment } from "@/lib/package-equipment";
import { listingVariantKey, variantLabel } from "@/lib/listing-variant";
import { inferEquipmentGuesses, isGeminiConfigured, type EquipmentGuessCarInput } from "@/lib/gemini";
import { checkAiRateLimit } from "@/lib/ai-guard";
import { PUBLIC_LISTING_FILTER } from "@/lib/listing-visibility";

const MAX_CARS = 4;
/** Gemini çağrısı birkaç saniye sürebilir; Vercel'in 10 sn varsayılanı riskli. */
export const maxDuration = 30;

interface GuessDoc {
  _id: Types.ObjectId;
  brand: string;
  model: string;
  year: number;
  title: string;
  description?: string;
  features?: Record<string, unknown>;
  vehicleClass?: string;
  sourceSite?: string;
  listingUrl?: string;
}

/**
 * Donanım motorunun "bilinmiyor" bıraktığı öğeler için AI tahmini döner. Tahmin PAKET + MODEL YILI başına önbelleklenir
 * (EquipmentGuess): aynı paketteki başka bir ilan sorulduğunda Gemini'ye gidilmez, aynı cevap döner. AI'ya ilanın pazarlama
 * başlığı değil, kaynağın paket adı gider ("1.4 Fire Easy"). Yalnızca önbellekte olmayan öğeler için Gemini çağrılır; hız sınırı
 * da bu yüzden çağrı yapılmadan uygulanmaz.
 */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const rawIds: unknown[] = Array.isArray(body.ids) ? body.ids : [];
    const ids = rawIds.filter((v): v is string => typeof v === "string" && Types.ObjectId.isValid(v)).slice(0, MAX_CARS);
    if (ids.length === 0) return NextResponse.json({ guesses: {} });

    await connectDB();
    const docs = await Car.find({ _id: { $in: ids }, ...PUBLIC_LISTING_FILTER })
      .select("brand model year title description features vehicleClass sourceSite listingUrl")
      .lean<GuessDoc[]>();
    if (docs.length === 0) return NextResponse.json({ guesses: {} });

    const keys = docs.map((d) => equipmentGuessKeyOf(d));
    const [cached, equipment] = await Promise.all([
      EquipmentGuess.find({ key: { $in: [...new Set(keys)] } }).lean<Array<{ key: string; guesses?: Record<string, boolean> }>>(),
      evaluateListingsEquipment(docs.map((d) => ({ ...d, features: d.features as never }))),
    ]);
    const cacheByKey = new Map(cached.map((c) => [c.key, c.guesses || {}]));

    // Her paket için motorun "bilinmiyor" bıraktığı ve önbellekte de olmayan öğeleri topla (aynı paketteki iki ilan bir kez sorulur).
    const toAsk: EquipmentGuessCarInput[] = [];
    const askKeys: string[] = [];
    const askIndex = new Map<string, number>();
    docs.forEach((d, i) => {
      const key = keys[i];
      const cachedForKey = cacheByKey.get(key) || {};
      const unknownItems = equipment[i]
        .flatMap((cat) => cat.items)
        .filter((it) => it.status === "bilinmiyor" && !(it.id in cachedForKey));
      if (unknownItems.length === 0) return;
      let idx = askIndex.get(key);
      if (idx === undefined) {
        idx = toAsk.length;
        askIndex.set(key, idx);
        askKeys.push(key);
        toAsk.push({
          carId: `c${idx}`,
          brand: d.brand,
          model: d.model,
          year: d.year,
          title: d.title,
          variant: variantLabel(listingVariantKey(d), d.brand, d.model),
          items: [],
        });
      }
      const target = toAsk[idx];
      for (const it of unknownItems) if (!target.items.some((x) => x.id === it.id)) target.items.push({ id: it.id, name: it.name });
    });

    if (toAsk.length > 0 && isGeminiConfigured()) {
      const limited = await checkAiRateLimit(request, "compareEquipment");
      // Hız sınırı aşıldıysa hata vermez: önbellekteki kadarıyla döner, kalan öğeler istemci tarafında "Belirtilmemiş" kalır.
      if (!limited) {
        const guesses = await inferEquipmentGuesses(toAsk);
        if (guesses && guesses.length > 0) {
          const byKey = new Map<string, Record<string, boolean>>();
          for (const g of guesses) {
            const key = askKeys[Number(g.carId.slice(1))];
            if (!key) continue;
            if (!byKey.has(key)) byKey.set(key, {});
            byKey.get(key)![g.itemId] = g.present;
          }
          await Promise.all(
            [...byKey.entries()].map(([key, newGuesses]) => {
              const merged = { ...(cacheByKey.get(key) || {}), ...newGuesses };
              cacheByKey.set(key, merged);
              return EquipmentGuess.updateOne(
                { key },
                { $set: { guesses: merged, model: "gemini-flash-lite-latest", createdAt: new Date() } },
                { upsert: true }
              );
            })
          );
        }
      }
    }

    // İstemciye ilan başına döner (yalnızca bu ilanda hâlâ "bilinmiyor" olan öğeler okunur; istemci de aynısını yapar).
    const result: Record<string, Record<string, boolean>> = {};
    docs.forEach((d, i) => {
      result[d._id.toString()] = { ...(cacheByKey.get(keys[i]) || {}) };
    });
    return NextResponse.json({ guesses: result });
  } catch (error) {
    console.error("POST /api/compare/equipment-ai error:", error);
    return NextResponse.json({ guesses: {} }, { status: 500 });
  }
}
