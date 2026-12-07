/**
 * Fotoğraftan parça bazında hasar bulguları (bkz. gemini.ts analyzeCarPhoto, damage: true). Yapay zekanın döndürdüğü yapı burada
 * beyaz listeden geçirilir ve fiyat formundaki parça şemasıyla karşılaştırılır: şemada orijinal duran bir parçada fotoğrafta kusur
 * görünüyorsa kullanıcı uyarılır.
 *
 * Şemadaki durumlar onarım geçmişidir (lokal boyalı, boyalı, değişen); fotoğrafta görülen onarılmamış çizik ya da göçük bunlardan
 * biri değildir ve fiyat modelinde ayrı bir sınıfı yoktur. Bu yüzden uyarı yalnızca en yakın fiyat sınıfını önerir (çizik/göçük →
 * lokal boyalı, boya farkı/pas → boyalı); işaretlemeyi kullanıcı yapar, fotoğraf sonucu tahmini kendiliğinden değiştirmez.
 */
import { INITIAL_PARTS, type MarkedPart, type PartState } from "@/lib/car-parts-layout";

const DIAGRAM_IDS = INITIAL_PARTS.map((p) => p.id);

const OFF_DIAGRAM_NAMES: Record<string, string> = {
  on_tampon: "Ön Tampon",
  arka_tampon: "Arka Tampon",
  sol_ayna: "Sol Ayna",
  sag_ayna: "Sağ Ayna",
  sol_on_far: "Sol Ön Far",
  sag_on_far: "Sağ Ön Far",
  sol_stop: "Sol Stop Lambası",
  sag_stop: "Sağ Stop Lambası",
  on_cam: "Ön Cam",
  arka_cam: "Arka Cam",
  sol_marspiyel: "Sol Marşpiyel",
  sag_marspiyel: "Sağ Marşpiyel",
  jant: "Jant",
  diger: "Diğer parça",
};

/** Tarafı belirlenemeyen bulgu: parça adı tarafsız kalır (şemayla karşılaştırılmaz). */
const SIDELESS_NAMES: Record<string, string> = {
  on_kapi: "Ön Kapı (taraf belirsiz)",
  arka_kapi: "Arka Kapı (taraf belirsiz)",
  on_camurluk: "Ön Çamurluk (taraf belirsiz)",
  arka_camurluk: "Arka Çamurluk (taraf belirsiz)",
  marspiyel: "Marşpiyel (taraf belirsiz)",
  ayna: "Ayna (taraf belirsiz)",
  far: "Far (taraf belirsiz)",
  stop: "Stop Lambası (taraf belirsiz)",
};

const PART_NAMES = new Map<string, string>([
  ...INITIAL_PARTS.map((p) => [p.id, p.name] as [string, string]),
  ...Object.entries(OFF_DIAGRAM_NAMES),
  ...Object.entries(SIDELESS_NAMES),
]);

/**
 * Yapay zekaya sorulan bölge: taraf YOK. Dil modelleri "aracın sağı mı solu mu" sorusunda sistematik olarak yanılıyor (ilk ölçümde
 * yandan çekimlerin çoğu ters etiketlendi); bunun yerine fotoğraf başına aracın önünün fotoğrafta hangi yöne baktığı ve kusurun
 * fotoğraftaki yatay yeri sorulur, taraf burada geometriyle çıkarılır (bkz. resolvePhotoSide).
 */
export const PHOTO_REGIONS = [
  "on_kapi",
  "arka_kapi",
  "on_camurluk",
  "arka_camurluk",
  "marspiyel",
  "ayna",
  "far",
  "stop",
  "kaput",
  "tavan",
  "bagaj",
  "on_tampon",
  "arka_tampon",
  "on_cam",
  "arka_cam",
  "jant",
  "diger",
] as const;
export type PhotoRegion = (typeof PHOTO_REGIONS)[number];
/** Yalnız kendi tarafından görünen paneller: taraf, aracın önünün baktığı yöndür. */
const SIDED_PANELS: readonly string[] = ["on_kapi", "arka_kapi", "on_camurluk", "arka_camurluk", "marspiyel"];
/** Önden ya da arkadan da görünen köşe parçaları: taraf, kusurun fotoğraftaki yatay yerinden çıkar. */
const SIDED_CORNERS: readonly string[] = ["ayna", "far", "stop"];
const SIDED_ID: Record<string, (side: "sol" | "sag") => string> = {
  on_kapi: (s) => `${s}_on_kapi`,
  arka_kapi: (s) => `${s}_arka_kapi`,
  on_camurluk: (s) => `${s}_on_camurluk`,
  arka_camurluk: (s) => `${s}_arka_camurluk`,
  marspiyel: (s) => `${s}_marspiyel`,
  ayna: (s) => `${s}_ayna`,
  far: (s) => `${s}_on_far`,
  stop: (s) => `${s}_stop`,
};

