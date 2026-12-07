/**
 * EŞDEĞER İLANLARDAN TEKNİK ALAN TAMAMLAMA (7 Ara 2026)
 *
 * Kural (kullanıcı): marka, model ve motor/paket aynıysa araç aynıdır. Bir kaynakta yazan teknik bilgi (beygir, motor hacmi,
 * çekiş, depo), o bilgiyi vermeyen kaynaktaki aynı araca da yazılır. Kaynağın kendi değeri her zaman önce gelir: tarayıcı ya
 * da detay tamamlayıcı gerçek bir değer getirince doldurulanın yerine yazar ve işaret silinir.
 *
 * Bu dosyada yalnız karar mantığı var (veritabanı yok); gizli test (scratch/spec-fill-validate.ts) ile canlı iş
 * (spec-fill-job.ts) aynı fonksiyonları kullanır. Eşikler o testle seçildi.
 */

export type FillField = "horsepower" | "engineSize" | "drivetrain" | "fuelTank";
/** surum-adi: ilanın kendi sürüm adından; surum-adi+esdeger: sürüm adı ve eşdeğer ilanlar aynı şeyi söylüyor; esdeger: eşdeğer ilanların çoğunluğu. */
export type FillMethod = "surum-adi" | "surum-adi+esdeger" | "esdeger";
export type FuelClass = "dizel" | "benzin" | "hibrit" | "elektrik";
export type DriveClass = "on" | "arka" | "4x4";

/** Doldurma yalnız bu sınıflarda: motosiklette sürüm adındaki sayı silindir hacmi ("PCX 125"), kamyonda model kodu ("1845"). */
export const FILL_VEHICLE_CLASSES = ["otomobil", "suv-pickup", "minivan-panelvan"];
/** Üye ilanı ne referans ne hedef: değerleri kullanıcının kendi girdisi, düzenleme formu da bu alanları yazıyor. */
const FILL_EXCLUDED_SOURCES = new Set(["user"]);

/** Eşdeğer ilanların model yılı penceresi (±). */
export const FILL_YEAR_WINDOW = 2;
/**
 * Beygir, uyum kuralı: sürüm adındaki sayıyı en az bu kadar eşdeğer ilan ve eşdeğerlerin en az bu payı yazmalı. Sürüm adındaki
 * sayı tek başına güvenilmez (beygiri bilinen 160 ilanda %27,5 doğru); eşdeğerlerin %20'si aynı sayıyı yazınca 34/34 doğru.
 */
export const HP_AGREE_MIN = 1;
export const HP_AGREE_SHARE = 0.2;
/**
 * Beygir, çoğunluk kuralı: en az bu pay ve bu kadar ilan. Gizli test: aynı kaynakta %98,8 birebir; başka kaynaktan %90,8 birebir,
 * ±3 beygir içinde %97,9 (fark sitelerin yazım farkı: Clio 90/91, 2008 130/132).
 */
export const HP_CONSENSUS_SHARE = 0.95;
export const HP_CONSENSUS_MIN = 10;
/** Çekiş: sınıf payı ve en az ilan. */
export const DRIVE_CONSENSUS_SHARE = 0.95;
export const DRIVE_CONSENSUS_MIN = 10;
/** Depo: aynı litre payı ve en az ilan. */
export const TANK_CONSENSUS_SHARE = 0.9;
export const TANK_CONSENSUS_MIN = 5;

/** Değer → ilan sayısı. */
export type Counts = Map<string, number>;

/**
 * Arabam ilan verisinde motor gücü kimi ilanda aralıktır ("101 - 125 HP"); ayrıştırıcı eskiden ilk sayıyı tam değer diye
 * kaydediyordu (yayındaki Arabam ilanlarının %21,8'i, 7 Ara 2026). Aralıklar 25'er beygirlik: 51-75, 76-100, 101-125 ...
 * Bu alt sınırlar Arabam'da tam beygir sayılmaz; ekranda aralık gösterilir (bkz. horsepowerRangeOf).
 */
export function isArabamHpLowerBound(hp: number | null | undefined): boolean {
  return typeof hp === "number" && hp >= 51 && hp <= 576 && hp % 25 === 1;
}

