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

/**
 * Telefon numarası (KVKK): 5 Ara 2026'da Arabam açıklamalarının %15,6'sında (7.800 ilan) açık numara vardı.
 * Cep (5xx) her yazımda maskelenir; sabit hat ve 0850/0800 yalnızca başında 0/+90 varsa ya da alan kodu parantez
 * içindeyse: "200.000 12 22" gibi kredi tablosu satırları ve yıl + km dizileri numara sayılmaz. 3-3-2-2, 3-3-4, 3-7
 * gruplu; boşluk, nokta, tire, parantezli ya da bitişik yazımlar.
 */
const PHONE_RE =
  /(?<![\d+])(?=[(+\d])(?:\(\s*)?(\+\s?90|0090|90|0)?\)?[\s.\-]*(?:\(\s*)?(0?)(5\d{2}|[2-4][1-9]\d|8(?:50|00|22|88))(?:\s*\))?([\s.\-/]*)(\d{3})[\s.\-]*\d{2}[\s.\-]*\d{2}(?!\d)/g;
/** Türkiye'de kullanılan GSM önekleri; başında 0 olmayan 10 hanelik dizi yalnız bunlarla başlıyorsa numara sayılır. */
const GSM_PREFIX_RE = /^5(0[1-7]|3\d|4\d|5\d|61)$/;
/** Çağrı merkezi numarası ("444 12 34"); "444.000 TL" ya da "1.444.000" fiyattır. */
const CALL_CENTER_RE = /(?<!\d|\d[.,])444[\s.\-]?\d[\s.\-]?\d[\s.\-]?\d[\s.\-]?\d(?!\d|[.,]\d)/g;
export const PHONE_MASK = "[telefon gizlendi]";
const SECOND_PHONE_RE = /(\[telefon gizlendi\][\s\-/,;]*)\d{3}[\s.\-]*\d{3}[\s.\-]*\d{2}[\s.\-]*\d{2}(?!\d)/g;

/** Bağlantılar: galeri sayfası ("DİĞER İLANLARIMIZ İÇİN https://…"), web sitesi, sosyal medya. */
const URL_RE = /(?:https?:\/\/|www\.)[^\s<>"'()[\]{}]+/gi;
/**
 * Çıplak alan adı ("dicleotomotiv.com", "ornek.com.tr"). Uzantı küçük harfle ya da tamamen büyük ".COM" ile yazılmalı:
 * satır sonları silinmiş açıklamalarda "140 mm.Net Ağırlık", "bir ay oldu.Biz aile" gibi bitişik cümleler alan adı değildir.
 */
const DOMAIN_RE =
  /(?<![\p{L}\p{N}@._\-/])[A-Za-z0-9][A-Za-z0-9-]*(?:\.[A-Za-z0-9-]+)*\.(?:(?:com|net|org|info|biz|xyz|app|io|shop|site|online|store)(?:\.tr)?|COM(?:\.TR)?)(?:\/[^\s<>"'()]*)?(?![\p{L}\p{N}])/gu;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
/**
 * Sosyal medya hesabı ("@galeri_adi"). "@" madde imi olarak da kullanılıyor ("@PPF KAPLAMA", "@Ses sistemi") ve teknik
 * değerde geçiyor ("320 Nm @6500rpm"): hesap adı yalnız ASCII harf/rakam/nokta/alt çizgidir ve nokta, alt çizgi, rakam
 * ya da araç işletmesi sözcüğü içerir ya da en az 9 harflidir.
 */
const HANDLE_RE = /(?<![\p{L}\p{N}._@])@([A-Za-z0-9_.]{4,30})(?![\p{L}\p{N}_])/gu;
const isHandle = (name: string) =>
  !/^\d+(rpm|d\/?dk)?$/i.test(name) && /^[A-Za-z]/.test(name) && (/[._\d]/.test(name) || name.length >= 9 || /(oto|auto|motor|car|garage|garaj|galeri)/i.test(name));
export const LINK_MASK = "[bağlantı gizlendi]";
export const EMAIL_MASK = "[e-posta gizlendi]";

/** Maske harfe bitişik gelirse araya boşluk konur ("ÖRNEKBANK [IBAN gizlendi]"). */
const masked = (mask: string, whole: string, offset: number) => (/\p{L}/u.test(whole[offset - 1] || "") ? " " : "") + mask;

/** Açıklamadaki iletişim bilgilerini (telefon, e-posta, bağlantı, sosyal medya hesabı) maskeler. */
export function maskContactInfo(text: string): string {
  return text
    .replace(EMAIL_RE, (m: string, offset: number, whole: string) => masked(EMAIL_MASK, whole, offset))
    .replace(URL_RE, (m: string, offset: number, whole: string) => masked(LINK_MASK, whole, offset))
    .replace(DOMAIN_RE, (m: string, offset: number, whole: string) => masked(LINK_MASK, whole, offset))
    .replace(PHONE_RE, (m: string, trunk: string | undefined, zero: string, area: string, gap: string, next: string, offset: number, whole: string) => {
      const hasTrunk = Boolean(trunk || zero) || m.includes("(");
      // Başında 0/+90 ya da parantez yoksa: gerçek GSM öneki olmalı ve "530.000 12 34" gibi fiyatla ("530.000") başlamamalı.
      if (!hasTrunk && (!GSM_PREFIX_RE.test(area) || (gap === "." && next === "000"))) return m;
      return masked(PHONE_MASK, whole, offset);
    })
    .replace(CALL_CENTER_RE, (m: string, offset: number, whole: string) => masked(PHONE_MASK, whole, offset))
    // Bir numaranın hemen arkasından gelen ikinci numara ("0500 000 00 00 - 212 000 00 00") başında 0 olmasa da numaradır.
    .replace(SECOND_PHONE_RE, (_m: string, lead: string) => lead + PHONE_MASK)
    .replace(HANDLE_RE, (m: string, name: string, offset: number, whole: string) => (isHandle(name) ? masked(LINK_MASK, whole, offset) : m));
}

/** Görmeden para gönderme riski: kapora, ön ödeme, IBAN, havale/EFT. Taksitli satıştaki "peşinat" bu değildir. */
const PREPAYMENT_RE = /\b(kapora|kaparo)|\bon\s*odeme|\bonden\s*odeme|\biban\b|\btr\s?\d{2}\s?\d{4}|\bhavale\b|\beft\b|western\s*union|\bpapara\b/;

const WORD_RE = /[\p{L}\p{N}@$!]+/gu;

/** IBAN, telefon, e-posta ve bağlantıları maskeler, küfür/hakaret içeren sözcükleri yıldızlar. */
export function sanitizeListingDescription(value: string | null | undefined): string {
  let text = (value || "").replace(IBAN_RE, (_match: string, offset: number, whole: string) => masked(IBAN_MASK, whole, offset));
  text = maskContactInfo(text);
  if (text && containsProfanity(text)) {
    // Sözcük komşularıyla birlikte de küfürse yıldızlanır: "piç kurusu"nda "piç" yıldızlanır, "piç motor"da yıldızlanmaz.
    const words = [...text.matchAll(WORD_RE)];
    let out = "";
    let last = 0;
    words.forEach((match, i) => {
      const word = match[0];
      const around = [words[i - 1]?.[0], word, words[i + 1]?.[0]].filter(Boolean).join(" ");
      if (!containsProfanity(word) || !containsProfanity(around)) return;
      out += text.slice(last, match.index) + word.charAt(0) + "*".repeat(Math.max(2, word.length - 1));
      last = match.index! + word.length;
    });
    text = out + text.slice(last);
  }
  return text;
}

/** Açıklamada kapora/ön ödeme/IBAN/havale geçiyorsa ilan sayfasında güvenlik uyarısı gösterilir (metin silinmez). */
export function mentionsPrepayment(value: string | null | undefined): boolean {
  return PREPAYMENT_RE.test(foldForFilter(value || ""));
}
