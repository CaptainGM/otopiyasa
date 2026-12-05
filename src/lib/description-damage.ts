/**
 * İLAN AÇIKLAMASINDAN BOYA / DEĞİŞEN / TRAMER ÇIKARIMI
 *
 * Satıcıların bir kısmı hasar şemasını işaretlemiyor ("Belirtilmemiş") ya da hiç dokunmadan bırakıyor ("Tamamı orjinal"),
 * bilgiyi açıklamaya yazıyor: "HATASIZ BOYASIZ DEĞİŞENSİZ", "2 parça boyalı 1 değişen", "sağ ön kapı ve sağ ön çamurluk
 * değişen haricinde boyasız", "tramer 7 bin TL". 5 Ara 2026'da boya/değişen bilgisi bilinmeyen 10.813 yayındaki ilanın
 * 6.669'unun açıklamasında bu sözcükler geçiyordu.
 *
 * Kurallar (tuzaklar test dosyasında):
 *  - "değişti / değiştirildi" fiili yalnızca yanında kaporta parçası varsa sayılır: "yağ, lastik, akü, kayış değişti" hasar değildir.
 *  - Olumsuzlama listenin tamamına uygulanır: "hata, boya, değişen ve tramer yoktur" → boya yok, değişen yok, tramer yok.
 *  - "boyasız göçük düzeltme" (boyasız onarım), "boya koruma", "jant boyası", "KM'si orjinal", "bilgim yoktur" temiz beyanı değildir.
 *  - Aralık yazılmışsa ("3-4 parça boyalı") büyük olan alınır.
 * Sonuç yalnızca kaynak bilgisi yoksa ya da kaynak işaretlenmemiş görünüyorsa kullanılır (bkz. damage-effective.ts).
 */

export interface DescDamagePart {
  name: string;
  /** "Boyanmış" | "Lokal Boyanmış" | "Değişmiş" */
  state: string;
}

export interface DescriptionDamage {
  /** Tamamı boyanmış ("komple boyalı"). */
  fullyPainted: boolean;
  painted: number;
  localPainted: number;
  changed: number;
  /** Açıkça "boya yok / boyasız" denmiş. */
  paintClean: boolean;
  /** Açıkça "değişen yok / değişensiz / hatasız" denmiş. */
  changeClean: boolean;
  parts: DescDamagePart[];
  /** Tramer (hasar kaydı) tutarı TL; 0 = "tramer yok" denmiş; undefined = bilinmiyor. */
  tramer?: number;
  /** Eşleşen cümleler (kısa), denetim ve ekranda kaynak göstermek için. */
  evidence: string[];
}

/** Ayrıştırıcı sürümü: kurallar değişince artırılır, geri doldurma bu sürümden eski kayıtları yeniden hesaplar. */
export const DESC_DAMAGE_VERSION = 2;

const NUMBER_WORDS: Record<string, number> = { bir: 1, iki: 2, uc: 3, dort: 4, bes: 5, alti: 6, yedi: 7, sekiz: 8, dokuz: 9, on: 10 };
const NUM = String.raw`(\d{1,2}|bir|iki|uc|dort|bes|alti|yedi|sekiz|dokuz|on)`;

function toNumber(raw: string): number {
  return /^\d+$/.test(raw) ? Number(raw) : NUMBER_WORDS[raw] ?? 0;
}

/** Türkçe karakterleri sadeleştirir; bitişik cümleleri ("mevcuttur" + "Motorunda") ve rakam-harf bitişikliğini ("4PARÇA") ayırır. */
export function normalizeDescription(text: string): string {
  return (text || "")
    .replace(/([a-zçğıöşü])([A-ZÇĞİÖŞÜ][a-zçğıöşü])/g, "$1. $2")
    .toLocaleLowerCase("tr-TR")
    .replace(/ç/g, "c")
    .replace(/ğ/g, "g")
    .replace(/ı/g, "i")
    .replace(/ö/g, "o")
    .replace(/ş/g, "s")
    .replace(/ü/g, "u")
    .replace(/[âä]/g, "a")
    .replace(/[îï]/g, "i")
    .replace(/û/g, "u")
    .replace(/(\d)([a-z])/g, "$1 $2")
    .replace(/([a-z])(\d)/g, "$1 $2")
    .replace(/e{2,}n\b/g, "en") // "değişeen"
    .replace(/parca(?=(?:degis|boya|lokal|tramer))/g, "parca ") // "3 parçadeğişen 1 parçatramer" (satır sonu yutulmuş)
    .replace(/[ \t]+/g, " ");
}

