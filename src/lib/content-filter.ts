/**
 * Kural tabanlı içerik filtresi (küfür, hakaret, dış bağlantı, kapora).
 *
 * NEDEN AYRI BİR KATMAN: ilan açıklamasını denetleyen tek şey Gemini idi ve
 * yanıt alınamayınca (API anahtarı yok, günlük kota bitti, zaman aşımı, 5xx)
 * ilan olduğu gibi ONAYLANIYORDU. Soru, cevap, yorum ve teklif mesajlarında ise
 * hiç denetim yoktu. Bu filtre yapay zekadan bağımsız, deterministik ve ücretsizdir;
 * yapay zeka ikinci katman olarak kalır.
 *
 * Yanlış pozitiflere karşı sözcük tabanlıdır ("sıkıntısız", "Amasya", "sıkışık"
 * geçmemeli): kısa kökler yalnızca tam sözcük olarak, uzun kökler önek olarak eşleşir.
 */

export type ContentCategory = "profanity" | "scam" | "link";

export interface ContentVerdict {
  ok: boolean;
  category?: ContentCategory;
  /** Kullanıcıya gösterilecek kısa, kibar açıklama. */
  reason?: string;
}

const OK: ContentVerdict = { ok: true };

/** Görünmez karakterleri eler, Türkçe kurala göre küçük harfe çevirir (ı/i ayrımı korunur). */
function lowerForFilter(text: string): string {
  return (text || "")
    .normalize("NFKC")
    .replace(/[​-‍⁠﻿­]/g, "")
    .toLocaleLowerCase("tr-TR");
}

/** Türkçe harfleri sadeleştirir (ç→c, ı→i …); harf sayısı değişmez. */
function foldLetters(text: string): string {
  return text
    .replace(/ç/g, "c")
    .replace(/ğ/g, "g")
    .replace(/ı/g, "i")
    .replace(/İ/g, "i")
    .replace(/ö/g, "o")
    .replace(/ş/g, "s")
    .replace(/ü/g, "u")
    .replace(/[âä]/g, "a")
    .replace(/[îï]/g, "i")
    .replace(/û/g, "u");
}

/** Türkçe harfleri sadeleştirir, büyük/küçük harf ve görünmez karakterleri eler. */
export function foldForFilter(text: string): string {
  return foldLetters(lowerForFilter(text));
}

const LEET: Record<string, string> = {
  "0": "o",
  "1": "i",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  "@": "a",
  $: "s",
  "!": "i",
};

/** "2.0cc" bölününce kalan "0cc" gibi sayı + birim parçaları. */
const UNIT_AFTER_NUMBER = /^\d+(cc|hp|ps|kw|km|kg|lt|tl|nm|cm|mm|bg|v|x)$/;

/**
 * "s1kt1r", "0rospu" gibi rakamla gizlenmiş sözcükleri çözer (yalnızca harf içeren sözcüklerde).
 * Sayı + birim ("2.000cc" → "000cc", "150hp") ve model kodları ("GO7", "A4", "C180") çözülmez: eskiden
 * "000cc" → "ooocc" → "oc", "GO7" → "got" olup küfür sayılıyordu. Gizleme tek tek rakamla yapılır, ardışık
 * iki rakam ya da sonda rakam olan sözcük gizlenmiş küfür değildir.
 */
function deLeet(token: string): string {
  if (!/\p{L}/u.test(token)) return token;
  if (!/[013457@$!]/.test(token)) return token;
  if (/\d{2}/.test(token) || /\p{L}\d+$/u.test(token) || UNIT_AFTER_NUMBER.test(token)) return token;
  return token.replace(/[013457@$!]/g, (c) => LEET[c] || c);
}

/** Ardışık aynı harfleri teke indirir: "amkkkk" → "amk", "orospuuu" → "orospu", "yarrrak" → "yarak". */
function squash(token: string): string {
  return token.replace(/(\p{L})\1+/gu, "$1");
}

const normalizeWord = (word: string) => squash(foldForFilter(word));

// Yalnızca TAM SÖZCÜK olarak eşleşenler (kısa ve başka sözcüklerin içinde geçebilenler).
// "AMG" gibi meşru araç terimleri bilerek listede yok. Sözlükler, uzatılmış yazımlarla
// karşılaştırılabilmesi için squash() ile normalleştirilir.
const EXACT_TOKENS = new Set(
  [
    "amk", "aq", "amq", "oc", "pic", "piclik", "picler", "got", "gotu", "gotum", "gotunu", "gotune",
    "gotlek", "gotveren", "ibne", "ibnelik", "ibneler", "sikim", "sikimi", "sikime", "sikimde", "sikerim",
    "sikeyim", "siktir", "siktirgit", "siktirin", "siktim", "sikti", "sikik", "sikiklik", "sikismek", "sikis",
    "amcik", "amciklar", "yarrak", "yarragim", "yarrakli", "dalyarrak", "dalyarak", "salak", "aptal", "gerzek",
    "dangalak", "andaval", "angut", "pust", "gavat", "kahpe", "haysiyetsiz", "serefsiz",
    "gerizekali", "pezevenk", "orospu", "orospular", "fuck", "fucker", "fucking", "shit", "bitch", "asshole",
    "bastard", "motherfucker",
  ].map(normalizeWord)
);