export const PHOTO_SHOTS = ["genel", "yakin", "ic"] as const;
/** Kameraya en çok bakan uç: on (ön yüz görünüyor), arka, yan (tam yandan). */
export const PHOTO_FACES = ["on", "arka", "yan", "belirsiz"] as const;
/** Aracın ÖNÜ fotoğrafta hangi yöne bakıyor (fotoğrafın kendi solu/sağı); tam karşıdan çekimde kameraya/uzağa. */
export const PHOTO_NOSES = ["sola", "saga", "kameraya", "uzaga", "belirsiz"] as const;
export interface PhotoShot {
  shot: (typeof PHOTO_SHOTS)[number];
  face: (typeof PHOTO_FACES)[number];
  nose: (typeof PHOTO_NOSES)[number];
}

/**
 * Aracın kendi yönüne göre taraf. Geometri: aracın burnu fotoğrafın sağına bakıyorsa görünen yan aracın SAĞ yanıdır (yandan, ön
 * ya da arka çapraz çekimde aynı kural). Önden çekimde fotoğrafın solu aracın sağıdır, arkadan çekimde fotoğrafın solu aracın solu.
 * Burun yönü anlaşılmayan yakın çekimde taraf yazılmaz (parça "taraf belirsiz" kalır): yapay zekanın bu durumdaki tahmini aynı
 * fotoğrafta turdan tura sol/sağ değişti (ölçüm 7 Ara 2026), yazı tura gibi bir tarafı kesinmiş gibi göstermektense iki taraf da
 * kullanıcıya sunulur.
 */
export function resolvePhotoSide(
  region: string,
  shot: PhotoShot | undefined,
  x: "sol" | "orta" | "sag" | undefined
): { side: "sol" | "sag" | null; sure: boolean } {
  const fallback = { side: null, sure: false };
  if (!SIDED_PANELS.includes(region) && !SIDED_CORNERS.includes(region)) return { side: null, sure: true };
  // Yakın çekimde de burun yönü anlaşılıyorsa (far, ayna, kapı dizilişi) geometri kullanılır; anlaşılmıyorsa tahmin.
  if (!shot || shot.shot === "ic" || shot.nose === "belirsiz") return fallback;
  const byNose = shot.nose === "saga" ? "sag" : shot.nose === "sola" ? "sol" : null;
  const byX = (frontVisible: boolean) => (x === "sol" ? (frontVisible ? "sag" : "sol") : x === "sag" ? (frontVisible ? "sol" : "sag") : null);
  let side: "sol" | "sag" | null = null;
  if (SIDED_PANELS.includes(region)) {
    side = byNose ?? (shot.nose === "kameraya" ? byX(true) : shot.nose === "uzaga" ? byX(false) : null);
  } else {
    side = shot.face === "on" ? byX(true) : shot.face === "arka" ? byX(false) : shot.face === "yan" ? byNose : null;
  }
  return side ? { side, sure: true } : fallback;
}

/** Bölge + taraf → parça kimliği; taraf yoksa tarafsız ad (şemayla karşılaştırılmaz). */
export function photoPartId(region: string, side: "sol" | "sag" | null): string {
  const sided = SIDED_ID[region];
  return sided ? (side ? sided(side) : region) : region;
}

/** Fotoğrafın açısı (görünmeyen yönler için): uç + burun yönünden. */
export function viewOfShot(s: PhotoShot): PhotoView {
  if (s.shot === "yakin") return "yakin";
  if (s.shot === "ic") return "ic";
  const side = s.nose === "saga" ? "sag" : s.nose === "sola" ? "sol" : null;
  if (s.face === "on") return side ? (`on_${side}` as PhotoView) : "on";
  if (s.face === "arka") return side ? (`arka_${side}` as PhotoView) : "arka";
  if (s.face === "yan" && side) return side;
  return "diger";
}

