import { Car } from "@/models/Car";
import {
  moderateListing as aiModerate,
  analyzeCarPhoto,
  isGeminiConfigured,
} from "@/lib/gemini";
import { checkPriceFloor, median, type ListingInput } from "@/lib/listing-validation";
import { checkListingText, containsProfanity, mentionsCarConditionTerm } from "@/lib/content-filter";
import { turkishSearchRegex, levenshtein } from "@/lib/utils";


function brandsMatch(a: string, b: string): boolean {
  const norm = (s: string) =>
    s.toLocaleLowerCase("tr-TR").replace(/[^a-zçğıöşü0-9]/g, "");
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return true; 
  if (x === y || x.includes(y) || y.includes(x)) return true;
 
  return levenshtein(x, y) <= 2;
}


function dataUriToInput(uri: string): { data: string; mimeType: string } | null {
  const m = uri.match(/^data:(image\/[a-z]+);base64,(.+)$/i);
  if (!m) return null;
  return { mimeType: m[1], data: m[2] };
}

export type ModerationStatus = "approved" | "pending" | "rejected";

export interface ModerationOutcome {
  status: ModerationStatus;
  reason: string;
}


/**
 * Emsal fiyat orta değeri. `damaged` verilirse yalnızca aynı hasar durumundaki ilanlardan hesaplanır: hasarlı emsaller
 * hasarsız bir aracın tabanını aşağı çekmesin (ve tersi). Bilinmiyorsa (null) tüm ilanlar kullanılır.
 */
export async function comparableMedianPrice(
  brand: string,
  model: string,
  damaged: boolean | null = null
): Promise<number | null> {
  const damageFilter = damaged === null ? {} : damaged ? { damageFlag: true } : { damageFlag: { $ne: true } };
  const docs = await Car.find({
    // Denetimden geçmemiş (bekleyen/reddedilen) ilanlar emsal fiyatı belirlemesin.
    moderationStatus: { $nin: ["pending", "rejected"] },
    brand: { $regex: turkishSearchRegex(brand), $options: "i" },
    $or: [
      { model: { $regex: turkishSearchRegex(model), $options: "i" } },
      { title: { $regex: turkishSearchRegex(model), $options: "i" } },
    ],
    ...damageFilter,
  })
    .select("price")
    .limit(200)
    .lean<{ price: number }[]>();
  return median(docs.map((d) => d.price));
}


export async function moderateNewListing(
  input: ListingInput & {
    brand: string;
    model: string;
    year: number;
    price: number;
    mileage: number;
    city: string;
    district?: string;
    color?: string;
    description?: string;
    images?: string[];
    /** Hasar durumu: true hasarlı, false hasarsız, null bilinmiyor. */
    damaged?: boolean | null;
    /** Güvenilir fiyat aralığı varken (hasar bilinir) taban kuralını aralık kuralı belirler; iki kural çelişmesin. */
    skipRelativeFloor?: boolean;
  }
): Promise<ModerationOutcome> {
  // 1. Katman: kural tabanlı içerik filtresi. Yapay zekadan bağımsız çalışır; Gemini yanıt
  // vermese de (anahtar yok, kota bitti, zaman aşımı) küfür/kapora/dış bağlantı geçemez.
  // Marka/model/şehir gibi serbest metin alanları da taranır: ilan başlığı bunlardan üretilir.
  const textFields = [input.brand, input.model, input.city, input.district, input.color, input.description].filter((v): v is string => Boolean(v));
  const textCheck = checkListingText(textFields);
  if (!textCheck.ok) {
    return { status: "rejected", reason: textCheck.reason || "İlan içeriği yayın kurallarına uygun bulunmadı." };
  }

  const cmp = input.skipRelativeFloor ? null : await comparableMedianPrice(input.brand, input.model, input.damaged ?? null);
  const priceCheck = checkPriceFloor(input.price, cmp);
  if (!priceCheck.ok) {
    return { status: "rejected", reason: priceCheck.reason || "Fiyat kabul edilebilir aralıkta değil." };
  }


  const photos = (input.images || [])
    .map(dataUriToInput)
    .filter((p): p is { data: string; mimeType: string } => !!p)
    .slice(0, 3);
  if (isGeminiConfigured() && photos.length > 0) {
    const analysis = await analyzeCarPhoto(photos);
    if (analysis?.brand && !brandsMatch(analysis.brand, input.brand)) {
      return {
        status: "rejected",
        reason: `Girdiğin marka (${input.brand}) fotoğraftaki araçla uyuşmuyor — yapay zeka fotoğrafta "${analysis.brand}" gördü. Doğru markayı seçip tekrar dene.`,
      };
    }
  }


  if (isGeminiConfigured()) {
    const ai = await aiModerate({
      brand: input.brand,
      model: input.model,
      year: input.year,
      price: input.price,
      mileage: input.mileage,
      city: input.city,
      description: input.description || "",
    });
    // Yapay zeka "sürtük var", "kaput yamuk" gibi araç dilini hakaret sanıp reddederse: metinde böyle bir terim varsa ve
    // kural tabanlı filtre (bkz. content-filter.ts "araç terimleri") küfür bulmadıysa ilan reddedilmez.
    const text = textFields.join("\n");
    const profanityFalseAlarm = ai?.category === "kufur" && mentionsCarConditionTerm(text) && !containsProfanity(text);
    if (ai && !ai.approved && !profanityFalseAlarm) {
      return {
        status: "rejected",
        reason: ai.reason || "İlan içeriği yayın kurallarına uygun bulunmadı.",
      };
    }
    // ai === null: yapay zeka yanıt vermedi. Kural tabanlı filtreyi zaten geçtiği için
    // ilan yayınlanır; incelenecek bir "beklemede" kuyruğu olmadığından bloklamak
    // ilanı sonsuza dek askıda bırakırdı.
  }

  return { status: "approved", reason: "" };
}
