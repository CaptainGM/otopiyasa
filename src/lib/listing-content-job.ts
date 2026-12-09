import { Car } from "@/models/Car";
import { CONTENT_INCOMPLETE_CANDIDATES, isContentIncomplete, type ListingContentFields } from "@/lib/listing-content";

/**
 * Yayın şartı bayrağını (bkz. listing-content.ts) iki yönde yeniden hesaplar: şartı karşılamayan yayındaki ilanlar
 * işaretlenir, sonradan fotoğraf ya da açıklama kazananların işareti kalkar. Model kancası yeni kayıtta ve kaydetmede
 * bayrağı zaten yazar; bu iş updateOne ile galeri/açıklama yazan yolları (detay tamamlayıcı, bekçi) saatte bir yakalar.
 */
export async function refreshContentIncompleteFlags(): Promise<{ flagged: number; cleared: number; candidates: number; ms: number }> {
  const started = Date.now();
  const select = { title: 1, description: 1, imageUrl: 1, images: { $slice: 2 } } as const;

  // İşaretlenecekler: geniş koşul veritabanında, kesin karar burada.
  const candidates = await Car.find({ status: "active", contentIncomplete: { $ne: true }, ...CONTENT_INCOMPLETE_CANDIDATES }, select)
    .lean<Array<ListingContentFields & { _id: unknown }>>()
    .maxTimeMS(60_000);
  const toFlag = candidates.filter((car) => isContentIncomplete(car)).map((car) => car._id);
  let flagged = 0;
  if (toFlag.length) {
    const res = await Car.updateMany({ _id: { $in: toFlag } }, { $set: { contentIncomplete: true } }, { timestamps: false });
    flagged = res.modifiedCount ?? 0;
  }

  // İşareti kalkacaklar: işaretli kayıt sayısı küçüktür, hepsi okunur.
  const marked = await Car.find({ contentIncomplete: true }, select)
    .lean<Array<ListingContentFields & { _id: unknown }>>()
    .maxTimeMS(60_000);
  const toClear = marked.filter((car) => !isContentIncomplete(car)).map((car) => car._id);
  let cleared = 0;
  if (toClear.length) {
    const res = await Car.updateMany({ _id: { $in: toClear } }, { $unset: { contentIncomplete: 1 } }, { timestamps: false });
    cleared = res.modifiedCount ?? 0;
  }

  return { flagged, cleared, candidates: candidates.length, ms: Date.now() - started };
}