export const PHOTO_DAMAGE_TYPES = ["cizik", "gocuk", "kirik", "boya_farki", "pas", "diger"] as const;
export type PhotoDamageType = (typeof PHOTO_DAMAGE_TYPES)[number];

export const DAMAGE_TYPE_LABELS: Record<PhotoDamageType, string> = {
  cizik: "çizik",
  gocuk: "göçük/ezik",
  kirik: "kırık/çatlak",
  boya_farki: "boya farkı",
  pas: "pas",
  diger: "kusur",
};

export const PHOTO_SEVERITIES = ["hafif", "orta", "agir"] as const;
export type PhotoSeverity = (typeof PHOTO_SEVERITIES)[number];

/** Fotoğrafın açısı: aracın kendi yönüne göre (sağ = sürücü koltuğundan öne bakanın sağı). */
export const PHOTO_VIEWS = ["on", "arka", "sol", "sag", "on_sol", "on_sag", "arka_sol", "arka_sag", "ust", "yakin", "ic", "diger"] as const;
export type PhotoView = (typeof PHOTO_VIEWS)[number];

export type CarSide = "on" | "arka" | "sol" | "sag";
const SIDE_LABELS: Record<CarSide, string> = { on: "ön", arka: "arka", sol: "sol", sag: "sağ" };

export interface PhotoFinding {
  /** Parça kimliği: şema parçası (sag_arka_kapi), şemada olmayan dış parça (on_tampon) ya da tarafı belirsizse aile (arka_kapi). */
  part: string;
  type: PhotoDamageType;
  severity: PhotoSeverity;
  /** 0–1: yapay zekanın kusurun gerçekten orada olduğuna güveni. */
  confidence: number;
  /** Kusurun en iyi göründüğü fotoğraf (1'den başlar). */
  photo?: number;
  /** Taraf geniş açılı bir fotoğraftan kesin belirlendi mi (yakın çekimde taraf tahmin olabilir). */
  sideSure: boolean;
  note: string;
}

/**
 * Uyarı ve durum için en düşük güven: ölçümde (7 hasarlı, 13 temiz ilan, 2 tur; 7 Ara 2026) tespiti düşürmeyen en yüksek eşik. 0,7'de
 * tur fotoğraflarındaki tespit 3/7'den 2/7'ye iner. Temiz ilanlardaki tek yanlış alarm (yansıma) 0,9 güvenle geldi; eşikle ayıklanmaz.
 */
export const PHOTO_FINDING_MIN_CONFIDENCE = 0.6;

const MAX_FINDINGS = 20;

export function photoPartName(part: string): string {
  return PART_NAMES.get(part) ?? "Diğer parça";
}

/** Parça hasar şemasında var mı; tarafı belirsiz kapı ya da çamurluk da şemadadır (yalnız hangi taraf olduğu bilinmiyor). */
export function isDiagramPart(part: string): boolean {
  return DIAGRAM_IDS.includes(part) || familyOf(part) !== null;
}

/** Yapay zeka çıktısındaki bulgular: bilinmeyen parça/tür atılır, güven 0–1'e sıkıştırılır, aynı parça+tür tekrarı en güvenlisiyle tutulur. */
export function parsePhotoFindings(raw: unknown, photoCount: number): PhotoFinding[] {
  if (!Array.isArray(raw)) return [];
  const best = new Map<string, PhotoFinding>();
  for (const item of raw.slice(0, 60)) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const part = typeof o.part === "string" && PART_NAMES.has(o.part) ? o.part : null;
    const type = typeof o.type === "string" && (PHOTO_DAMAGE_TYPES as readonly string[]).includes(o.type) ? (o.type as PhotoDamageType) : null;
    if (!part || !type) continue;
    const severity = typeof o.severity === "string" && (PHOTO_SEVERITIES as readonly string[]).includes(o.severity) ? (o.severity as PhotoSeverity) : "hafif";
    const conf = typeof o.confidence === "number" && Number.isFinite(o.confidence) ? o.confidence : 0;
    // Bazı modeller güveni 0–100 verir.
    const confidence = Math.round(Math.min(1, Math.max(0, conf > 1 ? conf / 100 : conf)) * 100) / 100;
    const photo = typeof o.photo === "number" && Number.isInteger(o.photo) && o.photo >= 1 && o.photo <= photoCount ? o.photo : undefined;
    const note = typeof o.note === "string" ? o.note.trim().slice(0, 160) : "";
    const finding: PhotoFinding = { part, type, severity, confidence, ...(photo ? { photo } : {}), sideSure: o.sideSure !== false, note };
    const key = `${part}:${type}`;
    const prev = best.get(key);
    if (!prev || prev.confidence < confidence) best.set(key, finding);
  }
  return [...best.values()].sort((a, b) => b.confidence - a.confidence).slice(0, MAX_FINDINGS);
}

