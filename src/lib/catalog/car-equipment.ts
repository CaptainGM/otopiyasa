/**
 * KARŞILAŞTIRMA DONANIM MATRİSİ
 *
 * Her hücrenin bir dayanağı vardır ve ekranda dayanağına göre gösterilir:
 *  - "ilan": ilanın kendi metninde (başlık + açıklama) açıkça yazıyor ya da açıkça "yok" deniyor. Kesin; düz renk.
 *  - "paket": ilanda yazmıyor ama AYNI paketteki (kaynağın model adresi + model yılı ±1) ilanların en az %40'ı yazıyor
 *    (bkz. package-equipment.ts). Ölçülmüş paydır; "~" ile ve yüzdesiyle gösterilir.
 *  - "kural": paket adı kuralı (trim-packages.ts), dönem ya da mevzuat kuralı. Doğrulanmamış tahmindir; "~" ile gösterilir.
 *  - yoksa "bilinmiyor" (istemci AI tahminini, paket + yıl başına tek cevap olarak, "~" ile ekleyebilir).
 *
 * 6 Ara 2026 ölçümü (52.004 yayındaki ilan, scratch/equip-measure2.ts; metin başvurusu bu dosyadaki desenler): eski motorda
 * hücrelerin %27,8'i kaynaksız kurallardan DÜZ "Var", %19,2'si düz "Yok" alıyordu; satıcının "var" yazdığı 6.578 hücrede tablo
 * "Yok" diyordu (dönem/paket kuralı metni eziyordu); metni açık hücrelerde kuralın kararı %5,7 ters düşüyordu. "5\s*\d" gibi
 * desenler başlıktaki "150.000 KM"yi yakalayıp BMW 1 Serisi'ni yönetici segmenti sayıyor, deri koltuk "Var" yazıyordu; paket adı
 * açıklamada geçen herhangi bir kelimeden ("life", "business", "style") seçiliyordu. Yeni motorda: çelişki 0, ters düşme %2,1
 * (kural %3,3, paket payı %0,03), kural sonucu tahmin olarak işaretli. Ayrıntılı ilan testi (açıklamasında ≥8 donanım yazan
 * 10.132 ilan, ilanın kendisi paketten çıkarılarak; scratch/equip-detail-test.ts): paket payı ≥ %40 olan "~Var" hücrelerinde ilan
 * da yazıyor %75,7 (≥ %50: %78,6; ≥ %30: %71,9); kural "~Yok" hücrelerinde ilan yazmıyor %94,6. Standart güvenlik donanımı (ESP,
 * ISOFIX) ayrıntılı ilanlarda bile %20-25 yazıldığından bu oranlar alt sınırdır.
 */

import { matchTrimPackage } from "./trim-packages";
import { listingVariantKey } from "@/lib/listing-variant";

/**
 * "var": donanım var. "yok": donanım yok. "bilinmiyor": hiçbir dayanak yok; bu "yok" demek değildir, ayrı gösterilir.
 */
export type EquipmentStatus = "var" | "yok" | "bilinmiyor";
/** Dayanak: "ilan" ve "mevzuat" kesin; "paket" ve "kural" tahmin ("~"). Ekran kararı: lib/certainty.ts isCertainEquipmentSource. */
export type EquipmentSource = "ilan" | "paket" | "kural" | "mevzuat";

export interface EquipmentItem {
  id: string;
  name: string;
  present: boolean;
  status: EquipmentStatus;
  /** Durumun dayanağı; "bilinmiyor"da yok. */
  source?: EquipmentSource;
  /** Aynı paketteki ilan sayısı ve bu donanımı yazanların payı (0-1); paket istatistiği varsa. */
  packageCount?: number;
  packageShare?: number;
}

export interface EquipmentCategory {
  id: "safety" | "comfort" | "exterior" | "multimedia";
  title: string;
  items: EquipmentItem[];
}

export interface EvaluatedCarInfo {
  brand?: string;
  model?: string;
  title?: string;
  year?: number;
  vehicleClass?: string;
  description?: string;
  sourceSite?: string;
  listingUrl?: string;
  features?: {
    fuelType?: string;
    bodyType?: string;
    transmission?: string;
  };
}