/** Cümlelere ve yan cümlelere böler: nokta, ünlem, madde imi, ayraç çizgileri ve "ama / fakat / ancak / sadece". */
function clauses(text: string): string[] {
  return text
    // Nokta iki rakam arasındaysa bölünmez: "12.500 TL", "1.6 TDI".
    .split(/(?:(?<!\d)\.|\.(?!\d)|[!?;\n•|*✓✔►▪●■□])+|\s[-–—=_>]{2,}\s?|[-–—_=>]{3,}|\s(?:ama|fakat|ancak|sadece|yalnizca|yalniz)\s/)
    .map((c) => c.trim())
    .filter((c) => c.length > 2);
}

// --- parçalar ---------------------------------------------------------------------------------------------------

const SIDE = String.raw`(?:(sag|sol)\s+)?`;
const POS = String.raw`(?:(on|arka)\s+)?`;

interface PartHit {
  name: string;
  index: number;
  end: number;
}

/** Yan cümledeki kaporta parçaları (konumlarıyla). "cam tavan", "otomatik kapı", "5 kapı" parça sayılmaz. */
function findParts(clause: string): PartHit[] {
  const hits: PartHit[] = [];
  const push = (name: string, m: RegExpMatchArray) => hits.push({ name, index: m.index!, end: m.index! + m[0].length });
  const sideName = (s?: string) => (s === "sag" ? "Sağ " : s === "sol" ? "Sol " : "");
  const posName = (p?: string) => (p === "on" ? "Ön " : p === "arka" ? "Arka " : "");

  for (const m of clause.matchAll(new RegExp(String.raw`\b${SIDE}${POS}(?:${SIDE})?camurlu(?:k|gu|kta|gun|klar)\b`, "g"))) {
    push(`${sideName(m[1] || m[3])}${posName(m[2])}Çamurluk`.trim(), m);
  }
  for (const m of clause.matchAll(new RegExp(String.raw`\b${SIDE}${POS}(?:${SIDE})?kapi(?:si|da|nin|lar)?\b`, "g"))) {
    const side = m[1] || m[3];
    // "otomatik kapı", "5 kapı", "kapı kolu" kaporta parçası değildir: yönü/konumu yazılmamışsa yalnızca ardından durum gelirse sayılır.
    if (!side && !m[2] && !/^\s*(boya|lokal|degis|orijinal|orjinal|yarim)/.test(clause.slice(m.index! + m[0].length))) continue;
    push(`${sideName(side)}${posName(m[2])}Kapı`.trim(), m);
  }
  for (const m of clause.matchAll(/\b(?:(on|arka)\s+)?tampon(?:u|da|lar)?\b/g)) push(m[1] === "arka" ? "Arka Tampon" : m[1] === "on" ? "Ön Tampon" : "Tampon", m);
  for (const m of clause.matchAll(/\b(?:(motor|on|arka)\s+)?kaput(?:u|ta|un)?\b/g)) push(m[1] === "arka" ? "Arka Kaput" : "Motor Kaputu", m);
  for (const m of clause.matchAll(/\bbagaj(?:\s+kapag(?:i|inda))?\b/g)) push("Arka Kaput", m);
  for (const m of clause.matchAll(/\b(cam\s+|panoramik\s+|acilir\s+)?tavan(?:i|da)?\b/g)) if (!m[1]) push("Tavan", m);
  for (const m of clause.matchAll(/\b(?:(sag|sol)\s+)?mars[pb]iyel\w*/g)) push(`${sideName(m[1])}Marşpiyel`.trim(), m);
  // Panel yalnızca yönüyle/konumuyla kaporta parçasıdır: "gösterge paneli", "dokunmatik panel" değildir.
  for (const m of clause.matchAll(/\b(?:(sag|sol)\s+)?(?:(on|arka)\s+)?panel\w*/g)) if (m[1] || m[2]) push(`${sideName(m[1])}${posName(m[2])}Panel`.trim(), m);
  return hits.sort((a, b) => a.index - b.index);
}

