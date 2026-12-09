/**
 * YAYIN ŞARTI: herkese açık listelerde görünen her ilanın en az bir fotoğrafı ve satıcının kendi yazdığı bir açıklaması
 * olmalı. Şartı karşılamayan ilan silinmez, arşive de taşınmaz: `contentIncomplete` bayrağı alır ve PUBLIC_LISTING_FILTER
 * onu listelerden, aramadan, haritadan, benzer ilanlardan ve radardan çıkarır (priceSuspect ile aynı desen). Satıcı sonradan
 * fotoğraf ya da açıklama eklerse bayrak kalkar, ilan kendiliğinden geri gelir.
 *
 * Neden arşiv değil: bekçi kaynakta hâlâ yayında olan arşivli ilanı geri açar; arşive almak saatlik iş ile bekçi arasında
 * sürekli aç-kapa döngüsü kurardı. Fiyat ise geçerli bir piyasa verisidir: emsal ve eğitim verisi bu bayrağa bakmaz.
 *
 * Bu modül bilerek bağımlılıksızdır: model kancası (Car.ts) ve ayrıştırıcı (browser-scrape.ts) döngü kurmadan içe aktarır.
 */

/**
 * Kaynak ayrıştırıcının satıcı notu yokken yazdığı yer tutucu: "<başlık> - <Kaynak> ilanı" (bkz. parseArabamDetailHtml,
 * sahibinden liste ayrıştırıcısı). Ekranda açıklama gibi görünüyordu, gerçekte açıklamasız ilandı.
 */
export const PLACEHOLDER_DESCRIPTION_RE = / - (Arabam|Sahibinden) ilanı$/;

/**
 * Satıcı notunun açıklama sayılması için gereken en az harf sayısı. "Temiz araç", "Acil satılık" gibi kısa ama gerçek
 * notlar geçer; ".", "-", "ok" gibi boş geçilmiş alanlar geçmez. Eskiden ayrıştırıcı 20 karakterin altını tümden atıp yer
 * tutucu yazıyordu.
 */
export const MIN_SELLER_NOTE_LETTERS = 5;

export function isRealSellerNote(note?: string | null): boolean {
  const letters = (note ?? "").match(/\p{L}/gu);
  return (letters?.length ?? 0) >= MIN_SELLER_NOTE_LETTERS;
}

/** Açıklama yok, yer tutucu, başlığın tekrarı ya da harf içermeyen kısa bir işaret. */
export function isPlaceholderDescription(description?: string | null, title?: string | null): boolean {
  const text = (description ?? "").trim();
  if (!text) return true;
  if (PLACEHOLDER_DESCRIPTION_RE.test(text)) return true;
  if (title && text === title.trim()) return true;
  return !isRealSellerNote(text);
}

export interface ListingContentFields {
  title?: string | null;
  description?: string | null;
  imageUrl?: string | null;
  images?: readonly (string | null | undefined)[] | null;
}

export function hasListingPhoto(car: ListingContentFields): boolean {
  if ((car.imageUrl ?? "").trim()) return true;
  return (car.images ?? []).some((url) => Boolean((url ?? "").trim()));
}

/** Yayın şartını karşılamıyor: fotoğrafı yok ya da satıcı açıklaması yok. */
export function isContentIncomplete(car: ListingContentFields): boolean {
  return !hasListingPhoto(car) || isPlaceholderDescription(car.description, car.title);
}

/**
 * Veritabanında aday seçmek için geniş koşul: isContentIncomplete'in yakalayabileceği her kaydı içerir (fazlasını da).
 * Kesin karar her aday için isContentIncomplete ile JS tarafında verilir; böylece kural tek yerde kalır.
 * "≤ 20 karakter" dalı harf sayısı kuralını kapsar (5 harften azı 20 karakteri geçmeyen metinlerde aranır; daha uzun ve
 * 5 harften az içeren metin, ör. yalnız rakam ve işaret, pratikte görülmedi).
 */
export const CONTENT_INCOMPLETE_CANDIDATES = {
  $or: [
    {
      $and: [
        { $or: [{ imageUrl: { $exists: false } }, { imageUrl: null }, { imageUrl: "" }] },
        // Dizi yok, boş ya da yalnız boş metinlerden oluşuyor.
        { images: { $not: { $elemMatch: { $nin: ["", null] } } } },
      ],
    },
    { description: { $exists: false } },
    { description: null },
    { description: { $regex: /^[\s\S]{0,20}$/ } },
    { description: { $regex: PLACEHOLDER_DESCRIPTION_RE } },
    { $expr: { $eq: ["$description", "$title"] } },
  ],
};