/** Aynı paketteki ilanların donanım istatistiği: ilan sayısı ve donanım başına [yazan, "yok" diyen] ilan sayısı. */
export interface PackageEquipmentStats {
  count: number;
  features: Record<string, [number, number]>;
}

/** Paket payı bu kadar ilandan azsa kullanılmaz. */
export const PACKAGE_MIN_COUNT = 5;
/**
 * Aynı paketteki ilanların en az bu payı yazıyorsa hücre "~Var" olur. %40-50 arası payda ilanın da yazma oranı ~%71 (alt sınır);
 * bu hücreler aksi hâlde AI'nın kanıtsız tahminine kalıyordu.
 */
export const PACKAGE_PRESENT_SHARE = 0.4;
/** Paket kuralı bir donanımı "yok" sayıyor ama aynı paketteki ilanların bu kadarı (ve en az 3'ü) "var" yazıyorsa kural uygulanmaz. */
const PACKAGE_CONTRADICT_SHARE = 0.15;

/**
 * Metni karşılaştırma için sadeleştirir: küçük harf, Türkçe harfler ASCII'ye ("ı"→"i", "ş"→"s"...). Satıcılar aynı kelimeyi iki
 * biçimde de yazıyor ("kör nokta" / "kor nokta"); desenler sade biçimle yazılır.
 */
export function normalizeEquipmentText(text: string): string {
  return text
    .toLocaleLowerCase("tr-TR")
    .replace(/ı/g, "i")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
}

/**
 * Hasar/tramer/boya cümlelerindeki "yok"lar donanım olumsuzluğuyla karışmasın diye silinir ("HASAR KAYDI: YOKTUR" → donanım değil).
 */
function cleanDescriptionForEquipment(text: string): string {
  return normalizeEquipmentText(text)
    .replace(
      /(?:hasar|tramer|boya|degisen|hata|kusur|kaza|lokal|sasi|podye|direk|cizik|gocuk|cukur)(?:\s+(?:kaydi|durumu|bilgisi|dahi))?\s*[:=-]?\s*(?:yoktur|yok|bulunmamaktadir|bulunmuyor|0\s*tl)/g,
      " "
    )
    .replace(/hata\s*kusur(?:\s+\S+)?\s*(?:yoktur|yok)/g, " ");
}

/** Kısa olumsuzluk: donanım adından sonra en çok 3 kelime içinde "yok/hariç/bulunmuyor/değil". */
const NEGATION_TAIL = String.raw`(?:\s+[^\s,.;!?]+){0,3}?\s+(?:yok|yoktur|haric|bulunmuyor|bulunmamaktadir|mevcut\s+degil|degildir|olmayan)\b`;

interface FeatureDefinition {
  id: string;
  name: string;
  /** Donanımı açıkça anlatan ifadeler (sade metinde). */
  positive: RegExp[];
  /** Ek olumsuz ifadeler; ayrıca her olumlu ifadenin hemen ardından gelen kısa olumsuzluk aranır. */
  negative?: RegExp[];
}

function negationOf(re: RegExp): RegExp {
  return new RegExp(`(?:${re.source})${NEGATION_TAIL}`);
}

/** İlan metninde açıkça var / yok; hiç geçmiyorsa bilinmiyor. */
export function featureStatusInText(text: string, def: FeatureDefinition): EquipmentStatus {
  const cleaned = cleanDescriptionForEquipment(text);
  if (def.positive.some((re) => negationOf(re).test(cleaned)) || def.negative?.some((re) => re.test(cleaned))) return "yok";
  if (def.positive.some((re) => re.test(cleaned))) return "var";
  return "bilinmiyor";
}

