import { foldForFilter } from "@/lib/content-filter";

/**
 * AÇIKLAMADA AĞIR HASAR BEYANI
 *
 * Fırsat kuralı ilan başlığı/açıklamasında "ağır hasar", "pert kaydı", "çekme belgeli", "airbag açmış" gibi ifadeler
 * geçen aracı fırsat saymaz: kaynakların yapısal "ağır hasarlı" alanı çoğu ilanda boş, satıcı bunu açıklamaya yazıyor
 * (5 Ara 2026: fırsat eşiğini geçen 229 ilan yalnızca bu yüzden elendi, çoğu gerçekten "ağır hasar kayıtlıdır").
 *
 * Eskiden ifadenin geçmesi yetiyordu; "ağır hasar kaydı yoktur", "ağır hasarsız", "taksi çıkması araç satmamaktadır"
 * diyen ilan da eleniyordu. Artık olumsuzluk terimin hemen arkasında aranır:
 *  - isim hâli ("ağır hasar kaydı yoktur"): cümle/virgül sınırına kadar en fazla üç sözcük içinde;
 *  - sıfat hâli ("ağır hasarlı", "çekme belgeli", "pertli"): yalnızca hemen ardından "değil(dir)";
 *  - fiil eki ("airbag açmamış", "değişmemiştir") ve "-sız" eki ("ağır hasarsız") olumsuzdur.
 * "var/mevcut/kayıtlıdır" olumsuzluktan önce gelirse beyan sayılır. Emin olunamayan her durum beyan sayılır:
 * hasarlı aracı fırsat göstermek, temiz aracı kaçırmaktan kötüdür.
 */

const HEAVY_TERMS = [
  "ağır hasar",
  "pert kayıt",
  "pertli",
  "tam ziyan",
  "çekme belge",
  "hurda belge",
  "ihale",
  "airbag aç",
  "airbag değiş",
  "hava yastığı aç",
  "hava yastığı değiş",
  "şase hasar",
  "taksi çıkma",
].map((term) => foldForFilter(term));

const HEAVY_RE = new RegExp(HEAVY_TERMS.map((t) => t.replace(/\s+/g, "\\s+")).join("|"), "g");

/** Terimden sonra gelip beyanı olumsuzlayan sözcükler. */
const NEGATION = new Set([
  "yok", "yoktur", "yoktu", "yokdur", "degil", "degildir", "bulunmamaktadir", "bulunmuyor", "bulunmamakta", "olmayan",
  "olmamistir", "almiyoruz", "almamaktayiz", "edemiyoruz", "etmiyoruz", "etmemekteyiz", "satmiyoruz", "satmamaktayiz",
  "satmamaktadir",
]);

/** Olumsuzluktan önce gelirse beyanı kesinleştiren sözcükler ("ağır hasar kaydı var, pert değil"). */
const ASSERTION = new Set(["var", "vardir", "mevcut", "mevcuttur", "kayitlidir", "bulunmaktadir", "gecmektedir", "geciyor", "gecen"]);

const WINDOW = 3;

function isNegated(term: string, after: string): boolean {
  // Terimin bitişik eki: "hasar|sız", "hasar|lıdır", "aç|mamış", "belge|li".
  const suffix = (after.match(/^\p{L}*/u) || [""])[0];
  const clause = after.slice(suffix.length).split(/[.!?;,\n]/)[0];
  if (/^(siz|suz)/.test(suffix)) return true;
  if (/^(mamis|memis|madi|medi|maz|mez)/.test(suffix)) {
    // "airbag açmadı neticesinde orijinali ile değiştirilmiştir": airbag yine de değişmiş, olumsuzluk sayılmaz.
    return !(term.startsWith("airbag") || term.startsWith("hava yastigi")) || !/degis/.test(clause);
  }
  const words = clause.split(/[^\p{L}]+/u).filter(Boolean);
  const adjective = /^(li|lu)/.test(suffix) || term.endsWith("li");
  if (adjective) {
    // "ağır hasarlıdır" beyan; "ağır hasarlı değildir" olumsuz; "ağır hasarlı … yok" (başka bir şeyin yokluğu) beyan.
    return suffix.replace(/^(li|lu)/, "") === "" && (words[0] === "degil" || words[0] === "degildir");
  }
  for (const word of words.slice(0, WINDOW)) {
    if (ASSERTION.has(word)) return false;
    if (NEGATION.has(word)) return true;
  }
  return false;
}

/** Metin ağır hasar/pert/çekme belgesi gibi bir durumu beyan ediyor mu (olumsuzlanmış ifadeler sayılmaz)? */
export function assertsHeavyDamage(text: string | null | undefined): boolean {
  const folded = foldForFilter(text || "");
  if (!folded) return false;
  for (const match of folded.matchAll(HEAVY_RE)) {
    const term = match[0].replace(/\s+/g, " ");
    if (!isNegated(term, folded.slice((match.index ?? 0) + match[0].length))) return true;
  }
  return false;
}