/** Hiçbir fotoğrafta görünmeyen yönler (ön, arka, sol, sağ): bu yönler için "hasar yok" denemez. */
export function unseenSides(views: PhotoView[]): CarSide[] {
  const seen = new Set<CarSide>();
  for (const v of views) {
    for (const side of ["on", "arka", "sol", "sag"] as CarSide[]) {
      if (v === side || v.split("_").includes(side)) seen.add(side);
    }
  }
  return (["on", "arka", "sol", "sag"] as CarSide[]).filter((s) => !seen.has(s));
}

export function sideListLabel(sides: CarSide[]): string {
  return sides.map((s) => SIDE_LABELS[s]).join(", ");
}

/**
 * Eski istemciler için tek durum (mobil uygulama bunu kullanır): şemadaki parçalarda eşiği geçen kusur varsa "damaged", yalnız boya
 * farkı varsa "painted". Tampon, ayna, far, jant gibi şemada olmayan parçalar fiyat modeline girmediği için durumu değiştirmez.
 */
export function photoCondition(findings: PhotoFinding[], minConfidence = PHOTO_FINDING_MIN_CONFIDENCE): "clean" | "painted" | "damaged" {
  const sure = findings.filter((f) => f.confidence >= minConfidence && isDiagramPart(f.part));
  if (sure.some((f) => f.type !== "boya_farki")) return "damaged";
  if (sure.length) return "painted";
  return "clean";
}

/**
 * "Arka Kapı (sağ olabilir): göçük/ezik (orta)" biçiminde kısa özet (eski damageNote alanı; mobil uygulama yalnız bunu gösteriyor).
 * Taraf, ölçümde sık yanıldığı için kesinmiş gibi yazılmaz.
 */
export function photoFindingSummary(findings: PhotoFinding[], minConfidence = PHOTO_FINDING_MIN_CONFIDENCE): string {
  return findings
    .filter((f) => f.confidence >= minConfidence)
    .map((f) => `${hedgedPartName(f.part)}: ${DAMAGE_TYPE_LABELS[f.type]} (${f.severity === "agir" ? "ağır" : f.severity})`)
    .join(", ");
}

/** Taraflı parça adı tarafı kesinmiş gibi yazılmadan: "Arka Kapı (sağ olabilir)"; tarafsız parçada düz ad. */
export function hedgedPartName(part: string): string {
  const m = /^(sol|sag)_(.+)$/.exec(part);
  const family = m ? PART_NAMES.get(m[2] === "on_far" ? "far" : m[2]) : undefined;
  return m && family ? `${family.replace(" (taraf belirsiz)", "")} (${m[1] === "sag" ? "sağ" : "sol"} olabilir)` : photoPartName(part);
}

/** Fiyat modelindeki en yakın parça durumu; kırık ya da belirsiz kusurda öneri yok (yalnız uyarı). */
export function suggestedPartState(type: PhotoDamageType): Exclude<PartState, "orijinal"> | null {
  if (type === "cizik" || type === "gocuk") return "lokal";
  if (type === "boya_farki" || type === "pas") return "boyali";
  return null;
}

export interface UnmarkedPhotoFinding {
  /** Parça ailesi (taraf olmadan: arka_kapi) ya da tarafsız parça (kaput, tavan, bagaj). */
  key: string;
  /** Taraf olmadan ad: "Arka Kapı". */
  name: string;
  /** İşaretlenebilecek şema parçaları; yapay zekanın gördüğü taraf (varsa) önce ve ai: true. */
  options: { id: string; name: string; ai: boolean }[];
  /** Taraf fotoğraf geometrisinden mi çıktı (yine de yanılabilir) yoksa yalnız tahmin mi. */
  sideSure: boolean;
  findings: PhotoFinding[];
  suggested: Exclude<PartState, "orijinal"> | null;
}