// --- durumlar ---------------------------------------------------------------------------------------------------

type State = "Boyanmış" | "Lokal Boyanmış" | "Değişmiş" | "Orijinal";

interface StateHit {
  state: State;
  index: number;
  end: number;
}

/** Boyayla ilgili olup kaporta boyası olmayanlar: jant, kaliper, koruma, seramik, folyo, kalınlık ölçümü, boyasız göçük onarımı. */
const PAINT_TRAP = /(jant|kaliper|koruma|seramik|ppf|folyo|kalinlik|olcum|gocuk\s+duzelt|duzeltme|pasta|cila|motor\s+blo|kabin\s+ici|ic\s+aksam|tampon\s+alti)/;

function findStates(clause: string): StateHit[] {
  const hits: StateHit[] = [];
  const push = (state: State, m: RegExpMatchArray) => hits.push({ state, index: m.index!, end: m.index! + m[0].length });
  for (const m of clause.matchAll(/\b(lokal|yarim|rotus|rutus)\s*(boya\w*)?/g)) if (m[1] !== "yarim" || m[2]) push("Lokal Boyanmış", m);
  for (const m of clause.matchAll(/\bboya(li|lidir|nmis|nmistir|ndi|si\s+(?:var|mevcut)\w*|\s+(?:var|mevcut)\w*)?\b/g)) {
    const before = clause.slice(Math.max(0, m.index! - 8), m.index!);
    if (/(lokal|yarim|rotus|rutus)\s*$/.test(before)) continue;
    const near = clause.slice(Math.max(0, m.index! - 20), m.index! + m[0].length + 20);
    if (PAINT_TRAP.test(near)) continue;
    push("Boyanmış", m);
  }
  for (const m of clause.matchAll(/\bdegis(en|mis|mistir|ik|ti|tirildi|tirilmis\w*|imi\s+yapil\w*)\b/g)) push("Değişmiş", m);
  for (const m of clause.matchAll(/\b(orijinal\w*|orjinal\w*|boyasiz\w*)\b/g)) push("Orijinal", m);
  return hits.sort((a, b) => a.index - b.index);
}

const NEGATION_WORDS = String.raw`yok|yoktur|yoktu|bulunmamaktadir|bulunmuyor|bulunmaz|mevcut\s+degil\w*|olmayan|dahi\s+yok\w*|kesinlikle\s+yok\w*|yoktir`;
const NEGATION = new RegExp(String.raw`\b(${NEGATION_WORDS})\b`);
const UNKNOWN = /(bilgi(m|miz)?\s+(yok|bulunma)|bilinmiyor|emin\s+degil|hatirl|kesin\s+bilgi|olabilir|tahmin|cikabilir)/;
/**
 * "İşaretli olanlar haricinde hatasız boyasız", "bunun haricinde değişen ve boya yoktur": temiz beyanı yalnızca KALAN parçalar
 * içindir, işlemli parçalar şemada ya da başka cümlededir. 5 Ara 2026 ölçümü: kaynağı hasarlı 14.058 ilanın 951'inde ayrıştırıcı
 * bu kalıp yüzünden "temiz" diyordu; kaynak bilgisi olmayan ilanda bu yanlış "Tamamı orjinal" olurdu.
 */
const EXCEPTION_REF = /\b(haric\w*|disinda\w*|isaretl\w*|isaretlen\w*|sablon\w*)\b/;
const POSITIVE = /\b(var|vardir|mevcut|mevcuttur|bulunmaktadir|bulunuyor|yapilmistir|yapildi|olup)\b/;
/** Durum sözcüğünün hemen ardındaki olumsuzluk (aradaki "kesinlikle", "hiç", "işlemi" gibi dolgu sözcükleri dışında başka isim yok). */
const IMMEDIATE_NEGATION = new RegExp(String.raw`^[\s,:;=-]*(?:(?:kesinlikle|kesin|hic|hicbir|islem\w*|parca\w*)[\s,:;=-]+)*(?:${NEGATION_WORDS}|degil\w*)\b`);