const SAFETY_FEATURES: FeatureDefinition[] = [
  {
    id: "absEsp",
    name: "ESP (Elektronik Denge Kontrolü)",
    // Yalnız ABS, ESP demek değildir; elektronik denge kontrolünün marka adları da sayılır (DSC, VDC, VSC, VSA).
    positive: [/\b(?:esp|esc|dsc|vdc|vsc|vsa)\b/, /elektronik\s*denge/, /(?:denge|stabilite)\s*kontrol/],
  },
  {
    id: "hillHolder",
    name: "Yokuş Kalkış Desteği",
    positive: [/yokus(?:ta)?\s*kalkis/, /hill\s*(?:holder|hold|start|assist)/],
  },
  {
    id: "laneAssist",
    name: "Şerit Takip / Uyarı Sistemi",
    positive: [/serit\s*(?:takip|koruma|asist|ihlal|uyar|destek|ortala|tutma)/, /lane\s*(?:assist|keeping|keep|departure|centering)/, /seritte\s*kalma/],
  },
  {
    id: "blindSpot",
    name: "Kör Nokta Uyarı Sistemi",
    positive: [/kor\s*nokta/, /blind\s*spot/, /side\s*assist/, /\b(?:blis|bsm|bsd)\b/],
  },
  {
    id: "emergencyBrake",
    name: "Çarpışma Önleme & Acil Fren",
    positive: [
      /carpisma\s*(?:onle|uyar|ikaz|asist)/,
      /on\s*carpisma/,
      /acil\s*(?:durum\s*)?fren/,
      /otomatik\s*(?:acil\s*)?fren(?:leme)?\b/,
      /front\s*assist/,
      /city\s*safety/,
      /active\s*brake\s*assist/,
      /pre-?safe\s*brake/,
      /pre-?collision/,
      /\b(?:aeb|fcw)\b/,
    ],
  },
  {
    id: "adaptiveCruise",
    name: "Adaptif Hız Sabitleyici (ACC)",
    positive: [
      /adaptif\s*(?:hiz|cruise|seyir)/,
      /\bacc\b/,
      /distronic/,
      /mesafe\s*(?:takip|ayarli|koruma)/,
      /innodrive/,
      /travel\s*assist/,
      /pilot\s*assist/,
      /autopilot/,
      /(?:smart|radar)\s*cruise/,
      /radarli\s*hiz/,
    ],
  },
  {
    id: "airbags",
    name: "Hava Yastığı (En Az 6 Airbag)",
    positive: [/\b(?:6|7|8|9|10|12)\s*(?:adet\s*)?(?:hava\s*yastig|airbag)/, /(?:perde|yan|diz)\s*(?:hava\s*yastig|airbag)/],
  },
  {
    id: "isofix",
    name: "ISOFIX Çocuk Koltuğu",
    positive: [/isofix/, /i-size/, /cocuk\s*koltugu\s*sabitleme/],
  },
  {
    id: "tirePressure",
    name: "Lastik Basınç Uyarı Sistemi",
    positive: [/lastik\s*(?:hava\s*)?basinc/, /\btpms\b/, /tire\s*pressure/],
  },
];