// Önek olarak eşleşenler (uzun ve belirgin kökler; ek almış hâllerini de yakalar).
const PREFIX_STEMS = [
  "orospu", "pezevenk", "yarrak", "aminakoy", "amina", "amcik", "siktir", "sikeyim", "sikerim", "gotunu",
  "gotveren", "ibne", "kahpe", "dalyarak", "dalyarrak", "fuck", "motherfuck", "gerizekali", "serefsiz",
].map(normalizeWord);

// Kısa parçalara bölünerek gizlenenler ("sik tir", "or.os.pu") için parçaların birleşiminde aranan uzun kökler.
const COMPACT_STEMS = ["siktir", "orospu", "pezevenk", "aminakoy", "motherfuck", "gerizekali"].map(normalizeWord); // "yarak" yok: tanıyarak, sağlayarak gibi sözcüklerde geçiyor; sözcük kontrolü yakalar

const TOKEN_SPLIT = /[^\p{L}\p{N}@$!]+/u;

/** Bölünmüş yazımda birleştirilen parçaların en uzun boyu: "değişik tir" gibi gerçek sözcükler birleşmesin. */
const FRAGMENT_MAX = 3;

/*
 * Aracı anlatan sözcükler HİÇBİR bağlamda küfür sayılmaz, bu yüzden sözlüklerde yoklar: "sürtük" (sürtme izi:
 * "ezik, çizik, sürtük yoktur", "jant sürtük"), "yamuk" ("kaput yamuk"), "sürtme", "ezik", "göçük", "vuruk"…
 * Eskiden "sürtük" yanında hasar sözcüğü yoksa hakaret sayılıyordu; satıcı yalnızca "sürtük var" yazınca ilanı
 * reddediliyordu (5 Ara 2026). Liste content-filter.test.ts'teki "araç terimleri" testinde.
 */

/** Metinde aracın durumunu anlatan, küfre benzeyebilen bir terim var mı (yapay zeka denetiminin yanlış alarmı için). */
const CAR_CONDITION_TERM = /(^|[^\p{L}])(surtu[kg]|surtm|surtun|yamu[kl]|ezik|gocuk|cizik|vuruk|catlak|pic\s+motor|paddle\s+shit)/u;
export function mentionsCarConditionTerm(text: string): boolean {
  return CAR_CONDITION_TERM.test(foldForFilter(text));
}

/** Sıkmak/sıktırmak fiilinin nesnesi olan parçalar: "motor sikti" (motor sıktı), "vida siktim" Türkçe karaktersiz yazımda. */
const SQUEEZE_OBJECT = /^(motor|piston|vida|civata|somun|bijon|yag|sprey|silikon|kelepce|hortum|conta)/;

/** Araç dilinde başka anlamı olan sözcükler; komşu sözcüğe bakarak karar verilir. */
function benignInContext(token: string, raw: string, prev: string | undefined, next: string | undefined): boolean {
  // "piç motor(dur)" başka modelden takılmış motor demek
  if (token === "pic") return Boolean(next?.startsWith("motor"));
  if (token === "oc") return raw.includes("ö") || /^\d/.test(next ?? ""); // "öç parça" yazım hatası, "Mahle OC 574" filtre kodu
  if (token === "salak") return next === "sacma"; // "salak saçma fiyatlar" deyimi kişiye hakaret değil
  if (token === "shit") return prev === "paddle" || prev === "padle" || prev === "gear" || next === "paddle"; // "paddle shift" yazım hatası
  if ((token === "sikti" || token === "siktim") && SQUEEZE_OBJECT.test(prev ?? "")) return true;
  // Türkçe karaktersiz "sıktırmayacak" → "siktirmayacak": ünlü uyumu gereği kalın ünlüyle (a, o, u) süren ek "sık-" fiilinindir.
  if (token.startsWith("siktir") && /^[^aeiou]*[aou]/.test(token.slice(6))) return true;
  return false;
}

const SCAM_PATTERNS: RegExp[] = [
  /\bkapora\b|\bkaparo\b/, // taksitli/kredili satıştaki "peşinat" görmeden para göndermek değildir, engellenmez
  /\bon\s*odeme\b|\bonden\s*odeme\b/,
  /\biban\b|\btr\d{2}\s?\d{4}/,
  /\bwestern\s*union\b|\bpapara\b|\bmoneygram\b/,
  /\bhavale\s*(ile|yap)/,
];