/**
 * Durum sözcüğü bir iddia mı ("boyalı", "boyanmış", "değişmiş", "lokal", "lokal boyalı")? Çıplak isimler ("boya", "lokal boya",
 * "değişen") olumsuz listelerde de geçer ("boya veya değişen yoktur"); onlarda yakındaki olumsuzluk parçaya uygulanır.
 */
function isAssertedState(state: StateHit, clause: string): boolean {
  const word = clause.slice(state.index, state.end).trim();
  if (state.state === "Değişmiş") return word !== "degisen";
  if (state.state === "Lokal Boyanmış") return !/boya$/.test(word);
  return word !== "boya";
}

/** Bir "değiş" fiili kaporta değil de bakım parçası için mi (yağ, lastik, akü, kayış, cam, plaka, km…)? */
const MECHANICAL = /(yag|filtre|lastik|aku|kayis|triger|balata|amortisor|rulman|salincak|rot\b|buji|cam\b|camlar|plaka|zincir|disli|debriyaj|baski|disk|egzoz|radyator|conta|takoz|sanziman|turbo|enjektor|pompa|kampana|fren|silecek|ampul|ekran|koltuk|doseme|kilometre|km\b|fiyat|kosul|renk|alt\s+takim|motor|mazot|akis|tesisat|kafa|kumanda|anahtar|sensor|teyp|jant|devirdaim|marsi?\b|sarj|kablo|hortum|kampanya|sahib|sahip|isim|is\b|isimiz|plan|sehir|adres|program|degisebilir|degiskenlik)/;

// --- ana fonksiyon -----------------------------------------------------------------------------------------------

