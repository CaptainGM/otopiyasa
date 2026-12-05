import { containsProfanity, foldForFilter } from "@/lib/content-filter";

/**
 * İLAN AÇIKLAMASININ HERKESE AÇIK GÖSTERİMİ (sunucuda; veritabanındaki metin değişmez)
 *
 * Çekilen ilanların açıklaması satıcının yazdığı gibi gösteriliyordu: 5 Ara 2026'da 131 yayındaki ilanda açık IBAN
 * numarası ("kapora yolladıktan sonra…"), yaklaşık 200 ilanda kapora talimatı vardı. Kullanıcı ilanları gönderilirken
 * zaten reddediliyor (checkListingText); bu katman çekilen ilanlar ve filtreden önce girilmiş eski ilanlar içindir.
 */

/**
 * Türk IBAN'ı: "TR" + 2 kontrol hanesi + 22 hane; boşluklu, noktalı ya da düzensiz gruplu yazılabiliyor
 * ("TR00 0000 0000 0000 0000 000000"), bazen banka adına bitişik ("…BANKTR00…"). En fazla 22 hane alınır:
 * arkasındaki telefon numarası yutulmaz. TR'den sonra 18+ hane pratikte yalnızca IBAN'da olur.
 */
const IBAN_RE = /TR\s?\d{2}(?:[ .-]?\d){16,22}/gi;
export const IBAN_MASK = "[IBAN gizlendi]";

/** Görmeden para gönderme riski: kapora, ön ödeme, IBAN, havale/EFT. Taksitli satıştaki "peşinat" bu değildir. */
const PREPAYMENT_RE = /\b(kapora|kaparo)|\bon\s*odeme|\bonden\s*odeme|\biban\b|\btr\s?\d{2}\s?\d{4}|\bhavale\b|\beft\b|western\s*union|\bpapara\b/;

const WORD_RE = /[\p{L}\p{N}@$!]+/gu;

/** IBAN numaralarını maskeler, küfür/hakaret içeren sözcükleri yıldızlar. */
export function sanitizeListingDescription(value: string | null | undefined): string {
  let text = (value || "").replace(IBAN_RE, (_match: string, offset: number, whole: string) =>
    (/\p{L}/u.test(whole[offset - 1] || "") ? " " : "") + IBAN_MASK
  );
  if (text && containsProfanity(text)) {
    text = text.replace(WORD_RE, (word) => (containsProfanity(word) ? `${word.charAt(0)}${"*".repeat(Math.max(2, word.length - 1))}` : word));
  }
  return text;
}

/** Açıklamada kapora/ön ödeme/IBAN/havale geçiyorsa ilan sayfasında güvenlik uyarısı gösterilir (metin silinmez). */
export function mentionsPrepayment(value: string | null | undefined): boolean {
  return PREPAYMENT_RE.test(foldForFilter(value || ""));
}