const LINK_PATTERNS: RegExp[] = [
  /https?:\/\//,
  /\bwww\./,
  /\b[a-z0-9-]{2,}\.(com|net|org|info|biz|xyz|app|co|io|tr|shop|site|online)\b/,
  /\b(whatsapp|whatsap|watsap|telegram|instagram|insta|facebook|snapchat|viber|signal)\b/,
  /\bwp['’]?(dan|den|tan|ten)?\b/,
];

const isProfaneToken = (token: string) =>
  EXACT_TOKENS.has(token) || (token.length >= 4 && PREFIX_STEMS.some((stem) => token.startsWith(stem)));

/**
 * Metinde küfür/hakaret var mı?
 *
 * Eskiden tüm metnin harfleri boşluksuz birleştirilip "siktir" aranıyordu: "çamurluk DEĞİŞİKTİR", "eksiktir",
 * "klasiktir", "yaklaşık tır" küfür sayılıyor, bu ifadeleri yazan kullanıcının ilanı, sorusu ve mesajı
 * reddediliyordu (çekilen 50 bin ilan açıklamasının 121'i bu yüzden "küfürlü" görünüyordu). Artık yalnızca
 * gerçekten bölünmüş yazım (tek harfler ya da en fazla 3 harflik parçalar) birleştirilir.
 */
export function containsProfanity(text: string): boolean {
  const lowered = lowerForFilter(text);
  if (!lowered.trim()) return false;

  const raws = lowered.split(TOKEN_SPLIT).filter(Boolean);
  const tokens = raws.map((raw) => squash(deLeet(foldLetters(raw))));

  for (let i = 0; i < tokens.length; i++) {
    const raw = raws[i];
    const prev = tokens[i - 1];
    const next = tokens[i + 1];
    // Noktasız "sık" ailesi (sıktım, sıktırmak, sıkıntı) küfür değildir; "sıktır git" yine yakalanır.
    if (raw.startsWith("sık") && !(tokens[i] === "siktir" && next === "git")) continue;
    for (const token of new Set([tokens[i], tokens[i].replace(/i+$/, "")])) {
      if (token && isProfaneToken(token) && !benignInContext(token, raw, prev, next)) return true;
    }
  }

  // Bölünmüş yazım: "a m k", "s.i.k.t.i.r" (tek harfler) ve "sik tir", "or.os.pu" (kısa parçalar).
  const flush = (parts: string[], single: boolean) => {
    if (parts.length < 2) return false;
    const joined = squash(parts.join(""));
    if (single && isProfaneToken(joined)) return true;
    return COMPACT_STEMS.some((stem) => joined.includes(stem));
  };
  let letters: string[] = [];
  let fragments: string[] = [];
  for (let i = 0; i <= tokens.length; i++) {
    const token = tokens[i] ?? "";
    const isWord = /^\p{L}+$/u.test(token);
    if (isWord && token.length === 1) letters.push(token);
    else {
      if (flush(letters, true)) return true;
      letters = [];
    }
    if (isWord && token.length <= FRAGMENT_MAX && !raws[i]?.startsWith("sık")) fragments.push(token);
    else {
      if (flush(fragments, false)) return true;
      fragments = [];
    }
  }
  return false;
}

const PROFANITY_REASON = "Metinde küfür veya hakaret içeren ifadeler var. Lütfen kibar bir dil kullanın.";

/** Herkese açık kısa metinler (soru, cevap, yorum, mesaj, işletme adı): yalnızca küfür/hakaret. */
export function checkPublicText(text: string): ContentVerdict {
  if (containsProfanity(text)) return { ok: false, category: "profanity", reason: PROFANITY_REASON };
  return OK;
}

/** İlan metni: küfür + kapora/ön ödeme + dış bağlantı / mesajlaşma uygulaması yönlendirmesi. */
export function checkListingText(fields: Array<string | undefined | null>): ContentVerdict {
  const text = fields.filter(Boolean).join("\n");
  if (containsProfanity(text)) return { ok: false, category: "profanity", reason: PROFANITY_REASON };

  const folded = foldForFilter(text);
  if (SCAM_PATTERNS.some((p) => p.test(folded))) {
    return {
      ok: false,
      category: "scam",
      reason: "Açıklamada kapora, ön ödeme veya IBAN gibi ifadeler olamaz. Ödemeler platform dışında, aracı görerek yapılmalıdır.",
    };
  }
  if (LINK_PATTERNS.some((p) => p.test(folded))) {
    return {
      ok: false,
      category: "link",
      reason: "Açıklamada web adresi veya mesajlaşma uygulaması yönlendirmesi olamaz. İletişim için telefon alanını kullanın.",
    };
  }
  return OK;
}