export function parseDescriptionDamage(description: string | null | undefined): DescriptionDamage {
  const result: DescriptionDamage = { fullyPainted: false, painted: 0, localPainted: 0, changed: 0, paintClean: false, changeClean: false, parts: [], evidence: [] };
  const text = normalizeDescription(description || "");
  if (!/boya|degis|hatasiz|orijinal|orjinal|tramer|lokal/.test(text)) return result;

  const partStates = new Map<string, State>();
  const countPainted: number[] = [];
  const countLocal: number[] = [];
  const countChanged: number[] = [];
  const note = (clause: string) => {
    if (result.evidence.length < 4) result.evidence.push(clause.slice(0, 140));
  };

  for (const clause of clauses(text)) {
    if (UNKNOWN.test(clause)) continue;
    let used = false;

    // 1) Tamamı boyalı
    if (/\b(komple|tamami|tamamen|full|tum\s+arac|butun\s+arac)\s+boya(li|nmis|lidir)?\b/.test(clause) && !PAINT_TRAP.test(clause)) {
      result.fullyPainted = true;
      used = true;
    }

    // 2) Sayılar: "2 parça boyalı", "3 4 parça boya", "1 değişen", "değişen 2 parça", "1 tam 2 parça lokal boya"
    const countRe = new RegExp(String.raw`\b${NUM}(?:\s*(?:-|\/|ila|veya)?\s*${NUM})?\s+(tam\s+)?(?:parca\s+|adet\s+|parcada\s+)?(lokal\s+|yarim\s+)?(boya\w*|degis\w*)`, "g");
    for (const m of clause.matchAll(countRe)) {
      const n = Math.max(toNumber(m[1]), m[2] ? toNumber(m[2]) : 0);
      if (n <= 0 || n > 13) continue;
      const word = m[5];
      if (/^degis/.test(word) && !/^degis(en|mis|ik)/.test(word)) continue; // "2 değişti" gibi fiil ve "değişebilir"
      if (/^boya/.test(word) && PAINT_TRAP.test(clause.slice(m.index!, m.index! + m[0].length + 20))) continue;
      if (/^degis/.test(word)) countChanged.push(n);
      else if (m[4]) countLocal.push(n);
      else countPainted.push(n);
      used = true;
    }
    const afterRe = new RegExp(String.raw`\b(lokal\s+)?(boya(?:li|nan|nmis)?|degisen)(?:\s+parca(?:lar|si)?)?\s*[:=]?\s*${NUM}(?:\s*(?:-|\/)\s*${NUM})?\s+(?:parca|adet)\b`, "g");
    for (const m of clause.matchAll(afterRe)) {
      const n = Math.max(toNumber(m[3]), m[4] ? toNumber(m[4]) : 0);
      if (n <= 0 || n > 13) continue;
      if (m[2] === "degisen") countChanged.push(n);
      else if (m[1]) countLocal.push(n);
      else countPainted.push(n);
      used = true;
    }
    // "1 tam 2 parça lokal boya": "tam" sayısı boyalıdır
    for (const m of clause.matchAll(new RegExp(String.raw`\b${NUM}\s+tam\b`, "g"))) {
      const n = toNumber(m[1]);
      if (n > 0 && n <= 13 && /boya/.test(clause)) countPainted.push(n);
    }

    // 3) Parça + durum: "sağ ön çamurluk boyalı", "kaput ve tavan değişen", "sol arka kapı lokal boyalı"
    const parts = findParts(clause);
    const states = findStates(clause);
    if (parts.length > 0 && states.length > 0) {
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        // Parçadan sonraki ilk durum (araya başka parça girebilir: "kaput ve tavan boyalı"); yoksa hemen önündeki ("boyalı: kaput").
        let state = states.find((s) => s.index >= part.end && s.index - part.end < 60);
        if (!state) state = [...states].reverse().find((s) => s.end <= part.index && part.index - s.end < 25);
        if (!state) continue;
        const between = clause.slice(Math.min(part.end, state.index), Math.max(part.end, state.index));
        // "X haricinde boyasız" → X işlemli (durumu başka yerde); "tavan hariç boyalıdır" → tavan istisnadır, boyalı değildir.
        if (/haric|disinda/.test(between)) continue;
        // "değiş" fiili bakım parçası için olabilir: araya bakım sözcüğü girmişse sayılmaz
        if (state.state === "Değişmiş" && MECHANICAL.test(between)) continue;
        // Olumsuz cümle: "kaput boya yok", "sağ çamurluk boyalı değil", "hiçbir parçasında boya veya değişen yoktur" → parça orijinal. Durum bir İDDİA ise
        // ("boyalı", "değişmiş", "lokal") ve olumsuzluk hemen ardında değilse olumsuzluk araya giren isme aittir: "kaput lokal boyalı,
        // başka işlem yok", "sol kapı boyalı değişen yok" (5 Ara 2026: bu cümlelerde parça orijinal sayılıp araç temiz görünüyordu).
        const after = clause.slice(state.end, state.end + 40);
        const negatedHere = IMMEDIATE_NEGATION.test(after) || (!isAssertedState(state, clause) && NEGATION.test(after.slice(0, 25)));
        if (state.state !== "Orijinal" && negatedHere) {
          partStates.set(part.name, "Orijinal");
          continue;
        }
        const prev = partStates.get(part.name);
        if (!prev || prev === "Orijinal" || state.state === "Değişmiş") partStates.set(part.name, state.state);
        used = true;
      }
    }

    // 4) Temiz beyanı: "boyasız", "değişensiz", "hatasız", "boya yok", "hata boya değişen tramer yoktur", "boyanan ya da değişen parçası bulunmamaktadır"
    const hasPositiveDamage = countPainted.length + countLocal.length + countChanged.length > 0 && used;
    if (!hasPositiveDamage && !EXCEPTION_REF.test(clause)) {
      if (/\bboyasiz\b|\bboyasizdir\b|\bboyasizdir\b/.test(clause) && !/gocuk|duzelt/.test(clause)) {
        result.paintClean = true;
        used = true;
      }
      if (/\b(degisensiz\w*|hatasiz\w*|kazasiz\s+hatasiz)\b/.test(clause)) {
        result.changeClean = true;
        used = true;
      }
      // Olumsuzlanan isim listesi: "boya değişen yok", "hata, boya, değişen ve tramer yoktur", "boya: yok değişen: yok"
      const negIdx = clause.search(NEGATION);
      if (negIdx >= 0 && !POSITIVE.test(clause.slice(0, negIdx).replace(/\bolup\b/, ""))) {
        const head = clause.slice(0, negIdx + 30);
        const paintNeg = /\bboya(?:\s*[:=-]?\s*(?:yok|yoktur))?\b|\bboyanan\b|\bboyasi\b|\blokal\s+boya\b/.test(head) && !PAINT_TRAP.test(head);
        const changeNeg = /\bdegisen\w*\b|\bhata\b|\bhatasi\b|\bdegiseni\b/.test(head);
        if (paintNeg && parts.length === 0) {
          result.paintClean = true;
          used = true;
        }
        if (changeNeg && parts.length === 0) {
          result.changeClean = true;
          used = true;
        }
      }
      // "boya : yok değişen : yok" (ayrı ayrı olumsuzlanmış)
      if (/\bboya\s*[:=]?\s*yok/.test(clause)) result.paintClean = true;
      if (/\bdegisen\s*[:=]?\s*yok/.test(clause)) result.changeClean = true;
    }

    // 5) Tramer: "tramer 7 bin TL", "tramer kaydı: 12.500", "41 bin trameri", "tramersiz", "tramer yok"
    const tramerAmount =
      clause.match(/\btramer\w*(?:\s+(?:kaydi|kayit|tutari|toplam|var|vardir|mevcut))*\s*[:=]?\s*(\d{1,3}(?:[.\s]\d{3})+|\d{1,7})(?:[.,]\d{1,2})?\s*(bin|b\b|k\b)?/) ||
      clause.match(/\b(\d{1,3}(?:[.\s]\d{3})+|\d{1,7})\s*(bin|b\b|k\b)?\s*(?:tl|₺|lira)?\s*(?:lik\s+)?(?:tramer|hasar\s+kayd)/);
    if (tramerAmount) {
      const value = Number(tramerAmount[1].replace(/[.\s]/g, "")) * (tramerAmount[2] ? 1000 : 1);
      if (value >= 100 && value <= 5_000_000) {
        result.tramer = Math.max(result.tramer ?? 0, value);
        used = true;
      }
    } else if (/\btramersiz\w*|\btramer\w*(?:\s+kaydi)?\s*[:=]?\s*(yok|yoktur|bulunmamaktadir)|\b(hasar\s+kaydi|hasar\s+kayitsiz|hasarkaydi)\s*(yok|yoktur|bulunmamaktadir)?|\bhasar\s+kayitsiz/.test(clause) && result.tramer === undefined) {
      if (/tramer|hasar\s*kay/.test(clause) && (NEGATION.test(clause) || /siz\b|sizdir/.test(clause))) {
        result.tramer = 0;
        used = true;
      }
    }

    if (used) note(clause);
  }

  for (const [name, state] of partStates) if (state !== "Orijinal") result.parts.push({ name, state });
  const partCount = (state: string) => result.parts.filter((p) => p.state === state).length;
  result.painted = Math.max(countPainted.length ? Math.max(...countPainted) : 0, partCount("Boyanmış"));
  result.localPainted = Math.max(countLocal.length ? Math.max(...countLocal) : 0, partCount("Lokal Boyanmış"));
  result.changed = Math.max(countChanged.length ? Math.max(...countChanged) : 0, partCount("Değişmiş"));
  // İşlem bildirilmişse "boyasız / değişensiz" yalnızca kalan parçalar içindir ("X haricinde boyasız").
  if (result.painted || result.localPainted || result.fullyPainted) result.paintClean = false;
  if (result.changed) result.changeClean = false;
  return result;
}

/** Ayrıştırma sonucu boya/değişen için bir şey söylüyor mu? */
export function hasDamageInfo(d: DescriptionDamage): boolean {
  return d.fullyPainted || d.painted + d.localPainted + d.changed > 0 || d.paintClean;
}

/**
 * Sonucu sitenin özet diline çevirir ("1 değişen, 2 boyalı", "Tamamı boyalı", "Tamamı orjinal"). Bilgi yoksa ya da yalnızca
 * "değişen yok" denip boya bilinmiyorsa undefined: "değişen yok" yazmak parseDamageReport'ta aracı tamamen temiz gösterirdi.
 */
export function descriptionDamageSummary(d: DescriptionDamage): string | undefined {
  if (d.fullyPainted) return "Tamamı boyalı";
  const bits = [d.changed ? `${d.changed} değişen` : "", d.painted ? `${d.painted} boyalı` : "", d.localPainted ? `${d.localPainted} lokal boyalı` : ""].filter(Boolean);
  if (bits.length) return bits.join(", ");
  if (d.paintClean) return "Tamamı orjinal";
  return undefined;
}