/** Şemadaki parça aileleri: iki taraflı aileler ve tarafsız parçalar. */
const SIDED_FAMILIES: Record<string, string> = { on_kapi: "Ön Kapı", arka_kapi: "Arka Kapı", on_camurluk: "Ön Çamurluk", arka_camurluk: "Arka Çamurluk" };
const UNSIDED_DIAGRAM = ["kaput", "tavan", "bagaj"];

function familyOf(part: string): { key: string; side: "sol" | "sag" | null } | null {
  const m = /^(sol|sag)_(.+)$/.exec(part);
  if (m && SIDED_FAMILIES[m[2]]) return { key: m[2], side: m[1] as "sol" | "sag" };
  if (SIDED_FAMILIES[part]) return { key: part, side: null };
  if (UNSIDED_DIAGRAM.includes(part)) return { key: part, side: null };
  return null;
}

/**
 * Şemada orijinal duran ama fotoğrafta eşiği geçen kusur görünen parçalar. Şema hiç açılmadıysa (marked null) da tüm parçalar
 * orijinal sayılır: kullanıcı işaretlemediği hasarı görmeli. Öneri en ağır kusur türünden.
 *
 * Karşılaştırma taraf gözetmeden parça ailesiyle yapılır: ölçümde yapay zeka kusuru ve parçayı iyi buldu ama sağ/sol ayrımında sık
 * yanıldı. Aynı ailenin herhangi bir tarafı işaretliyse uyarı verilmez (yanlış taraf yüzünden "işaretlemedin" denmesin); uyarıda
 * iki taraf da seçenek olarak sunulur, yapay zekanın gördüğü taraf önde.
 */
export function unmarkedPhotoFindings(
  findings: PhotoFinding[],
  marked: MarkedPart[] | null,
  minConfidence = PHOTO_FINDING_MIN_CONFIDENCE
): UnmarkedPhotoFinding[] {
  const markedFamilies = new Set((marked ?? []).map((p) => familyOf(p.id)?.key).filter(Boolean));
  const byFamily = new Map<string, PhotoFinding[]>();
  for (const f of findings) {
    const fam = familyOf(f.part);
    if (f.confidence < minConfidence || !fam || markedFamilies.has(fam.key)) continue;
    byFamily.set(fam.key, [...(byFamily.get(fam.key) ?? []), f]);
  }
  const rank: Record<string, number> = { boyali: 2, lokal: 1 };
  const order = [...UNSIDED_DIAGRAM.slice(0, 1), ...Object.keys(SIDED_FAMILIES), ...UNSIDED_DIAGRAM.slice(1)];
  return order
    .filter((key) => byFamily.has(key))
    .map((key) => {
      const list = byFamily.get(key)!;
      let suggested: Exclude<PartState, "orijinal"> | null = null;
      for (const f of list) {
        const st = suggestedPartState(f.type);
        if (st && (!suggested || (rank[st] ?? 0) > (rank[suggested] ?? 0))) suggested = st;
      }
      if (!SIDED_FAMILIES[key]) {
        return { key, name: photoPartName(key), options: [{ id: key, name: photoPartName(key), ai: true }], sideSure: true, findings: list, suggested };
      }
      // Yapay zekanın tarafı: en güvenli bulgununki; iki tarafta da bulgu varsa ikisi de "yapay zekaya göre".
      const sides = new Set(list.map((f) => familyOf(f.part)?.side).filter((x): x is "sol" | "sag" => !!x));
      const best = [...list].sort((a, b) => b.confidence - a.confidence)[0];
      const first = familyOf(best.part)?.side ?? "sol";
      const options = [first, first === "sol" ? "sag" : "sol"].map((side) => ({
        id: `${side}_${key}`,
        name: photoPartName(`${side}_${key}`),
        ai: sides.has(side as "sol" | "sag"),
      }));
      return { key, name: SIDED_FAMILIES[key], options, sideSure: sides.size > 0 && list.every((f) => f.sideSure), findings: list, suggested };
    });
}