const COMFORT_FEATURES: FeatureDefinition[] = [
  {
    id: "seatHeating",
    name: "Koltuk Isıtma",
    // "Isıtmalı" tek başına sayılmaz: ısıtmalı ayna, ısıtmalı direksiyon, ısıtmalı cam başka donanımlardır.
    positive: [
      /koltuk\S*\s+(?:[^\s,.;!?]+\s+){0,2}?isit(?:ma|ici|mali)/,
      /isitmali\s+(?:[^\s,.;!?]+\s+){0,1}?koltuk/,
      /seat\s*heat/,
      /heated\s*seat/,
      /\bk\.\s*isitma/,
    ],
  },
  {
    id: "seatCooling",
    name: "Koltuk Soğutma / Havalandırma",
    positive: [
      /koltuk\S*\s+(?:[^\s,.;!?]+\s+){0,2}?(?:sogutma|havalandirma|serinletme)/,
      /(?:sogutmali|havalandirmali|serinletmeli)\s+(?:[^\s,.;!?]+\s+){0,1}?koltuk/,
      /seat\s*ventilat/,
      /ventilated\s*seat/,
    ],
  },
  {
    id: "electricSeats",
    name: "Elektrikli / Hafızalı Koltuk",
    // "Spor koltuk" elektrikli koltuk değildir.
    positive: [
      /elektrikli\s+(?:[^\s,.;!?]+\s+){0,2}?koltuk/,
      /hafizali\s+(?:[^\s,.;!?]+\s+){0,1}?koltuk/,
      /koltuk\S*\s+hafiza/,
      /memory\s*seat/,
      /power\s*seat/,
      /\bh\.\s*koltuk/,
    ],
  },
  {
    id: "leatherSeats",
    name: "Deri Koltuk Döşeme",
    // Suni deri / deri görünümlü / yarı deri gerçek deri değildir.
    positive: [/(?<!suni\s)(?<!yari\s)(?<!yapay\s)\bderi\s+(?:[^\s,.;!?]+\s+){0,1}?(?:koltuk|doseme)(?!\s*gorunum)/, /\bnappa\b/, /\bleather\b(?!ette)/, /\b(?:vienna|dakota|merino|valcona)\s*deri/],
    negative: [/kumas\s*(?:koltuk|doseme)/],
  },
  {
    id: "digitalClimate",
    name: "Otomatik (Dijital) Klima",
    positive: [/dijital\s*klima/, /otomatik\s*klima/, /(?:cift|iki|uc|dort|2|3|4)\s*bolge\S*\s+(?:[^\s,.;!?]+\s+){0,1}?klima/, /climatronic/, /thermotronic/],
    negative: [/manuel\s*klima/],
  },
  {
    id: "keylessGo",
    name: "Anahtarsız Giriş & Çalıştırma",
    // "Start-stop sistemi" motorun kendiliğinden durmasıdır, anahtarsız çalıştırma değildir; tuş/düğme ile birlikte sayılır.
    positive: [
      /anahtarsiz/,
      /keyless/,
      /\bkessy\b/,
      /comfort\s*access/,
      /smart\s*key/,
      /akilli\s*anahtar/,
      /start[\s/-]*stop\s*(?:tus|dugme|buton)/,
      /push\s*(?:start|button)/,
      /motor\s*calistirma\s*(?:tus|dugme)/,
    ],
  },
  {
    id: "digitalCockpit",
    name: "Dijital Gösterge (Hayalet Ekran)",
    positive: [
      // Satıcılar dijital göstergeyi çoğu zaman tek kelimeyle yazıyor ("CAM TAVAN + HAYALET + NBT").
      /\bhayalet\b(?!\s*gibi)/,
      /dijital\s*(?:gosterge|kokpit|kadran|panel)/,
      /(?:virtual|digital|live)\s*cockpit/,
      /sanal\s*kokpit/,
      /active\s*info\s*display/,
      /\bi-?cockpit\b/,
      /\bmbux\b/,
    ],
  },
  {
    id: "heatedSteering",
    name: "Isıtmalı Direksiyon",
    positive: [/isitmali\s*direksiyon/, /direksiyon\s+(?:[^\s,.;!?]+\s+){0,1}?isit/, /heated\s*steering/, /\bi\.\s*direksiyon/],
  },
  {
    id: "ambientLighting",
    name: "İç Ambiyans Aydınlatma",
    // VW "ışık paketi" otomatik far/yağmur sensörüdür, ambiyans değildir; yalnız "iç ışık paketi" sayılır.
    positive: [/ambiyans|ambiance|ambient/, /ortam\s*aydinlatma/, /ic\s*(?:ortam\s*)?isik\s*paket/, /\b(?:30|64|256)\s*renk/],
  },
];

