import * as cheerio from "cheerio";
import { Car } from "@/models/Car";
import { foldForFilter } from "@/lib/content-filter";
import type { ScrapedListing } from "@/lib/scraper/types";
import { classifyRedirect } from "@/lib/scraper/verify-listing";
import { archiveListings, breakerTripped } from "@/lib/scraper/listing-lifecycle";
import { EXTRA_DETAIL_SOURCES, fetchExtraDetail, normalizeDrivetrain, normalizePartState, summarizeParts } from "@/lib/scraper/detail-sources";
import { FUEL_TYPES, normalizeFuelType } from "@/lib/normalize-fuel";
import { deriveEngineSize } from "@/lib/derive-specs";
import { normalizeBodyType } from "@/lib/vehicle-attrs";
import { incompleteReason, lacksGallery } from "@/lib/scraper/listing-quality";
import { isUnknownFeature, knownFeatureUpdates, type VerifiableFeature } from "@/lib/scraper/feature-merge";
import { jsonValueAfter, nextFlightText } from "@/lib/scraper/next-flight";
import { provinceFromLocation } from "@/lib/scraper/location-province";
import type { DamagePart } from "@/lib/scraper/browser-scrape";
import { mergeSourceSpecs, type FilledFrom } from "@/lib/spec-fill";
import { isPlaceholderDescription } from "@/lib/listing-content";

/**
 * KURUMSAL KAYNAKLARDA İLAN DETAYI
 *
 * Otokoç ve Otoplus liste sayfası ilan başına tek fotoğraf ve şablon bir açıklama
 * veriyor; asıl galeri ve teknik bilgiler ilan sayfasında. Arabam için ayrı bir
 * zenginleştirme vardı (scrape.bat G), bu kaynaklar için yoktu: siteye eklenen
 * ilanlar tek fotoğraflı ve açıklamasız kalıyordu.
 *
 * Bu modül ilan sayfasından fotoğraf galerisi, renk/kasa/motor hacmi, tramer ve
 * boya-değişen bilgisini çıkarır. Yeni ilan kaydedilirken (saveListing) ve mevcut
 * ilanlar için arka planda (runDetailBackfill) kullanılır.
 *
 * Satıcı açıklaması yalnızca sayfada gerçekten varsa alınır; bu iki kaynakta yok,
 * bu yüzden açıklama sayfadaki verilerden derlenir (uydurma bilgi eklenmez).
 */
/** İlan detayı okunabilen kurumsal kaynaklar; son dördü sitelerin kendi veri uç noktalarından (bkz. detail-sources.ts). */
export const DETAIL_SOURCES = ["otokoc", "otoplus", "carvak", "dod", "otomerkezi", "vavacars"] as const;

/**
 * Bir kez okunmuş kurumsal ilan bu kadar gün sonra yeniden okunur. Eskiden okunan ilan (tek fotoğraflı kalmadıkça) bir daha hiç
 * okunmuyordu: kaynakta sonradan değişen açıklama, ekspertiz, galeri ve konum sitede eski hâliyle kalıyordu.
 */
export const DETAIL_REFRESH_DAYS = 3;
export type DetailSource = (typeof DETAIL_SOURCES)[number];

export const isDetailSource = (source?: string): source is DetailSource =>
  !!source && (DETAIL_SOURCES as readonly string[]).includes(source);

export interface DetailPatch {
  images?: string[];
  description?: string;
  color?: string;
  bodyType?: string;
  fuelType?: string;
  transmission?: string;
  engineSize?: number;
  paintChange?: string;
  damageFlag?: boolean;
  damageParts?: { name: string; state: string }[];
  horsepower?: number;
  /** Resmi ortalama tüketim ("4,9 lt"); yakıt maliyeti hesabında kullanılır. */
  avgFuelConsumption?: string;
  /** Aracın bulunduğu il (kaynağın yapılandırılmış konum alanından, doğrulanmış il adı). */
  city?: string;
  /** Şube/bayi konumu; il adını içerir (ilan sayfasında "Konum" satırı adresi şehirden önce gösterir). */
  address?: string;
  /** "Önden Çekiş" | "Arkadan İtiş" | "4x4" */
  drivetrain?: string;
}

const MAX_IMAGES = 24;
const UNKNOWN_VALUES = new Set(["", "belirtilmemiş", "bilinmiyor", "otomobil", "belirtilmemis"]);
export const isUnknownValue = (v?: string | null) => UNKNOWN_VALUES.has((v || "").trim().toLocaleLowerCase("tr-TR"));

/**
 * Detay sayfasındaki (aracın kendi kaydı) yakıt, liste sayfasından tahmin edilenden güvenilirdir:
 * liste açıklamasındaki "EVOQUE"/"MHEV" gibi kelimeler aracı yanlışlıkla elektrikli gösterebiliyordu.
 * Sonradan takılmış LPG ise fabrika kaydıyla ezilmez.
 */
export function shouldReplaceFuel(current?: string | null, next?: string | null): boolean {
  if (!next || isUnknownValue(next)) return false;
  const proposed = normalizeFuelType(next);
  if (!(FUEL_TYPES as readonly string[]).includes(proposed)) return isUnknownValue(current);
  const existing = normalizeFuelType(current);
  if (existing === proposed) return current !== proposed;
  return !(existing === "LPG & Benzin" && proposed === "Benzin");
}