/** Beygir aralığı: kaynağın açık aralığı ya da eski Arabam kaydındaki alt sınırdan çıkarılan. Tam değerde null. */
export function horsepowerRangeOf(car: {
  sourceSite?: string | null;
  horsepower?: number | null;
  horsepowerRange?: number[] | null;
}): [number, number] | null {
  const r = car.horsepowerRange;
  // [0, 50]: "50 HP'ye kadar".
  if (Array.isArray(r) && r.length === 2 && r[0] >= 0 && r[1] > 0 && r[1] >= r[0]) return [r[0], r[1]];
  if (car.sourceSite === "arabam" && isArabamHpLowerBound(car.horsepower)) return [car.horsepower!, car.horsepower! + 24];
  return null;
}

/** Kaynağın aralık metni ("101 - 125 HP", "50 HP'ye kadar", "1401 - 1600 cm3", "1200 cm3'e kadar") → [alt, üst]; tam değerde null. */
export function parseRangeText(raw: string | null | undefined): [number, number] | null {
  const t = (raw || "").replace(/ /g, " ");
  const between = /(\d[\d.]*)\s*-\s*(\d[\d.]*)/.exec(t);
  if (between) {
    const lo = Number(between[1].replace(/\./g, ""));
    const hi = Number(between[2].replace(/\./g, ""));
    return lo > 0 && hi >= lo ? [lo, hi] : null;
  }
  const upTo = /(\d[\d.]*)\s*(?:hp|cm3|cc)?\s*['’]?\s*(?:y?[ae])\s*kadar/i.exec(t);
  if (upTo) return [0, Number(upTo[1].replace(/\./g, ""))];
  return null;
}

/**
 * Motor hacmi: ilanın sürüm adındaki hacim ("Egea 1.3 Multijet") kayıtlı değerden ±0,5 içindeyse o kullanılır. Kayıtlı değer
 * kimi ilanda aralığın sınırıdır ("1201 - 1400 cm3" → 1.2, "1200 cm3'e kadar" → 1.2) ya da 1248 cc'nin yuvarlanmasıdır (1.2);
 * sürüm adı her kaynakta kayıtla %96-100 uyuşuyor. Daha büyük fark (çelişki) varsa kayıt korunur. Başlıkta hacim yoksa model
 * adındaki sürüme bakılır: kimi Arabam kaydında model adı sürümü taşıyor ("Fabia 1.0 TSI Premium") ama satıcının başlığında
 * hacim yok; yayındaki 212 ilanda kayıtlı hacim bu yüzden yanlış kalıyordu (7 Ara 2026).
 */
export function canonicalEngineSize(
  stored: number | null | undefined,
  title: string | null | undefined,
  model?: string | null
): { value?: number; fromTitle: boolean } {
  const t = parseVersionName(title).engineSize ?? parseVersionName(model).engineSize;
  const s = typeof stored === "number" && stored > 0 ? stored : undefined;
  if (t !== undefined && (s === undefined || Math.abs(s - t) <= 0.5 + 1e-9)) return { value: t, fromTitle: s === undefined || Math.abs(s - t) > 0.05 };
  return { value: s, fromTitle: false };
}

export function fillFuelClass(fuelType?: string | null): FuelClass | null {
  const t = (fuelType || "").toLocaleLowerCase("tr");
  if (!t || t === "bilinmiyor") return null;
  if (/elektrik|electric/.test(t)) return "elektrik";
  if (/hibrit|hybrid/.test(t)) return "hibrit";
  if (/dizel|diesel/.test(t)) return "dizel";
  // LPG dönüşümü fabrika beygirini değiştirmez: benzinliyle aynı motor.
  if (/benzin|lpg|gasoline|petrol/.test(t)) return "benzin";
  return null;
}

/** Motor hacmi anahtarda tek ondalık ("1.33" → "1.3"); elektrikli araçta hacim yok. */
export function engineSizeKey(engineSize: number | null | undefined, fuel: FuelClass): string | null {
  if (fuel === "elektrik") return "ev";
  if (!engineSize || !Number.isFinite(engineSize) || engineSize < 0.6 || engineSize > 8) return null;
  return (Math.round(engineSize * 10) / 10).toFixed(1);
}

function norm(text: string | null | undefined): string {
  return (text || "").toLocaleLowerCase("tr").replace(/\s+/g, " ").trim();
}

/** "marka|model|hacim|yakıt": eşdeğer ilan anahtarı (yıl ayrı tutulur). */
export function equivalentKey(car: {
  brand?: string | null;
  model?: string | null;
  engineSize?: number | null;
  fuelType?: string | null;
}): string | null {
  const fuel = fillFuelClass(car.fuelType);
  if (!fuel) return null;
  const size = engineSizeKey(car.engineSize, fuel);
  // Boşluk/tire farkı kaynaklar arası aynı modeli ayırmasın ("C5 Aircross" = "C5aircross", "Tourneo Courier" = "Tourneocourier").
  const brand = norm(car.brand).replace(/[^a-z0-9çğıöşü]/g, "");
  const model = norm(car.model).replace(/[^a-z0-9çğıöşü]/g, "");
  if (!size || !brand || !model) return null;
  return `${brand}|${model}|${size}|${fuel}`;
}

export interface VersionName {
  /** Sürüm adındaki motor hacmi ("1.3 M.jet" → 1.3). */
  engineSize?: number;
  /** Motor hacminden sonraki ilk dört sözcük içinde 2-3 haneli sayı ("1.3 M.jet 95" → 95); beygir olduğu eşdeğerlerle sınanır. */
  hpInName?: number;
  /** Sürüm adında dört çeker işareti (4x4, 4MATIC, xDrive, quattro, 4Motion, 4More...). */
  awd: boolean;
  /** Sürüm adında "4x2": dört çeker olmadığını söyler (Ranger 4x2 arkadan iter). */
  twoWheelDrive: boolean;
}

const AWD_RE = /(?:^|[^a-z0-9])(?:4x4|4wd|awd|4matic|xdrive|quattro|4motion|4more|all4|e-four)/i;
const TWO_WD_RE = /(?:^|[^a-z0-9])4x2(?![0-9])/i;

/**
 * Sürüm adı ("Fiat Egea Sedan Easy 1.3 M.jet 95 E6d"). Hacim tek ondalıklı ve ardından harf ya da sözcük sonu gelen ilk sayı:
 * "3.20i" (BMW 320i), "E6.3" (emisyon sınıfı), "77.000" (km) hacim sayılmaz.
 */
export function parseVersionName(title: string | null | undefined): VersionName {
  const text = title || "";
  const tokens = text.split(/\s+/).filter(Boolean);
  let engineSize: number | undefined;
  let hpInName: number | undefined;
  for (let i = 0; i < tokens.length; i++) {
    const m = /^(\d)[.,](\d)(?=[a-zçğıöşü]|$)/i.exec(tokens[i]);
    if (!m) continue;
    const v = Number(`${m[1]}.${m[2]}`);
    if (v < 0.6 || v > 8) continue;
    engineSize = v;
    for (let j = i + 1; j <= Math.min(tokens.length - 1, i + 4); j++) {
      // "95", "95hp", "(125)" (parantezli beygir: "Civic 1.6 (125)").
      const n = /^\(?(\d{2,3})\)?(?:hp|ps|bg)?$/i.exec(tokens[j]);
      if (!n) continue;
      const after = norm(tokens[j + 1]);
      if (/^(bin|km|model|000|tl|lt)$/.test(after)) break;
      const hp = Number(n[1]);
      if (hp >= 45 && hp <= 700) hpInName = hp;
      break;
    }
    break;
  }
  return { engineSize, hpInName, awd: AWD_RE.test(text), twoWheelDrive: TWO_WD_RE.test(text) };
}

/** Kayıtlı çekiş metni → sınıf. Yalnız "4x2" ön mü arka mı belli değil: sayılmaz. "-" bilinmiyor. */
export function driveClassOf(raw: string | null | undefined): DriveClass | null {
  const t = norm(raw);
  if (!t || t === "-") return null;
  if (/önden|onden|fwd/.test(t)) return "on";
  if (/arkadan|rwd/.test(t)) return "arka";
  if (/4wd|awd|4x4|sürekli|elektronik/.test(t)) return "4x4";
  return null;
}

/** "50 lt" / "50" / "50 L" → 50; makul aralık dışı (ya da kWh) null. */
export function tankLitersOf(raw: string | null | undefined): number | null {
  const t = norm(raw);
  if (!t || /kwh/.test(t)) return null;
  const m = /^(\d{2,3})(?:[.,]\d+)?\s*(?:lt|l|litre)?\.?$/.exec(t);
  if (!m) return null;
  const v = Number(m[1]);
  return v >= 20 && v <= 150 ? v : null;
}

export function addCount(c: Counts, value: string, n = 1) {
  c.set(value, (c.get(value) ?? 0) + n);
}

export function topOf(c: Counts | undefined): { value: string; count: number; total: number } | null {
  if (!c || c.size === 0) return null;
  let total = 0;
  let best: [string, number] | null = null;
  for (const [v, n] of c) {
    if (n <= 0) continue;
    total += n;
    if (!best || n > best[1]) best = [v, n];
  }
  return best ? { value: best[0], count: best[1], total } : null;
}

export interface FillDecision<T> {
  value: T;
  method: FillMethod;
}

/**
 * Beygir. (a) Uyum: sürüm adındaki sayıyı eşdeğer ilanların en az %20'si beygir olarak yazıyor. (b) Çoğunluk: sürüm adında
 * sayı yoksa eşdeğerlerin en az %95'i (en az 10 ilan) aynı beygir. Sürüm adı eşdeğerlerde (yeterince) olmayan bir sayı
 * söylüyorsa ("Tourneo Custom 320 L", "Corsa Enjoy 111") hiçbir şey yazılmaz.
 */
export function decideHorsepower(name: VersionName, hpAll: Counts | undefined, range?: [number, number] | null): FillDecision<number> | null {
  // Aralık biliniyorsa (kaynak "101 - 125 HP" dedi) yalnız aralık içindeki değerler aday.
  let hp = hpAll;
  if (range && hpAll) {
    hp = new Map([...hpAll].filter(([v]) => Number(v) >= range[0] && Number(v) <= range[1]));
  }
  const top = topOf(hp);
  if (!top) return null;
  const nameHp = name.hpInName !== undefined && (!range || (name.hpInName >= range[0] && name.hpInName <= range[1])) ? name.hpInName : undefined;
  if (name.hpInName !== undefined && nameHp === undefined && range) return null;
  if (nameHp !== undefined) {
    const support = hp?.get(String(nameHp)) ?? 0;
    return support >= HP_AGREE_MIN && support / top.total >= HP_AGREE_SHARE ? { value: nameHp, method: "surum-adi+esdeger" } : null;
  }
  if (top.total >= HP_CONSENSUS_MIN && top.count / top.total >= HP_CONSENSUS_SHARE) {
    return { value: Number(top.value), method: "esdeger" };
  }
  return null;
}

/**
 * Çekiş. Sürüm adında dört çeker işareti varsa ve eşdeğerlerde dört çeker yazan ilan varsa onların en yaygın yazımı (gizli
 * test %99,8). Eşdeğerlerde hiç dört çeker yoksa sürüm adına güvenilmez (%93: "Qashqai 1.3 CVT 4X4" önden çekişli): yazılmaz.
 * Sürüm adında işaret yoksa eşdeğerlerin en az %95'i (en az 10 ilan) aynı sınıfta olmalı; o sınıfın en yaygın yazımı
 * kullanılır. Karışık motorda (Tiguan 2.0 TDI hem önden hem 4Motion) yazılmaz.
 */
export function decideDrivetrain(name: VersionName, drive: Counts | undefined): FillDecision<string> | null {
  const byClass = new Map<DriveClass, Counts>();
  for (const [label, n] of drive ?? []) {
    const cls = driveClassOf(label);
    if (!cls) continue;
    const c = byClass.get(cls) ?? new Map<string, number>();
    addCount(c, label, n);
    byClass.set(cls, c);
  }
  if (name.awd) {
    const top4 = topOf(byClass.get("4x4"));
    return top4 ? { value: top4.value, method: "surum-adi+esdeger" } : null;
  }
  let total = 0;
  for (const c of byClass.values()) for (const n of c.values()) total += n;
  for (const [cls, c] of byClass) {
    const top = topOf(c);
    if (top && total >= DRIVE_CONSENSUS_MIN && top.total / total >= DRIVE_CONSENSUS_SHARE) {
      // Sürüm adı "4x2" diyorsa dört çeker yazılmaz.
      if (cls === "4x4" && name.twoWheelDrive) return null;
      return { value: top.value, method: "esdeger" };
    }
  }
  return null;
}

/** Depo: eşdeğerlerin en az %90'ı (en az 5 ilan) aynı litre. Kayıt biçimi kaynaktaki gibi "50 lt". */
export function decideFuelTank(tank: Counts | undefined): FillDecision<string> | null {
  const top = topOf(tank);
  if (top && top.total >= TANK_CONSENSUS_MIN && top.count / top.total >= TANK_CONSENSUS_SHARE) {
    return { value: `${top.value} lt`, method: "esdeger" };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Referans ve ilan başına plan (canlı iş, geri doldurma betiği ve gizli test aynı fonksiyonları kullanır)
// ---------------------------------------------------------------------------------------------------------------------

/** Yöntem metni; null/boş "doldurulmamış" demektir (yalnız $set kullanan yazıcılar işareti null yazar). */
export type FilledFrom = Partial<Record<FillField, string | null>>;

export interface FillDoc {
  sourceSite?: string | null;
  brand?: string | null;
  model?: string | null;
  year?: number | null;
  title?: string | null;
  vehicleClass?: string | null;
  features?: {
    horsepower?: number | null;
    horsepowerRange?: number[] | null;
    engineSize?: number | null;
    engineSizeRaw?: number | null;
    fuelType?: string | null;
    drivetrain?: string | null;
    fuelTank?: string | null;
    filledFrom?: FilledFrom | null;
  } | null;
}

/** Kaynağın kendi tam beygiri: doldurulmuş değer ve aralık (alt sınır) sayılmaz. */
export function sourceExactHorsepower(doc: FillDoc): number | undefined {
  const f = doc.features;
  const hp = f?.horsepower;
  if (!hp || hp <= 0 || f?.filledFrom?.horsepower) return undefined;
  if (horsepowerRangeOf({ sourceSite: doc.sourceSite, horsepower: hp, horsepowerRange: f?.horsepowerRange })) return undefined;
  return hp;
}

/** İlanın eşdeğer anahtarı (kanonik motor hacmiyle); doldurma sınıfı dışında ya da hacim/yakıt bilinmiyorsa null. */
export function fillKeyOf(doc: FillDoc): string | null {
  if (!FILL_VEHICLE_CLASSES.includes(doc.vehicleClass || "") || FILL_EXCLUDED_SOURCES.has(doc.sourceSite || "")) return null;
  const canon = canonicalEngineSize(doc.features?.engineSize, doc.title, doc.model).value;
  return equivalentKey({ brand: doc.brand, model: doc.model, engineSize: canon, fuelType: doc.features?.fuelType });
}

/** Model yılı bazında eşdeğer sayımları: yalnız kaynakların kendi değerleri (doldurulmuş değerler kendini beslemez). */
export class FillReference {
  readonly hp = new Map<string, Counts>();
  readonly drive = new Map<string, Counts>();
  readonly tank = new Map<string, Counts>();
  docs = 0;

  private bump(map: Map<string, Counts>, key: string, value: string) {
    let c = map.get(key);
    if (!c) map.set(key, (c = new Map()));
    addCount(c, value);
  }

  add(doc: FillDoc) {
    if (!doc.year) return;
    const key = fillKeyOf(doc);
    if (!key) return;
    const ky = `${key}|${doc.year}`;
    const f = doc.features || {};
    const hp = sourceExactHorsepower(doc);
    if (hp) this.bump(this.hp, ky, String(hp));
    if (f.drivetrain && !f.filledFrom?.drivetrain && driveClassOf(f.drivetrain)) this.bump(this.drive, ky, f.drivetrain);
    const liters = f.filledFrom?.fuelTank ? null : tankLitersOf(f.fuelTank);
    if (liters) this.bump(this.tank, ky, String(liters));
    this.docs++;
  }

  window(kind: "hp" | "drive" | "tank", key: string, year: number): Counts {
    const map = this[kind];
    const out: Counts = new Map();
    for (let y = year - FILL_YEAR_WINDOW; y <= year + FILL_YEAR_WINDOW; y++) {
      for (const [v, n] of map.get(`${key}|${y}`) ?? []) addCount(out, v, n);
    }
    return out;
  }
}

export interface FillPlan {
  set: Record<string, unknown>;
  /** Fiyat modelinin girdisi (beygir, motor hacmi) değişti: adil değer yeniden hesaplanmalı (market.fairAt silinir). */
  modelInputChanged: boolean;
  fields: FillField[];
}

/**
 * Bir ilan için doldurma planı. Kaynağın kendi değeri olan alana dokunulmaz (motor hacmi hariç: kaynak değeri sürüm adındaki
 * hacimden ±0,5 içinde farklıysa sürüm adı kullanılır, bkz. canonicalEngineSize). Daha önce doldurulmuş alan yeniden
 * değerlendirilmez; kaynağın gerçek değeri gelince mergeSourceSpecs işareti siler.
 */
export function planFills(doc: FillDoc, ref: FillReference): FillPlan | null {
  if (!doc.year || !FILL_VEHICLE_CLASSES.includes(doc.vehicleClass || "") || FILL_EXCLUDED_SOURCES.has(doc.sourceSite || "")) return null;
  const f = doc.features || {};
  const filled = f.filledFrom || {};
  const set: Record<string, unknown> = {};
  const fields: FillField[] = [];
  let modelInputChanged = false;

  const canon = canonicalEngineSize(f.engineSize, doc.title, doc.model);
  if (canon.value !== undefined && canon.fromTitle) {
    set["features.engineSize"] = canon.value;
    set["features.filledFrom.engineSize"] = "surum-adi";
    if (typeof f.engineSize === "number" && f.engineSize > 0 && f.engineSizeRaw == null) set["features.engineSizeRaw"] = f.engineSize;
    fields.push("engineSize");
    modelInputChanged = true;
  }
  const key = equivalentKey({ brand: doc.brand, model: doc.model, engineSize: canon.value, fuelType: f.fuelType });
  if (key) {
    const name = parseVersionName(doc.title);
    if (!filled.horsepower) {
      const range = f.horsepower ? horsepowerRangeOf({ sourceSite: doc.sourceSite, horsepower: f.horsepower, horsepowerRange: f.horsepowerRange }) : null;
      if (!f.horsepower || range) {
        const dec = decideHorsepower(name, ref.window("hp", key, doc.year), range);
        if (dec) {
          set["features.horsepower"] = dec.value;
          set["features.filledFrom.horsepower"] = dec.method;
          // Aralıktan seçilen değerde kaynağın aralığı saklanır (eski Arabam kaydında yalnız alt sınır vardı).
          if (range) set["features.horsepowerRange"] = range;
          fields.push("horsepower");
          if (dec.value !== f.horsepower) modelInputChanged = true;
        }
      }
    }
    const driveKnown = driveClassOf(f.drivetrain) !== null || /4x2|6x|8x/i.test(f.drivetrain || "");
    if (!driveKnown && !filled.drivetrain) {
      const dec = decideDrivetrain(name, ref.window("drive", key, doc.year));
      if (dec) {
        set["features.drivetrain"] = dec.value;
        set["features.filledFrom.drivetrain"] = dec.method;
        fields.push("drivetrain");
      }
    }
    if (!tankLitersOf(f.fuelTank) && !filled.fuelTank && fillFuelClass(f.fuelType) !== "elektrik") {
      const dec = decideFuelTank(ref.window("tank", key, doc.year));
      if (dec) {
        set["features.fuelTank"] = dec.value;
        set["features.filledFrom.fuelTank"] = dec.method;
        fields.push("fuelTank");
      }
    }
  }
  return fields.length > 0 ? { set, modelInputChanged, fields } : null;
}

/**
 * Kaynaktan gelen teknik alanların yazımı (tarayıcı ve detay tamamlayıcılar): kaynağın gerçek değeri doldurulanın yerine
 * yazar ve işareti siler. İki istisna: (1) motor hacmi sürüm adına göre kanonikleştirilir (yoksa her taramada eski hatalı
 * değere dönüp saatlik işte yeniden düzeltilirdi); (2) kaynak beygiri yine aralık veriyorsa ve kayıtlı beygir o aralıktan
 * doldurulmuş tam değerse korunur. Dönen yollar "features." önekli; unset boş değilse $unset edilmeli.
 */
export function mergeSourceSpecs(
  stored: FillDoc["features"],
  incoming: { engineSize?: number | null; horsepower?: number | null; horsepowerRange?: number[] | null; drivetrain?: string | null; fuelTank?: string | null },
  ctx: { title?: string | null; model?: string | null; sourceSite?: string | null }
): { set: Record<string, unknown>; unset: string[] } {
  const set: Record<string, unknown> = {};
  const unset: string[] = [];
  const s = stored || {};
  if (typeof incoming.engineSize === "number" && incoming.engineSize > 0) {
    const canon = canonicalEngineSize(incoming.engineSize, ctx.title, ctx.model);
    set["features.engineSize"] = canon.value ?? incoming.engineSize;
    if (canon.fromTitle) {
      set["features.filledFrom.engineSize"] = "surum-adi";
      set["features.engineSizeRaw"] = incoming.engineSize;
    } else {
      if (s.filledFrom?.engineSize) unset.push("features.filledFrom.engineSize");
      if (s.engineSizeRaw != null) unset.push("features.engineSizeRaw");
    }
  }
  if (typeof incoming.horsepower === "number" && incoming.horsepower > 0) {
    const explicit = Array.isArray(incoming.horsepowerRange) && incoming.horsepowerRange.length === 2 ? incoming.horsepowerRange : null;
    const range = horsepowerRangeOf({ sourceSite: ctx.sourceSite, horsepower: incoming.horsepower, horsepowerRange: explicit });
    if (range) {
      set["features.horsepowerRange"] = range;
      const keepFill = Boolean(s.filledFrom?.horsepower) && typeof s.horsepower === "number" && s.horsepower >= range[0] && s.horsepower <= range[1];
      if (!keepFill) {
        set["features.horsepower"] = incoming.horsepower;
        if (s.filledFrom?.horsepower) unset.push("features.filledFrom.horsepower");
      }
    } else {
      set["features.horsepower"] = incoming.horsepower;
      if (s.filledFrom?.horsepower) unset.push("features.filledFrom.horsepower");
      if (s.horsepowerRange) unset.push("features.horsepowerRange");
    }
  }
  const drive = (incoming.drivetrain || "").trim();
  if (drive && drive !== "-") {
    set["features.drivetrain"] = drive;
    if (s.filledFrom?.drivetrain) unset.push("features.filledFrom.drivetrain");
  }
  const tank = (incoming.fuelTank || "").trim();
  if (tank && tank !== "-") {
    set["features.fuelTank"] = tank;
    if (s.filledFrom?.fuelTank) unset.push("features.filledFrom.fuelTank");
  }
  // Kayıttakiyle aynı değerler yazılmaz: aksi hâlde her taramada motor hacmi/beygir "değişti" sayılıp adil değer silinirdi.
  const storedValue = (path: string): unknown => {
    const key = path.slice("features.".length);
    if (key.startsWith("filledFrom.")) return s.filledFrom?.[key.slice("filledFrom.".length) as FillField];
    return (s as Record<string, unknown>)[key];
  };
  for (const [path, value] of Object.entries(set)) {
    const cur = storedValue(path);
    const same = Array.isArray(value) ? Array.isArray(cur) && cur.length === value.length && cur.every((v, i) => v === value[i]) : cur === value;
    if (same) delete set[path];
  }
  return { set, unset };
}