const EXTERIOR_FEATURES: FeatureDefinition[] = [
  {
    id: "camera360",
    name: "360° Çevre Görüş Kamerası",
    positive: [
      /360\s*(?:°|derece|')?\s*(?:kamera|gorus|view|cevre)/,
      /cevre\s*(?:gorus|kamera)/,
      /surround\s*view/,
      /kus\s*bakisi/,
      /(?:area|around|top)\s*view/,
      /\b(?:4|dort)\s*kamera/,
      /bird'?s?\s*eye/,
    ],
  },
  {
    id: "rearCamera",
    name: "Geri Görüş Kamerası",
    // "Geri görüş" tek başına iç dikiz aynası da olabilir; kamera ile birlikte sayılır.
    positive: [/geri\s*(?:gorus|vites)\s*kamera/, /park\s*kamera/, /arka\s*(?:park\s*)?kamera/, /rear\s*(?:view\s*)?camera/, /geri\s*kamera/],
  },
  {
    id: "parkingSensors",
    name: "Park Sensörü",
    positive: [/park\s*sensor/, /parktron/, /park\s*pilot/, /park\s*distance/, /\bpdc\b/, /on\s*(?:ve\s*)?arka\s*sensor/, /(?:aktif|otomatik)\s*park/, /park\s*asist/, /park\s*assist/],
  },
  {
    id: "sunroof",
    name: "Cam Tavan / Sunroof",
    positive: [
      /cam\s*tavan|camtavan/,
      /sun\s*roof/,
      /sunroof/,
      /acilir\s*tavan/,
      /pan[ao]r[ao]m(?:ik|a)\b/,
      /sky\s*pack/,
      /touch\s*roof/,
      /moonroof/,
    ],
  },
  {
    id: "ledMatrixHeadlights",
    name: "LED Farlar",
    // Bi-xenon LED değildir.
    positive: [/led\s*(?:on\s*)?far/, /full\s*led/, /(?:matrix\s*led|led\s*matrix)/, /multibeam/, /digital\s*light/, /laser\s*light/, /iq\.?\s*light/, /\bpdls\b/, /intellilux/, /\bbi-?led\b/],
    negative: [/halojen\s*far/],
  },
  {
    id: "electricTailgate",
    name: "Elektrikli Bagaj Kapağı",
    positive: [
      /elektrikli\s*bagaj/,
      /otomatik\s*bagaj/,
      /eller\s*serbest\s*bagaj/,
      /ayak(?:la|\s*ile)\s*(?:acilan|acma)/,
      /power\s*tailgate/,
      /vakumlu\s*bagaj/,
      /easy\s*open/,
      /(?:smart|akilli)\s*(?:tailgate|bagaj)/,
    ],
  },
  {
    id: "foldingMirrors",
    name: "Elektrikli Katlanır Yan Aynalar",
    positive: [/katlan(?:ir|an|abilir)\s*(?:yan\s*)?ayna/, /ayna\S*\s+(?:otomatik\s*|elektrikli\s*)?katlan/],
  },
  {
    id: "rainSensor",
    name: "Yağmur & Far Sensörü",
    positive: [/yagmur\s*sensor/, /far\s*sensor/, /isik\s*sensor/, /otomatik\s*(?:yanan\s*)?farlar?\b/, /(?:rain|light)\s*sensor/],
  },
];

const MULTIMEDIA_FEATURES: FeatureDefinition[] = [
  {
    id: "carplayAndroidAuto",
    name: "Apple CarPlay & Android Auto",
    positive: [/car\s*play/, /android\s*auto/, /smart\s*link/, /full\s*link/, /app-?connect/, /mirror\s*link/, /akilli\s*telefon\s*(?:entegrasyon|yansit|baglanti)/],
  },
  {
    id: "wirelessCharging",
    name: "Kablosuz Şarj",
    positive: [/kablosuz\s*(?:telefon\s*)?sarj/, /wireless\s*charg/, /(?:induksiyon|enduktif|qi)\s*sarj/],
  },
  {
    id: "touchScreen",
    name: "Dokunmatik Multimedya Ekranı",
    positive: [/dokunmatik\s+(?:[^\s,.;!?]+\s+){0,1}?ekran/, /touch\s*screen/, /multimedya\s*ekran/, /tablet\s*ekran/, /\d{1,2}(?:[.,]\d)?\s*(?:inc|inch|")\s*(?:dokunmatik|multimedya)/],
  },
  {
    id: "navigation",
    name: "Dahili Navigasyon Sistemi",
    // Tek başına "GPS" araç takip cihazı da olabilir (filo araçları); sayılmaz.
    positive: [/navigasyon/, /navigation/, /harita\s*sistemi/, /gps\s*navig/, /comand\s*online/],
  },
  {
    id: "bluetooth",
    name: "Bluetooth & Eller Serbest",
    positive: [/bluetoo?th/, /blutooth/, /eller\s*serbest\s*(?:konusma|telefon)/, /hands\s*free/, /handsfree/],
  },
  {
    id: "premiumAudio",
    name: "Premium Ses Sistemi",
    // Yalnız ses sistemi marka adları; "ses sistemi" tek başına her araçta vardır.
    positive: [
      /burmester/,
      /harman\s*\/?\s*kardon/,
      /\bbose\b/,
      /bang\s*(?:&|and|ve)\s*olufsen/,
      /\bb\s*&\s*o\b/,
      /meridian/,
      /\bfocal\b/,
      /\bjbl\b/,
      /dynaudio/,
      /\bcanton\b/,
      /bowers\s*(?:&|ve|and)?\s*wilkins/,
      /\bb\s*&\s*w\b/,
      /\bkrell\b/,
      /beats\s*audio/,
      /mark\s*levinson/,
      /premium\s*ses\s*sistemi/,
    ],
  },
];

export const EQUIPMENT_DEFINITIONS: ReadonlyArray<{ category: EquipmentCategory["id"]; title: string; features: FeatureDefinition[] }> = [
  { category: "safety", title: "Güvenlik & Sürüş Destek", features: SAFETY_FEATURES },
  { category: "comfort", title: "İç Mekan & Konfor", features: COMFORT_FEATURES },
  { category: "exterior", title: "Dış Donanım & Görüş", features: EXTERIOR_FEATURES },
  { category: "multimedia", title: "Multimedya & Teknoloji", features: MULTIMEDIA_FEATURES },
];

/** Tüm donanım tanımları (paket istatistiği bu sırayla sayar). */
export const ALL_EQUIPMENT_FEATURES: ReadonlyArray<FeatureDefinition> = EQUIPMENT_DEFINITIONS.flatMap((c) => c.features);

/** İlan metnindeki açık beyanlar: donanım kimliği → var/yok (bilinmeyenler yok). Paket istatistiği de bunu sayar. */
export function textEquipmentStatuses(text: string): Record<string, "var" | "yok"> {
  const out: Record<string, "var" | "yok"> = {};
  for (const def of ALL_EQUIPMENT_FEATURES) {
    const st = featureStatusInText(text, def);
    if (st !== "bilinmiyor") out[def.id] = st;
  }
  return out;
}

const COMMERCIAL_VAN_RE = /tourneo|connect|courier|custom|transit|doblo|fiorino|caddy|transporter|crafter|boxer|ducato|combo|vivaro|partner|berlingo|kangoo|jumper|master|trafic|movano|sprinter|vito|proace|expert|jumpy|nv200|nv300|daily|h-?1|starex/i;

/**
 * Dönem kuralı: fabrikada henüz sunulmayan donanım ("~Yok", tahmin). Yalnızca tarihi kesin olanlar: CarPlay/Android Auto ilk kez
 * 2014 sonunda ve 2015 modellerinde çıktı; kablosuz (Qi) şarj 2013 öncesi otomobilde yoktu; tam dijital gösterge 2012 öncesi
 * yaygın değildi. Eski motordaki segment/marka varsayımları (ör. "lüks olmayan markada 2022 öncesi koltuk soğutma yok",
 * "2013 öncesi 360 kamera yok") kaldırıldı: Kia Sorento, Hyundai Santa Fe, Volvo City Safety (2008) gibi örneklerde yanlıştı.
 * İlanda yazıyorsa (sonradan takılmış multimedya gibi) ilan kazanır.
 */
function beforeIntroduction(featureId: string, year: number): boolean {
  switch (featureId) {
    case "carplayAndroidAuto":
      return year < 2015;
    case "wirelessCharging":
      return year < 2013;
    case "digitalCockpit":
      return year < 2012;
    default:
      return false;
  }
}

/** Pickup (N1 hafif ticari): lastik basınç izleme zorunluluğu (AB 523/2012) yalnız binek otomobil (M1) için. */
const PICKUP_RE =
  /\b(hilux|tacoma|tundra|ranger|f-?\s?150|maverick|navara|np\s?300|l\s?200|triton|d-?\s?max|amarok|fullback|strada|toro|bt-?\s?50|x-?(class|serisi|sinifi)|actyon sports|korando sports|musso|rexton sports|poer|steed|wingle|alaskan|landtrek|colorado|silverado|dakota|gladiator)\b/i;

/**
 * Mevzuat. AB 661/2009 ve uygulama tüzükleri: 1 Kasım 2014'ten sonra tescil edilen her yeni binek otomobilde elektronik denge
 * kontrolü (ESP) ve lastik basınç izleme (523/2012) zorunlu; Türkiye aynı tip onay mevzuatını aynı dönemde uyguladı. Geçiş
 * payıyla model yılı 2016 ve sonrası, yalnız otomobil ve arazi/SUV (motosiklet, ticari, karavan, panelvan değil; eskiden
 * motosiklete de "~Var" yazılıyordu). Bu ikisi kesin ("mevzuat"); pickup lastik basınç zorunluluğunun dışında. ISOFIX
 * zorunluluğunun tarihi doğrulanamadı: tahmin ("kural") olarak kalır.
 */
function regulationSource(featureId: string, car: EvaluatedCarInfo, variantText: string): EquipmentSource | null {
  const year = car.year ?? 0;
  const cls = car.vehicleClass || "otomobil";
  if (year < 2016 || (cls !== "otomobil" && cls !== "suv-pickup") || COMMERCIAL_VAN_RE.test(variantText)) return null;
  const pickup = PICKUP_RE.test(`${car.model || ""} ${variantText}`) || /pick/i.test(car.features?.bodyType || "");
  switch (featureId) {
    case "absEsp":
      return "mevzuat";
    case "tirePressure":
      return pickup ? null : "mevzuat";
    case "isofix":
      return "kural";
    default:
      return null;
  }
}

/** Paket kuralı için kullanılan metin: kaynağın yapılandırılmış paket adı; yoksa model ve başlık (üye ilanı). */
function variantTextOf(car: EvaluatedCarInfo): string {
  const key = listingVariantKey({ sourceSite: car.sourceSite, listingUrl: car.listingUrl, title: car.title });
  if (key) return `${car.model || ""} ${key.replace(/-/g, " ")}`;
  return `${car.model || ""} ${car.title || ""}`;
}

/** Belirli bir araç için 4 ana kategoride donanım matrisi. packageStats: aynı paketteki ilanların istatistiği (varsa). */
export function evaluateCarEquipment(car: EvaluatedCarInfo, packageStats?: PackageEquipmentStats | null): EquipmentCategory[] {
  const text = `${car.title || ""} ${car.description || ""}`.trim();
  const variantText = variantTextOf(car);
  const trimRules = matchTrimPackage({ brand: car.brand, model: car.model, title: variantText, year: car.year });
  const year = car.year ?? 0;

  const evaluate = (def: FeatureDefinition): EquipmentItem => {
    const stat = packageStats && packageStats.count >= PACKAGE_MIN_COUNT ? packageStats.features[def.id] ?? [0, 0] : null;
    const pkg = stat && packageStats ? { packageCount: packageStats.count, packageShare: Math.round((stat[0] / packageStats.count) * 100) / 100 } : {};
    const item = (status: EquipmentStatus, source?: EquipmentSource): EquipmentItem => ({
      id: def.id,
      name: def.name,
      present: status === "var",
      status,
      ...(source ? { source } : {}),
      ...pkg,
    });

    // 1. İlanın kendi beyanı her şeyin önündedir (kural, satıcının yazdığını ezmez).
    const own = featureStatusInText(text, def);
    if (own !== "bilinmiyor") return item(own, "ilan");

    // 2. Yasal zorunluluk (kesin): paket payının ve paket adı kuralının önünde.
    const regulation = regulationSource(def.id, car, variantText);
    if (regulation === "mevzuat") return item("var", "mevzuat");

    // 3. Aynı paketteki ilanların çoğu yazıyorsa (ölçülmüş pay).
    if (stat && packageStats && stat[0] / packageStats.count >= PACKAGE_PRESENT_SHARE) return item("var", "paket");

    // 4. Kurallar (tahmin): dönem → paket adı kuralı → ISOFIX dönemi.
    if (beforeIntroduction(def.id, year)) return item("yok", "kural");
    const contradicted = Boolean(stat && packageStats && stat[0] >= 3 && stat[0] / packageStats.count >= PACKAGE_CONTRADICT_SHARE);
    if (trimRules?.excludedFeatures?.includes(def.id) && !contradicted) return item("yok", "kural");
    // Paket kurallarında "absEsp" eski adıyla "ABS/ESP", "airbags" da "hava yastığı var" anlamındaydı. 2012 öncesinde ESP birçok
    // pakette opsiyoneldi (ABS standarttı), 6 hava yastığı da azdı (2004 Palio, 2009 Tourneo Connect "Var" görünüyordu): o yıllarda
    // paket kuralı bu iki öğe için kullanılmaz.
    const oldSafetyClaim = (def.id === "absEsp" || def.id === "airbags") && year < 2012;
    if (trimRules?.standardFeatures?.includes(def.id) && !oldSafetyClaim) return item("var", "kural");
    if (regulation === "kural") return item("var", "kural");

    return item("bilinmiyor");
  };

  return EQUIPMENT_DEFINITIONS.map((cat) => ({ id: cat.category, title: cat.title, items: cat.features.map(evaluate) }));
}