/** Detay yenilemesi açıklamayı boşaltmamalı veya bariz biçimde kısaltmamalı. */
export function shouldReplaceDetailDescription(current?: string | null, next?: string | null): boolean {
  const incoming = (next || "").trim();
  if (!incoming) return false;
  const existing = (current || "").trim();
  if (incoming === existing) return false;
  // Mevcut metin yer tutucu ("<başlık> - Kaynak ilanı") ya da boşsa gerçek not ne kadar kısa olursa olsun yerine geçer.
  if (!existing || isPlaceholderDescription(existing)) return !isPlaceholderDescription(incoming);
  return incoming.length >= existing.length * 0.8;
}

function ldJsonBlocks(html: string): any[] {
  const $ = cheerio.load(html);
  const out: any[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const data = JSON.parse($(el).text());
      const list = Array.isArray(data) ? data : data["@graph"] ? data["@graph"] : [data];
      out.push(...list);
    } catch {
      // bozuk blok: atla
    }
  });
  return out;
}

const findVehicle = (html: string) =>
  ldJsonBlocks(html).find((b) => ["Car", "Vehicle", "Product"].includes(b?.["@type"]));

function cleanImages(list: unknown, upgrade?: (u: string) => string): string[] {
  const arr = Array.isArray(list) ? list : typeof list === "string" ? [list] : [];
  const seen = new Set<string>();
  for (const item of arr) {
    const raw = typeof item === "string" ? item : (item as any)?.url;
    if (typeof raw !== "string" || !/^https?:\/\//.test(raw)) continue;
    seen.add(upgrade ? upgrade(raw) : raw);
    if (seen.size >= MAX_IMAGES) break;
  }
  return [...seen];
}

// ---------------------------------------------------------------------------
// OTOKOÇ
// ---------------------------------------------------------------------------

export interface TramerInfo {
  status: "none" | "record" | "unknown";
  note: string;
}

/**
 * Tramer alanı serbest metin ("TRAMER KAYDI YOKTUR", "SORGU TARİHİ: YOK",
 * "15.04.2025:ERP-ÇARPMA:11.000TL", "Tramer kaydı teknik bir sebepten dolayı
 * sorgulanamamıştır."). Yaklaşık 45 canlı ilandan çıkarılan biçimlere göre sınıflanır.
 */
export function classifyTramer(raw?: string | null): TramerInfo {
  const cleaned = (raw || "")
    .replace(/\\+[rn]/g, " ")
    .replace(/&gt;|>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || cleaned === "undefined") return { status: "unknown", note: "" };
  const folded = foldForFilter(cleaned);

  if (/sorgulanamam|sorgulanamiyor|alinamad/.test(folded)) return { status: "unknown", note: "" };
  if (/(kayd?i?\s*(yoktur|yok)|hasar\s*kayd?i?\s*yok|hasari\s*bulunamamistir|tramer\s*yok|:\s*yok\s*$|bulunamamistir)/.test(folded)) {
    return { status: "none", note: "" };
  }
  if (/(carpma|kaza|adet|\d\s*tl|\d\.\d{3}|tutarsiz|rakam yok|hasar)/.test(folded)) {
    const note = cleaned.replace(/^sorgu tarihi\s*:?\s*/i, "").slice(0, 200).trim();
    return { status: "record", note };
  }
  return { status: "unknown", note: "" };
}

type ExpertisePart = { name: string; state: string };

/** Otokoç parça adı → sitenin hasar şemasındaki ad: "ÖnTampon" → "Ön Tampon", "Bagaj Kaputu" → "Bagaj Kapağı". */
export function otokocPartName(raw: string): string {
  const spaced = raw.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").replace(/\s+/g, " ").trim();
  return /^bagaj kaputu$/i.test(spaced) ? "Bagaj Kapağı" : spaced;
}

/** Metindeki ilk `"anahtar":[...]` dizisini, dizgi içindeki köşeli parantezlere aldanmadan okur. */
export function extractJsonArray(text: string, key: string): unknown[] | null {
  const at = text.indexOf(`"${key}":[`);
  if (at < 0) return null;
  const start = text.indexOf("[", at);
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "[") depth++;
    else if (ch === "]" && --depth === 0) {
      try {
        const value = JSON.parse(text.slice(start, i + 1));
        return Array.isArray(value) ? value : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

const STATE_RANK: Record<string, number> = { "Değişmiş": 3, "Boyanmış": 2, "Lokal Boyanmış": 1 };

/**
 * Otokoç ekspertizi (Kasım 2026'dan beri): sayfanın RSC yükünde `appearances` dizisi, her parça için
 * { partNameTR, damageNameTR/EN ("Değişen Parça"/"Replaced", "Boyalı"/"Painted"), microDamage }.
 * microDamage=true kayıtlar ("Mini Hasarlar": çizik, sürtme, ezik, çatlak) boya/değişen sayılmaz.
 * Dizi yoksa SVG şemasındaki `aria-label="Sol Ön Çamurluk: Değişen"` etiketleri okunur.
 */
export function parseOtokocExpertise(text: string): { found: boolean; parts: ExpertisePart[]; minor: Map<string, string[]> } {
  const parts = new Map<string, string>();
  const minor = new Map<string, string[]>();
  const add = (rawName: unknown, rawState: unknown) => {
    if (typeof rawName !== "string" || !rawName.trim()) return;
    const state = normalizePartState(typeof rawState === "string" ? rawState : "");
    if (!state || state === "Orijinal") return;
    const name = otokocPartName(rawName);
    if ((STATE_RANK[state] ?? 0) > (STATE_RANK[parts.get(name) ?? ""] ?? 0)) parts.set(name, state);
  };

  const appearances = extractJsonArray(text, "appearances");
  if (appearances) {
    for (const item of appearances as Array<Record<string, unknown>>) {
      if (!item || typeof item !== "object") continue;
      if (item.microDamage === true) {
        const name = typeof item.partNameTR === "string" ? otokocPartName(item.partNameTR) : "";
        const kind = typeof item.damageNameTR === "string" ? item.damageNameTR.trim().toLocaleLowerCase("tr-TR") : "";
        if (name && kind) minor.set(name, [...new Set([...(minor.get(name) || []), kind])]);
        continue;
      }
      add(item.partNameTR, item.damageNameEN || item.damageNameTR);
    }
  } else {
    for (const m of text.matchAll(/aria-label="([^":<>]{3,40}): ([^"<>]{3,30})"/g)) add(m[1], m[2]);
  }
  return {
    found: Boolean(appearances) || parts.size > 0,
    parts: [...parts].map(([name, state]) => ({ name, state })),
    minor,
  };
}

const OTOKOC_IMAGE_RE = /\/car\/(?:220x|335x|450x)\//;
/** Liste sayfası 450x küçük görsel veriyor; 640x aynı adreste mevcut (12/12 ilanda doğrulandı). */
const upgradeOtokocImage = (url: string) => url.replace(OTOKOC_IMAGE_RE, "/car/640x/");

export function parseOtokocDetail(html: string): DetailPatch | null {
  const vehicle = findVehicle(html);
  if (!vehicle) return null;

  // Sayfadaki RSC yükü kaçışlı JSON içeriyor; alanlar için düz metne çevrilir.
  const text = html
    .replace(/\\"/g, '"')
    .replace(/\\u0026/g, "&")
    .replace(/\\u003e/g, ">")
    .replace(/\\u003c/g, "<");

  const images = cleanImages(vehicle.image, upgradeOtokocImage);
  const color = typeof vehicle.color === "string" ? vehicle.color.trim() : "";
  const bodyType = typeof vehicle.bodyType === "string" ? vehicle.bodyType.trim() : "";
  const fuelType = typeof vehicle.vehicleEngine?.fuelType === "string" ? vehicle.vehicleEngine.fuelType.trim() : "";
  const transmission = typeof vehicle.vehicleTransmission === "string" ? vehicle.vehicleTransmission.trim() : "";

  // Ana araç nesnesi "similarVehicles"tan önce geldiği için ilk eşleşme kullanılır.
  const volume = (text.match(/"engineVolume":"(\d+(?:[.,]\d+)?)"/) || [])[1];
  // Otokoç kendi verisinde elektrikli araca da motor hacmi yazabiliyor (Corsa-e: 1,2 L); bu değer güvenilmez.
  const isElectric = /elektrik/i.test(fuelType);
  // İlan bilgileri tablosu: "Motor Gücü":"1.5 Dizel HP:120 KW:88", "Motor Hacmi":"1,5" (Aralık 2026, 18/18 benzinli-dizelde
  // aynı biçim; elektriklide güç boş, hacim "0"). Aynı nesnedeki plaka gibi alanlar okunmaz: yalnızca bu iki anahtar eşlenir.
  const powerText = (text.match(/"Motor Gücü":"([^"]{0,60})"/) || [])[1] || "";
  const hp = Number((powerText.match(/\bHP:\s*(\d{2,4})\b/) || [])[1]);
  const horsepower = hp > 30 && hp < 2000 ? hp : undefined;
  const tableVolume = Number(((text.match(/"Motor Hacmi":"(\d+(?:[.,]\d+)?)"/) || [])[1] || "").replace(",", "."));
  // Kasım 2026'dan beri "engineVolume" alanı yok; tablodaki hacim yoksa donanım adından ("… - 1.5 TSI ACT 150 PS …").
  const trimName = (html.match(/aria-current="page">([^<]{3,160})</) || [])[1] || "";
  const engineSize = isElectric
    ? undefined
    : volume
      ? Number(volume.replace(",", "."))
      : tableVolume > 0.5 && tableVolume < 10
        ? tableVolume
        : deriveEngineSize(trimName);

  const tramer = classifyTramer((text.match(/"tramerRecords":"([^"]*)"/) || [])[1]);

  // Boya/değişen kutusu: "Araçta boya veya değişen parça kaydı bulunmamaktadır. Tüm parçalar orijinaldir."
  // Eski sayfada sınıf adı "status-box-module__…__description" idi; Kasım 2026'dan beri karma ad ("_5lPL0W_description")
  // kullanılıyor ve kutu yalnızca temiz araçta çıkıyor. İşlem görmüş parçalar ekspertiz dizisinden okunur.
  const $ = cheerio.load(html.replace(/\\u003c/g, "<"));
  let paintText = "";
  $('[class*="status-box-module"][class*="description"], [class*="_description"]').each((_, el) => {
    const t = $(el).text().replace(/\s+/g, " ").trim();
    if (t && !paintText && /boya|değişen|degisen|orijinal/i.test(t)) paintText = t;
  });
  if (!paintText) {
    paintText = (text.match(/status-box-module__[A-Za-z0-9_-]+__description">([^<]+)</) || [])[1]?.trim() || "";
  }
  const expertise = parseOtokocExpertise(text);
  const damageParts = expertise.parts;
  const paintClean = damageParts.length === 0 && /parca kaydi bulunmamaktadir|tum parcalar orijinal/.test(foldForFilter(paintText));
  const paintChange = damageParts.length
    ? summarizeParts(damageParts)
    : paintText
      ? paintClean
        ? "Boya/değişen yok (tüm parçalar orijinal)"
        : paintText.slice(0, 200)
      : undefined;

  const damageFlag = tramer.status === "record" ? true : tramer.status === "none" ? false : undefined;

  const name = typeof vehicle.name === "string" ? vehicle.name.replace(/\s*\|\s*Otokoç.*$/i, "").trim() : "";
  const mileage = Number(vehicle.mileageFromOdometer?.value) || 0;
  const facts: string[] = [];
  if (color) facts.push(`renk ${color.toLocaleLowerCase("tr-TR")}`);
  if (bodyType) facts.push(`kasa tipi ${bodyType}`);
  if (fuelType) facts.push(`yakıt ${fuelType.toLocaleLowerCase("tr-TR")}`);
  if (transmission) facts.push(`vites ${transmission.toLocaleLowerCase("tr-TR")}`);
  if (engineSize) facts.push(`motor hacmi ${engineSize.toLocaleString("tr-TR", { minimumFractionDigits: 1 })} L`);
  if (horsepower) facts.push(`motor gücü ${horsepower} HP`);
  if (mileage) facts.push(`${mileage.toLocaleString("tr-TR")} km`);

  const parts = [`${name || "Araç"} — Otokoç 2. El güvencesiyle satılan ikinci el araç.`];
  if (facts.length) parts.push(`${facts[0].charAt(0).toLocaleUpperCase("tr-TR")}${facts[0].slice(1)}${facts.length > 1 ? ", " + facts.slice(1).join(", ") : ""}.`);
  if (tramer.status === "none") parts.push("Tramer sorgusunda hasar kaydı bulunmuyor.");
  else if (tramer.status === "record") parts.push(`Tramer kaydı: ${tramer.note || "hasar kaydı mevcut"}.`);
  if (damageParts.length) {
    const byState = (state: string) => damageParts.filter((p) => p.state === state).map((p) => p.name);
    const groups = [
      ["değişen", byState("Değişmiş")],
      ["boyalı", byState("Boyanmış")],
      ["lokal boyalı", byState("Lokal Boyanmış")],
    ].filter(([, names]) => names.length) as Array<[string, string[]]>;
    parts.push(`Ekspertiz: ${groups.map(([label, names]) => `${names.join(", ")} ${label}`).join("; ")}.`);
  } else if (paintChange) {
    parts.push(paintClean ? "Boya ve değişen parça kaydı yok, tüm parçalar orijinal." : `Boya/değişen: ${paintChange}.`);
  }
  if (expertise.minor.size) {
    parts.push(`Küçük hasarlar: ${[...expertise.minor].map(([name, kinds]) => `${name} (${kinds.join(", ")})`).join(", ")}.`);
  }

  return {
    images: images.length ? images : undefined,
    description: parts.join(" "),
    color: color || undefined,
    bodyType: bodyType || undefined,
    fuelType: fuelType || undefined,
    transmission: transmission || undefined,
    engineSize,
    horsepower,
    paintChange,
    damageFlag,
    damageParts: damageParts.length ? damageParts : undefined,
  };
}

// ---------------------------------------------------------------------------
// OTOPLUS
// ---------------------------------------------------------------------------

/**
 * Otoplus ekspertiz kodları, sitenin kendi etiket sözlüğüne göre (painted "Boyalı", changed "Değişen"; good = hasarsız).
 * normalizePartState kullanılmaz: "need_to_change" orada /chang/ ile Değişmiş, "not_original" /original/ ile Orijinal olurdu.
 */
const OTOPLUS_PART_STATE: Array<[string, string]> = [
  ["changed", "Değişmiş"],
  ["painted", "Boyanmış"],
  ["good", "Orijinal"],
];
/** Boya/değişen sayılmayan kaporta kusurları (sitenin etiketleriyle). */
const OTOPLUS_MINOR: Record<string, string> = {
  scratch: "çizik",
  minor_scratch: "hafif çizik",
  hit_major: "göçük",
  hit_minor: "hafif göçük",
  broken: "kırık",
  crack: "çatlak",
  damaged: "hasarlı",
  deformed: "deforme",
};

interface OtoplusVehicle {
  city?: unknown;
  location?: unknown;
  hardware?: { body_config?: unknown; displacement?: unknown; engine?: unknown; max_power?: unknown; drivetrain?: unknown };
  inspection?: { report?: { carExterior?: Record<string, unknown> } };
}

/**
 * İlan sayfasının gömülü verisindeki araç kaydı (`data.vehicle`). İlan numarası verilirse kaydın numarası da tutmalı.
 * Kayıtta şase numarası, plaka ve otopark adresi de var; bunlar okunmaz.
 */
function otoplusVehicle(html: string, listingId?: string): OtoplusVehicle | null {
  const data = jsonValueAfter<{ id?: unknown; vehicle?: OtoplusVehicle }>(
    nextFlightText(html),
    '"data":',
    (v) => !!v && typeof v === "object" && !!v.vehicle && typeof v.vehicle === "object" && (!listingId || String(v.id) === listingId)
  );
  return data?.vehicle ?? null;
}

/** Kaporta ekspertizi: yalnızca carExterior (iç mekân ve motor kontrolleri parça şemasına girmez). */
function otoplusExterior(vehicle: OtoplusVehicle | null): { parts: DamagePart[]; minor: string[] } {
  const parts: DamagePart[] = [];
  const minor: string[] = [];
  const exterior = vehicle?.inspection?.report?.carExterior;
  for (const list of exterior && typeof exterior === "object" ? Object.values(exterior) : []) {
    for (const item of Array.isArray(list) ? (list as Array<Record<string, unknown>>) : []) {
      const name = typeof item?.location === "string" ? item.location.trim().replace(/\s+/g, " ") : "";
      const types = Array.isArray(item?.damageType) ? (item.damageType as unknown[]).filter((t): t is string => typeof t === "string") : [];
      if (!name || !types.length) continue;
      const state = OTOPLUS_PART_STATE.find(([code]) => types.includes(code))?.[1];
      if (state && !parts.some((p) => p.name === name)) parts.push({ name, state });
      const labels = [...new Set(types.map((t) => OTOPLUS_MINOR[t]).filter(Boolean))];
      if (labels.length) minor.push(`${name} (${labels.join(", ")})`);
    }
  }
  return { parts, minor };
}

export function parseOtoplusDetail(html: string, listingId?: string): DetailPatch | null {
  const ld = findVehicle(html);
  if (!ld) return null;

  const images = cleanImages(ld.image);
  const color = typeof ld.color === "string" ? ld.color.trim() : "";
  // JSON-LD açıklamasının sonundaki "boyasız" sabit bir şablon: ekspertizinde 3 boyalı parça olan araçta da yazıyor
  // (Aralık 2026). Boya bilgisi yalnızca ekspertiz kaydından alınır.
  const rawDescription = typeof ld.description === "string" ? ld.description.trim() : "";
  const base = rawDescription.replace(/,\s*(boyasız|boyalı|değişensiz)\s*\.?\s*$/iu, ".").trim();

  const vehicle = otoplusVehicle(html, listingId);
  const hw = vehicle?.hardware || {};
  const fuel = typeof hw.engine === "string" ? hw.engine : "";
  const electric = /elektrik/i.test(fuel);
  const displacement = Number(String(hw.displacement ?? "").replace(",", "."));
  const power = Number(hw.max_power);
  const city = typeof vehicle?.city === "string" ? provinceFromLocation(vehicle.city) : null;
  const location = typeof vehicle?.location === "string" ? vehicle.location.trim().replace(/\s+/g, " ") : "";
  const address = city
    ? location && location.length <= 80
      ? foldForFilter(location).includes(foldForFilter(city))
        ? location
        : `${location}, ${city}`
      : `${city} Otoplus`
    : undefined;

  // En az 5 parçası okunabilen rapor geçerli sayılır; boş/eksik rapordan "boya/değişen yok" çıkarılmaz.
  const { parts, minor } = otoplusExterior(vehicle);
  const reportOk = parts.length >= 5;
  const paintChange = reportOk ? summarizeParts(parts) : undefined;

  const sentences = [base, "Otoplus ekspertizli araç."].filter(Boolean);
  if (paintChange) sentences.push(`Kaporta: ${paintChange.toLocaleLowerCase("tr-TR")}.`);
  if (reportOk && minor.length) sentences.push(`Çizik/göçük: ${minor.join(", ")}.`);

  return {
    images: images.length ? images : undefined,
    description: base ? sentences.join(" ") : undefined,
    color: color || undefined,
    bodyType: normalizeBodyType(typeof hw.body_config === "string" ? hw.body_config : "") ?? undefined,
    engineSize: !electric && displacement > 0.5 && displacement < 10 ? displacement : undefined,
    horsepower: power > 30 && power < 2000 ? power : undefined,
    drivetrain: normalizeDrivetrain(typeof hw.drivetrain === "string" ? hw.drivetrain : ""),
    paintChange,
    damageParts: reportOk ? parts : undefined,
    city: city || undefined,
    address,
  };
}

// ---------------------------------------------------------------------------
// Ortak
// ---------------------------------------------------------------------------

const DETAIL_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

/**
 * ok     → ilan sayfası okundu
 * gone   → ilan kaldırılmış (güçlü kanıt: 404/410, Otokoç'un "Sayfa Bulunamadı" sayfası,
 *          Otoplus'un ilan numarasını kaybeden yönlendirmesi)
 * failed → ağ hatası, engel ya da anlaşılamayan sayfa: hiçbir şey kanıtlamaz
 */
export type DetailOutcome =
  | { kind: "ok"; patch: DetailPatch }
  | { kind: "gone"; reason: string }
  | { kind: "failed"; reason: string };

export async function fetchDetail(source: string, url: string, externalId?: string, title?: string): Promise<DetailOutcome> {
  if (!isDetailSource(source) || !url) return { kind: "failed", reason: "desteklenmeyen kaynak" };
  if ((EXTRA_DETAIL_SOURCES as readonly string[]).includes(source)) {
    // Bu kaynaklarda ilanın kaldırıldığına detaydan karar verilmez; envanter senkronu karar verir.
    const extra = await fetchExtraDetail(source, url, externalId, title);
    return extra ? { kind: "ok", patch: extra } : { kind: "failed", reason: "ilan verisi okunamadı" };
  }
  const res = await fetch(url, {
    headers: { "User-Agent": DETAIL_UA, "Accept-Language": "tr-TR,tr;q=0.9" },
    redirect: "follow",
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 404 || res.status === 410) return { kind: "gone", reason: `HTTP ${res.status}` };
  if (!res.ok) return { kind: "failed", reason: `HTTP ${res.status}` };
  if (source === "otoplus" && classifyRedirect(url, res.url || url) === "lost-id") {
    return { kind: "gone", reason: "ilan adresi ilan numarası olmayan bir sayfaya yönlendi" };
  }
  const html = await res.text();
  const listingId = (externalId || "").match(/(\d+)$/)?.[1] || url.match(/(\d+)\/?$/)?.[1];
  const patch = source === "otokoc" ? parseOtokocDetail(html) : parseOtoplusDetail(html, listingId);
  if (patch) return { kind: "ok", patch };
  // Otokoç's HTTP 200 soft-404 shell also appears inside live Next.js pages.
  // Without positive listing data, keep the result inconclusive; inventory reconciliation can confirm absence.
  return { kind: "failed", reason: "ilan verisi bulunamadı" };
}

export async function fetchDetailPatch(source: string, url: string, externalId?: string, title?: string): Promise<DetailPatch | null> {
  const outcome = await fetchDetail(source, url, externalId, title);
  return outcome.kind === "ok" ? outcome.patch : null;
}

/** İlan sayfasından okunan özellikler (yakıt tek yazıma çevrilir). */
function detailFeatureValues(patch: DetailPatch): Record<string, string> {
  const out: Record<string, string> = {};
  if (patch.transmission) out.transmission = patch.transmission;
  if (patch.fuelType && !isUnknownValue(patch.fuelType)) out.fuelType = normalizeFuelType(patch.fuelType);
  if (patch.bodyType) out.bodyType = patch.bodyType;
  if (patch.color) out.color = patch.color;
  return out;
}

/** Yeni ilan kaydedilmeden önce detay bilgisini listeleme verisine işler. */
export function mergeDetailIntoListing(listing: ScrapedListing, patch: DetailPatch): ScrapedListing {
  const features = { ...listing.features };
  // İlan sayfası aracın kendi kaydıdır: bildiği vites/yakıt/kasa/renk liste verisinin önüne geçer.
  const detailFeatures = detailFeatureValues(patch);
  Object.assign(features, knownFeatureUpdates(detailFeatures, features));
  const confirmed = Object.keys(detailFeatures).filter((k) => !isUnknownFeature(detailFeatures[k])) as VerifiableFeature[];
  if (patch.engineSize && !features.engineSize) features.engineSize = patch.engineSize;
  if (patch.horsepower && !features.horsepower) features.horsepower = patch.horsepower;
  if (patch.avgFuelConsumption && !features.avgFuelConsumption) features.avgFuelConsumption = patch.avgFuelConsumption;
  if (patch.drivetrain) features.drivetrain = patch.drivetrain;

  const images = patch.images && patch.images.length >= (listing.images?.length ?? 0) ? patch.images : listing.images;
  const description = shouldReplaceDetailDescription(listing.description, patch.description)
    ? patch.description || listing.description
    : listing.description;
  return {
    ...listing,
    // Detaydaki konum aracın kendi kaydıdır; doğrulanmış işaretlenmezse kayıt sırasında "Türkiye"ye düşer.
    ...(patch.city ? { city: patch.city, cityVerified: true, address: patch.address || listing.address } : {}),
    confirmedFeatures: [...new Set([...(listing.confirmedFeatures || []), ...confirmed])],
    images,
    imageUrl: images?.[0] || listing.imageUrl,
    description,
    descriptionVerified: Boolean(description) && (Boolean(patch.description) || listing.descriptionVerified),
    paintChange: patch.paintChange ?? listing.paintChange,
    damageFlag: patch.damageFlag ?? listing.damageFlag,
    damageParts:
      patch.damageParts?.length && patch.damageParts.length >= (listing.damageParts?.length ?? 0)
        ? patch.damageParts
        : listing.damageParts,
    features,
  };
}

export interface BackfillResult {
  checked: number;
  enriched: number;
  imagesAdded: number;
  /** Sayfası kaldırılmış görünen ilanlar (arşivlenenler + fren nedeniyle bekletilenler). */
  gone: number;
  archived: number;
  failed: number;
}

/** Kaynağın kendi sözlüğündeki basit çekiş değerleri; detay okuyucusu bunlardan farklı bir değer okursa düzeltir. */
const SIMPLE_DRIVETRAINS = new Set(["Önden Çekiş", "Arkadan İtiş", "4x4"]);

/**
 * Detay okumasının kayda yazacağı konum ve çekiş alanları. Konum yalnızca kaynağın doğrulanmış il alanından gelir ve
 * kayıtlı şehirden farklıysa yazılır (DOD'da "İstanbul" kayıtlı ilanların bir kısmının bayisi başka ilde, Otoplus'ta liste
 * adresi her ilan için "istanbul" yazıyordu). Çekiş, kayıtlı değer bilinmiyorsa ya da basit sözlükte farklıysa yazılır.
 */
export function detailLocationAndDriveUpdates(
  patch: Pick<DetailPatch, "city" | "address" | "drivetrain">,
  doc: { city?: string; address?: string; features?: { drivetrain?: string; filledFrom?: { drivetrain?: string | null } | null } }
): Record<string, string> {
  const set: Record<string, string> = {};
  if (patch.city) {
    if (patch.city !== doc.city) set.city = patch.city;
    const address = patch.address || "";
    if (address !== (doc.address || "")) set.address = address;
  }
  const stored = doc.features?.drivetrain;
  // Eşdeğer ilanlardan doldurulmuş çekiş de ilan sayfasının kendi değerine yer açar.
  const filled = Boolean(doc.features?.filledFrom?.drivetrain);
  if (patch.drivetrain && stored !== patch.drivetrain && (filled || isUnknownFeature(stored) || SIMPLE_DRIVETRAINS.has(String(stored)))) {
    set["features.drivetrain"] = patch.drivetrain;
  }
  return set;
}

/**
 * Mevcut kurumsal ilanlar için detay bilgisini arka planda tamamlar. Henüz hiç denenmemiş ilanlar önceliklidir; tek
 * fotoğraflı kalanlar 7 günde bir, okunmuş ilanlar DETAIL_REFRESH_DAYS günde bir yeniden okunur (açıklama, ekspertiz,
 * galeri ve konum kaynakta değişebiliyor).
 */
export async function runDetailBackfill(
  limit = 20,
  options: { source?: DetailSource; log?: (msg: string) => void; delayMs?: number; ids?: unknown[] } = {}
): Promise<BackfillResult> {
  const now = new Date();
  const retryBefore = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const failureRetryBefore = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const refreshBefore = new Date(now.getTime() - DETAIL_REFRESH_DAYS * 24 * 60 * 60 * 1000);
  const sources = options.source ? [options.source] : [...DETAIL_SOURCES];

  // ids verilirse (eksik detay taraması) sıra seçimi atlanır, yalnızca o ilanlar işlenir.
  const docs = await Car.find(
    options.ids
      ? { _id: { $in: options.ids }, sourceSite: { $in: sources }, status: "active", listingUrl: { $nin: ["", null] } }
      : {
          sourceSite: { $in: sources },
          status: "active",
          listingUrl: { $nin: ["", null] },
          $or: [
            { detailCheckedAt: { $exists: false }, detailCheckFailedAt: { $exists: false } },
            { detailCheckFailedAt: { $lt: failureRetryBefore } },
            // Okunamayan ilan ancak başarısızlık geri çekilmesiyle (24 saat, yukarıdaki satır) yeniden denenir; bu satır onu her turda
            // tekrar kuyruğa sokmasın (eskiden Otomerkezi'nin okunamayan 165 ilanı 5 dakikada bir sürekli dönüyordu).
            { "images.1": { $exists: false }, detailCheckedAt: { $lt: retryBefore }, detailCheckFailedAt: { $exists: false } },
            // Yenileme: okunmuş ilan DETAIL_REFRESH_DAYS gün sonra yeniden okunur (sıralamada hiç okunmamışlardan sonra gelir).
            { detailCheckedAt: { $lt: refreshBefore }, detailCheckFailedAt: { $exists: false } },
          ],
        }
  )
    .sort({ detailCheckFailedAt: 1, detailCheckedAt: 1, createdAt: -1 })
    .limit(limit)
    .select(
      "_id sourceSite listingUrl externalId title model images description damageParts paintChange damageFlag city address features detailCheckedAt detailCheckFailedAt"
    )
    .lean<
      Array<{
        _id: unknown;
        sourceSite: string;
        listingUrl: string;
        detailCheckedAt?: Date;
        detailCheckFailedAt?: Date;
        images?: string[];
        description?: string;
        damageParts?: { name: string; state: string }[];
        paintChange?: string;
        damageFlag?: boolean;
        city?: string;
        address?: string;
        externalId?: string;
        title?: string;
        model?: string;
        features?: {
          color?: string;
          bodyType?: string;
          fuelType?: string;
          transmission?: string;
          engineSize?: number;
          horsepower?: number;
          avgFuelConsumption?: string;
          drivetrain?: string;
          horsepowerRange?: number[];
          engineSizeRaw?: number;
          filledFrom?: FilledFrom | null;
        };
      }>
    >();

  const result: BackfillResult = { checked: 0, enriched: 0, imagesAdded: 0, gone: 0, archived: 0, failed: 0 };
  const perSource = new Map<string, { checked: number; alive: number; gone: Array<{ id: unknown; reason: string }>; incomplete: unknown[] }>();
  for (const doc of docs) {
    result.checked++;
    let outcome: DetailOutcome;
    try {
      outcome = await fetchDetail(doc.sourceSite, doc.listingUrl, doc.externalId, doc.title);
    } catch (err) {
      outcome = { kind: "failed", reason: err instanceof Error ? err.message : "istek hatası" };
    }
    const stats = perSource.get(doc.sourceSite) || { checked: 0, alive: 0, gone: [], incomplete: [] };
    stats.checked++;
    if (outcome.kind === "ok") stats.alive++;
    if (outcome.kind === "gone") stats.gone.push({ id: doc._id, reason: outcome.reason });
    perSource.set(doc.sourceSite, stats);

    const patch = outcome.kind === "ok" ? outcome.patch : null;
    const set: Record<string, unknown> = {};
    const unset: Record<string, 1> = {};
    if (outcome.kind === "ok") {
      set.detailCheckedAt = now;
      unset.detailCheckFailedAt = 1;
    } else {
      set.detailCheckFailedAt = now;
    }
    const verified: string[] = [];
    if (patch) {
      const f = doc.features || {};
      const currentCount = doc.images?.length ?? 0;
      if (patch.images && patch.images.length > currentCount) {
        set.images = patch.images;
        set.imageUrl = patch.images[0];
        result.imagesAdded += patch.images.length - currentCount;
      }
      if (shouldReplaceDetailDescription(doc.description, patch.description)) set.description = patch.description;
      const detailFeatures = detailFeatureValues(patch);
      for (const [key, value] of Object.entries(knownFeatureUpdates(detailFeatures, f))) set[`features.${key}`] = value;
      for (const key of Object.keys(detailFeatures)) if (!isUnknownFeature(detailFeatures[key])) verified.push(key);
      // Boş ya da eşdeğerlerden doldurulmuş alana ilan sayfasının gerçek değeri yazılır ve doldurma işareti silinir
      // (motor hacmi sürüm adına göre kanonikleşir; bkz. lib/spec-fill.ts).
      const specs = mergeSourceSpecs(
        f,
        {
          engineSize: patch.engineSize && (!f.engineSize || f.filledFrom?.engineSize) ? patch.engineSize : undefined,
          horsepower: patch.horsepower && (!f.horsepower || f.filledFrom?.horsepower) ? patch.horsepower : undefined,
        },
        { title: doc.title, model: doc.model, sourceSite: doc.sourceSite }
      );
      Object.assign(set, specs.set);
      for (const path of specs.unset) unset[path] = 1;
      if (patch.avgFuelConsumption && !f.avgFuelConsumption) {
        set["features.avgFuelConsumption"] = patch.avgFuelConsumption;
        set["features.avgFuelConsumptionSource"] = "listing";
      }
      if (patch.damageParts?.length && patch.damageParts.length >= (doc.damageParts?.length ?? 0)) set.damageParts = patch.damageParts;
      if (patch.paintChange !== undefined) set.paintChange = patch.paintChange;
      if (patch.damageFlag !== undefined) set.damageFlag = patch.damageFlag;
      Object.assign(set, detailLocationAndDriveUpdates(patch, doc));
      if (set["features.drivetrain"] !== undefined && f.filledFrom?.drivetrain) unset["features.filledFrom.drivetrain"] = 1;
      // Adil değerin girdileri değiştiyse bir sonraki saatlik turda yeniden hesaplanır (açıklama değişikliğini model kancası
      // zaten yakalıyor; boya, hasar kaydı, motor hacmi ve beygir onun dışında kalıyordu).
      const fairInputsChanged =
        (set.paintChange !== undefined && set.paintChange !== doc.paintChange) ||
        (set.damageFlag !== undefined && Boolean(set.damageFlag) !== Boolean(doc.damageFlag)) ||
        set["features.engineSize"] !== undefined ||
        set["features.horsepower"] !== undefined;
      if (fairInputsChanged) unset["market.fairAt"] = 1;
      result.enriched++;
    } else if (outcome.kind === "gone") {
      result.gone++;
    } else {
      result.failed++;
    }

    // Daha önce de okunmuş (ilk deneme sayılmaz) ve galerisi bu okumadan sonra da tek fotoğraf kalan
    // ilan "eksik" sayılır; arşive alma aşağıda, parti ölçeğindeki güvenlik freninden sonra yapılır.
    const finalImages = (set.images as string[] | undefined) ?? doc.images;
    if (doc.detailCheckedAt && outcome.kind === "ok" && lacksGallery(doc.sourceSite, finalImages)) {
      stats.incomplete.push(doc._id);
    }

    // updatedAt'e dokunulmaz: detay tamamlamak ilanın "son değişikliği" değildir.
    await Car.updateOne(
      { _id: doc._id },
      { $set: set, $unset: unset, ...(verified.length ? { $addToSet: { verifiedFeatures: { $each: verified } } } : {}) },
      { timestamps: false }
    );
    await new Promise((r) => setTimeout(r, options.delayMs ?? 700));
  }

  // Kaldırılmış sayfalar güçlü kanıttır; yine de partide yeterince canlı sayfa okunmadıysa
  // (site değişmiş/engel) arşivlenmez. Yanlışlıkla arşivlenen ilan, envanter senkronunda
  // görüldüğünde kendiliğinden geri açılır.
  const held: string[] = [];
  for (const [source, stats] of perSource) {
    // Sayfa hiç açılmıyorsa (engel/ağ sorunu) hepsini "eksik" saymamak için aynı fren: parti çoğunlukla
    // okunamıyorsa dokunulmaz.
    if (stats.incomplete.length > 0 && !breakerTripped(stats.checked, stats.incomplete.length, stats.alive)) {
      result.archived += await archiveListings(stats.incomplete as string[], incompleteReason(source), now);
    }
    if (stats.gone.length === 0) continue;
    if (breakerTripped(stats.checked, stats.gone.length, stats.alive)) {
      held.push(source);
      continue;
    }
    for (const g of stats.gone) {
      result.archived += await archiveListings([g.id as string], `${source}: ${g.reason}`, now);
    }
  }

  if (result.checked > 0) {
    const goneText =
      result.gone > 0
        ? `, ${result.gone} satılmış/kaldırılmış (${result.archived} arşive taşındı${held.length ? `; güvenlik freni: ${held.join(", ")}` : ""})`
        : "";
    options.log?.(
      `🖼️ [DETAY] ${result.checked} ilan kontrol edildi: ${result.enriched} zenginleştirildi (+${result.imagesAdded} fotoğraf)${goneText}, ${result.failed} okunamadı.`
    );
  }
  return result;
}
