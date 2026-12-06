import { parseDamageReport } from "@/lib/damage-report";
import { effectiveDamageParts, effectivePaintChange, heavyDamageRecord, TRAMER_FLAG_SOURCES } from "@/lib/damage-effective";
import type { DescDamageRecord } from "@/types";

/**
 * "SATICIYA / EKSPERDE MUTLAKA SOR" LİSTESİ
 *
 * İlanın kayıtlı alanlarından (boya/değişen özeti ve şeması, hasar kaydı, açıklamadaki tramer tutarı, km, yakıt, vites, satıcı
 * türü, adil değere göre fiyat) üretilir. Her maddenin "neden" satırı onu tetikleyen veriyi söyler; hiçbir kural tetiklenmezse
 * liste boştur. Herkese aynı genel soruları sormuyoruz (eski "5 altın soru" her araçta aynıydı): soru ancak ilandaki bir bilgi onu
 * gerektiriyorsa çıkar.
 *
 * Kapsam (6 Ara 2026, 52.512 yayındaki ilan): açıklamada tramer tutarı yalnız Arabam ilanlarında var (5.953 tutar, 14.991 "tramer
 * yok"); LPG'li 7.453, elektrikli 1.488, hibrit 3.846; adil değerin %20+ altında 3.222 ilan; yaşına göre yılda 5 bin km'den az
 * 1.507 ilan; Arabam şemasında tavanı boyalı 1.807, tavanı değişmiş 19, motor kaputu değişmiş 2.654 ilan.
 */

export type ChecklistAudience = "satici" | "eksper" | "kendin";

export interface ChecklistItem {
  /** Kalıcı anahtar (React key, test). */
  id: string;
  who: ChecklistAudience;
  text: string;
  /** Maddeyi tetikleyen ilan bilgisi. */
  why: string;
}

export interface ChecklistInput {
  year?: number | null;
  mileage?: number | null;
  price?: number | null;
  sourceSite?: string | null;
  sellerType?: string | null;
  damageFlag?: boolean | null;
  paintChange?: string | null;
  damageParts?: { name?: string | null; state?: string | null }[] | null;
  descDamage?: DescDamageRecord | null;
  /** İlan açıklaması: kaynağın parça şeması boşsa (eski kayıtlar) parça adları buradan okunur. */
  description?: string | null;
  features?: { fuelType?: string | null; transmission?: string | null } | null;
  /** Adil piyasa değeri ve emsal sayısı (kayıtlı ya da anlık). */
  fair?: number | null;
  fairN?: number | null;
}

export interface ChecklistOptions {
  /** "listing": derlenen ya da üye ilanı; "form": fiyat tahmini formundaki beyan. */
  context?: "listing" | "form";
  /** Yaş hesabı için (test). */
  now?: Date;
  /** En çok kaç madde (öncelik sırasıyla). */
  max?: number;
}

/** Kendi ekspertizini ve garantisini veren kurumsal kaynaklar. */
const CORPORATE_SOURCES: ReadonlySet<string> = new Set(["otokoc", "vavacars", "carvak", "otomerkezi", "dod", "otoplus"]);
const AUTOMATIC_RE = /otomatik|tiptronik|multitronic|cvt|dsg|edc/;
const DISCOUNT_ALERT = 0.2;
const LOW_KM_PER_YEAR = 5000;
const HEAVY_USE_KM_PER_YEAR = 35000;
const HIGH_KM = 200000;
const GEARBOX_SERVICE_KM = 120000;

const fmt = (n: number) => new Intl.NumberFormat("tr-TR").format(Math.round(n));
const lower = (s?: string | null) => (s || "").toLocaleLowerCase("tr-TR");

/** "Motor Kaputu: Değişmiş" gibi bozuk kayıtlarda ad ile durum birlikte yazılmış. */
function partOf(p: { name?: string | null; state?: string | null }): { name: string; state: string } {
  const raw = (p.name || "").trim();
  const idx = raw.indexOf(":");
  if (idx > 0) return { name: raw.slice(0, idx).trim(), state: (p.state || raw.slice(idx + 1)).trim() };
  return { name: raw, state: (p.state || "").trim() };
}

function joinTr(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} ve ${names[names.length - 1]}`;
}

export function buildBuyerChecklist(car: ChecklistInput, options: ChecklistOptions = {}): ChecklistItem[] {
  const context = options.context ?? "listing";
  const form = context === "form";
  const items: Array<ChecklistItem & { priority: number }> = [];
  const add = (priority: number, item: ChecklistItem) => {
    if (!items.some((i) => i.id === item.id)) items.push({ ...item, priority });
  };

  const source = car.sourceSite || "";
  const heavy = heavyDamageRecord(car);
  const corporate = CORPORATE_SOURCES.has(source) || /kurumsal|yetkili bayi/.test(lower(car.sellerType));
  const effective = effectivePaintChange({ paintChange: car.paintChange, descDamage: car.descDamage });
  const report = parseDamageReport(effective.paintChange);
  const tramer = typeof car.descDamage?.tramer === "number" ? car.descDamage.tramer : undefined;
  const declared = form ? "beyan edilenden" : "ilanda yazandan";
  const damageWhy = form
    ? report.allOriginal
      ? "Hatasız / boyasız beyan edildi."
      : "Boyalı / değişen parça beyan edildi."
    : `${effective.fromDescription ? "Açıklamada" : "İlanda"}: ${effective.paintChange}`;

  // Şemadaki parçalar yalnızca kaynak şeması kullanılıyorsa (açıklama kazandıysa şema boş ya da işaretlenmemiş demektir). Kaynak
  // şeması hiç işaretlenmemişse (eski kayıtlarda parça şeması okunmamıştı: 6 Ara 2026'da boya/değişen bildiren ilanların %30,8'i)
  // parça adları açıklamadan okunur ("sol ön çamurluk boyalı, kaput değişen"); gerekçede "Açıklamada" yazar.
  const { parts, fromDescription: partsFromDescription } = effectiveDamageParts(car);
  const partsWhere = partsFromDescription ? "Açıklamada" : "Hasar şemasında";
  const changedNames = parts.filter((p) => p.state === "Değişmiş").map((p) => p.name);
  const paintedNames = parts.filter((p) => p.state === "Boyanmış" || p.state === "Lokal Boyanmış").map((p) => p.name);
  const roof = parts.find((p) => /^tavan$/i.test(p.name) && p.state !== "Orijinal" && p.state !== "Belirtilmemiş" && p.state);
  const hood = parts.find((p) => /kaput/i.test(p.name) && !/arka/i.test(p.name) && p.state === "Değişmiş");

  // 1) Ağır hasar kaydı (Arabam "Ağır Hasarlı", üye beyanı). Kurumsal kaynaklarda damageFlag her tramer kaydıdır, ağır hasar değildir.
  if (heavy) {
    // Üye ilanı formunda tek seçenek "hasar kaydı var (tramer veya ağır hasar)": hangisi olduğu sorulmalı.
    const memberListing = !form && source === "user";
    const why = form ? "Ağır hasar kaydı beyan edildi." : memberListing ? "Satıcı hasar kaydı (tramer ya da ağır hasar) beyan etmiş." : "İlanda ağır hasar kaydı var.";
    add(100, {
      id: "agir-hasar-neden",
      who: "satici",
      text: memberListing
        ? "Hasar kaydı ağır hasar mı, yalnızca tramer mi? Nedeni ne (kaza, sel, yangın), onarım faturaları var mı?"
        : "Ağır hasar kaydının nedeni ne (kaza, sel, yangın)? Onarım faturalarını ve onarım öncesi fotoğrafları iste.",
      why,
    });
    add(99, {
      id: "agir-hasar-eksper",
      who: "eksper",
      text: "Şasi ölçümü, hava yastıkları ve podye/direk kontrolünü mutlaka yaptır.",
      why,
    });
  }

  // 2) Fiyat adil değerin çok altında: dolandırıcılık ve gizli sorun riski.
  if (!form && car.fair && car.fair > 0 && (car.fairN ?? 0) >= 3 && car.price && car.price > 0) {
    const disc = (car.fair - car.price) / car.fair;
    if (disc >= DISCOUNT_ALERT) {
      add(95, {
        id: "fiyat-dusuk",
        who: "satici",
        text: `Fiyat benzer ilanlardan yaklaşık %${Math.round(disc * 100)} düşük: neden bu kadar ucuz (hasar, borç/rehin, acil satış)? Aracı görmeden kapora ya da ön ödeme gönderme.`,
        why: `Adil piyasa değeri ${fmt(car.fair)} TL (${car.fairN} emsal).`,
      });
    }
  }

  // 3) "Tamamı orijinal" görünüp tramer tutarı olan ilan: çelişkinin nedeni sorulmalı.
  if (!heavy && report.allOriginal && tramer && tramer > 0) {
    add(90, {
      id: "orijinal-tramer",
      who: "satici",
      text: `Araç "tamamı orijinal" görünüyor ama ${fmt(tramer)} TL hasar kaydı var: kayıt neden oluştu? Boyasız göçük düzeltme, cam ya da far değişimi de kayıt oluşturabilir.`,
      why: `İlanda: tamamı orijinal; açıklamada tramer ${fmt(tramer)} TL.`,
    });
  }

  // 4) Tavan ve motor kaputu: şemada işaretliyse yapısal kontrol.
  if (roof) {
    const changed = roof.state === "Değişmiş";
    add(88, {
      id: "tavan",
      who: "eksper",
      text: `Tavan ${changed ? "değişmiş" : roof.state === "Lokal Boyanmış" ? "lokal boyalı" : "boyalı"}: direklerde (A, B, C) işlem olup olmadığına baktır. Tavan işlemi dolu hasarından da ciddi bir kazadan da kalmış olabilir; nedenini satıcıya ayrıca sor.`,
      why: `${partsWhere} tavan: ${roof.state.toLocaleLowerCase("tr-TR")}.`,
    });
  }
  if (hood) {
    add(85, {
      id: "kaput-degisen",
      who: "eksper",
      text: "Motor kaputu değişmiş: önden darbe izi olup olmadığını; ön panel, podye ve şasi uçlarında kontrol ettir.",
      why: `${partsWhere} motor kaputu: değişmiş.`,
    });
  }

  // 5) Değişen parça.
  if (report.changed > 0) {
    // Açıklamadan okunan adlar, ilandaki adetten fazlaysa (açıklama başka bir şey anlatıyor olabilir) yazılmaz.
    const names =
      changedNames.length > 0 && changedNames.length <= 4 && (!partsFromDescription || changedNames.length <= report.changed) ? changedNames : [];
    const subject = names.length > 0 ? `Değişen ${names.length > 1 ? "parçalar" : "parça"} (${joinTr(names)})` : report.changed > 1 ? `Değişen ${report.changed} parça` : "Değişen parça";
    add(80, {
      id: "degisen-neden",
      who: "satici",
      text: `${subject} neden değişti? Takılan parça orijinal mi, çıkma ya da yan sanayi mi?`,
      why: damageWhy,
    });
    add(79, {
      id: "degisen-eksper",
      who: "eksper",
      text: "Değişen parçaların bağlantı noktalarında (şasi uçları, podye, direkler) kaynak ya da düzeltme izi olup olmadığına baktır.",
      why: damageWhy,
    });
  }

  // 6) Boya.
  const fullyPainted = !report.unknown && report.level === "heavy" && report.affected === 0;
  if (fullyPainted) {
    add(75, {
      id: "komple-boya",
      who: "satici",
      text: "Araç neden komple boyandı (renk değişimi, dolu, kaza)? Ruhsattaki renk aracın şimdiki rengiyle aynı mı?",
      why: damageWhy,
    });
  } else if (report.painted + report.localPainted > 0) {
    const paintedCount = report.painted + report.localPainted;
    const names =
      paintedNames.length > 0 && paintedNames.length <= 4 && (!partsFromDescription || paintedNames.length <= paintedCount) ? paintedNames : [];
    add(70, {
      id: "boya-neden",
      who: "satici",
      text:
        names.length > 0
          ? `Boyalı ${names.length > 1 ? "parçalar" : "parça"} (${joinTr(names)}) ne için boyandı: çizik ya da sürtme mi, kaza mı?`
          : "Boyalar ne için yapıldı: çizik ya da sürtme mi, kaza mı?",
      why: damageWhy,
    });
  }
  if (fullyPainted || report.affected > 0) {
    add(69, {
      id: "boya-olcum",
      who: "eksper",
      text: `Tüm parçalarda boya kalınlığını ölçtür; ${declared} fazla boyalı ya da değişen parça çıkarsa fiyatı yeniden konuş.`,
      why: damageWhy,
    });
  }

  // Adetsiz "boyalı/değişen var" beyanı (tahmin formu, üye ilanı formu): adet ve parça bilinmiyor, bilinmiyor da değil.
  if (!heavy && !report.unknown && !report.allOriginal && report.affected === 0 && !fullyPainted) {
    add(70, {
      id: "boya-neden",
      who: "satici",
      text: "Hangi parçalar boyalı ya da değişen, ne için yapıldı: çizik ya da sürtme mi, kaza mı?",
      why: damageWhy,
    });
    add(69, {
      id: "boya-olcum",
      who: "eksper",
      text: "Tüm parçalarda boya kalınlığını ölçtür; değişen parçaların bağlantı noktalarına (şasi uçları, podye, direkler) baktır.",
      why: damageWhy,
    });
  }

  // 7) Boya/değişen bilgisi hiç yok.
  if (!heavy && report.unknown && !form) {
    add(65, {
      id: "boya-bilgi-yok",
      who: "satici",
      text: "Hangi parçalar boyalı ya da değişen? Tek tek sor; ekspertiz raporu varsa iste.",
      why: "İlanda boya/değişen bilgisi yok.",
    });
    add(64, {
      id: "boya-olcum",
      who: "eksper",
      text: "Tüm parçalarda boya kalınlığını ölçtür.",
      why: "İlanda boya/değişen bilgisi yok.",
    });
  }

  // 8) Hasar kaydı (tramer).
  if (!heavy) {
    const corporateFlag = Boolean(car.damageFlag) && TRAMER_FLAG_SOURCES.has(source);
    if (tramer && tramer > 0 && !report.allOriginal) {
      add(60, {
        id: "tramer-detay",
        who: "satici",
        text: `${fmt(tramer)} TL hasar kaydı hangi parçalar için, tek kazada mı oluştu?`,
        why: `Açıklamada: tramer ${fmt(tramer)} TL.`,
      });
    } else if (corporateFlag) {
      add(60, {
        id: "tramer-detay",
        who: "satici",
        text: "Hasar kaydının (tramer) tutarı ne, hangi parçalar için oluştu?",
        why: "İlanda hasar kaydı (tramer) olduğu belirtiliyor.",
      });
    } else if (tramer === undefined && !corporate && !form) {
      add(55, {
        id: "tramer-sor",
        who: "satici",
        text: "Hasar kaydı (tramer) var mı, varsa tutarı ne?",
        why: "İlanda tramer bilgisi yok.",
      });
    }
    if (!corporate && (!form || report.allOriginal)) {
      const query = "Plaka ya da şasi numarasıyla hasar kaydı (tramer) sorgula";
      add(50, {
        id: "tramer-sorgu",
        who: "kendin",
        text: form
          ? `${query}; hatasız denen araçta kayıt çıkarsa nedenini sor.`
          : tramer === 0
            ? `${query}; "tramer yok" bilgisini doğrula.`
            : `${query}; tutarı ve tarihleri satıcının söyledikleriyle karşılaştır.`,
        why: form ? "Hatasız / boyasız beyan edildi." : tramer === 0 ? "Açıklamada: tramer yok." : tramer && tramer > 0 ? `Açıklamada: tramer ${fmt(tramer)} TL.` : "İlanda tramer bilgisi yok.",
      });
    }
  }

  // 9) Kilometre.
  const nowYear = (options.now ?? new Date()).getFullYear();
  const mileage = car.mileage ?? 0;
  const year = car.year ?? 0;
  if (mileage > 0 && year > 1950 && year <= nowYear + 1) {
    const age = Math.max(1, nowYear - year);
    const perYear = mileage / age;
    const kmWhy = `${form ? "Girilen" : "İlanda"}: ${year} model, ${fmt(mileage)} km.`;
    if (age >= 4 && perYear < LOW_KM_PER_YEAR) {
      add(58, {
        id: "km-dusuk",
        who: "satici",
        text: `Yaşına göre km düşük (yılda ~${fmt(perYear)} km): servis kayıtlarını ve eski muayene raporlarını iste, km'yi onlarla karşılaştır.`,
        why: kmWhy,
      });
    }
    if (age >= 2 && perYear >= HEAVY_USE_KM_PER_YEAR) {
      add(45, {
        id: "km-yogun",
        who: "satici",
        text: `Yılda ~${fmt(perYear)} km kullanılmış: filo, kiralık ya da ticari kullanım geçmişi var mı? Kaçıncı sahibi?`,
        why: kmWhy,
      });
    }
    if (mileage >= HIGH_KM) {
      add(44, {
        id: "km-yuksek",
        who: "satici",
        text: "Büyük bakımlar (triger kayışı/zinciri, debriyaj ya da şanzıman yağı, amortisörler) en son ne zaman yapıldı, faturası var mı?",
        why: kmWhy,
      });
      add(43, {
        id: "km-yuksek-eksper",
        who: "eksper",
        text: "Motor ve şanzımanı test ettir: kompresyon, yağ kaçağı, vites geçişleri.",
        why: kmWhy,
      });
    } else if (mileage >= GEARBOX_SERVICE_KM && AUTOMATIC_RE.test(lower(car.features?.transmission))) {
      add(41, {
        id: "sanziman-bakim",
        who: "satici",
        text: "Şanzıman bakımı (yağ değişimi) en son ne zaman yapıldı, faturası var mı?",
        why: `${form ? "Girilen" : "İlanda"}: ${car.features?.transmission} vites, ${fmt(mileage)} km.`,
      });
    }
  }

  // 10) Yakıt.
  const fuel = lower(car.features?.fuelType);
  if (fuel.includes("lpg")) {
    add(52, {
      id: "lpg",
      who: "satici",
      text: "LPG ruhsata işli mi? Montaj belgesi var mı, tankın üretim tarihi ne (tankların kullanım süresi sınırlıdır)?",
      why: `Yakıt: ${car.features?.fuelType}.`,
    });
  } else if (fuel.includes("elektrik")) {
    add(52, {
      id: "ev-batarya",
      who: "satici",
      text: "Batarya sağlık (SOH) raporu var mı? Batarya garantisi kaç yıl ya da km daha geçerli?",
      why: `Yakıt: ${car.features?.fuelType}.`,
    });
  } else if (fuel.includes("hibrit")) {
    add(42, {
      id: "hibrit-batarya",
      who: "satici",
      text: "Hibrit batarya garantisi devam ediyor mu? Hibrit sistemin bakımları yetkili serviste mi yapıldı?",
      why: `Yakıt: ${car.features?.fuelType}.`,
    });
  }

  // 11) Kurumsal satıcı: kendi ekspertizi ve garantisi.
  if (corporate && !form) {
    add(30, {
      id: "kurumsal-ekspertiz",
      who: "satici",
      text: "Satıcının ekspertiz raporunu ve verdiği garantinin kapsamını (süre; motor ve şanzıman dahil mi) yazılı iste.",
      why: "Kurumsal satıcı ilanı.",
    });
  }

  // 12) "Tamamı orijinal" beyanı.
  if (!heavy && report.allOriginal) {
    add(40, {
      id: "orijinal-dogrula",
      who: "eksper",
      text: form ? "\"Hatasız\" beyanını boya kalınlığı ölçümüyle doğrulat." : "\"Tamamı orijinal\" bilgisini boya kalınlığı ölçümüyle doğrulat.",
      why: damageWhy,
    });
  }

  return items
    .sort((a, b) => b.priority - a.priority)
    .slice(0, options.max ?? 7)
    .map((it) => ({ id: it.id, who: it.who, text: it.text, why: it.why }));
}

/**
 * Tahmin formundaki beyandan liste girdisi: durum, parça şeması (işaretlenen parçalar adıyla sorulur), vites ve yakıt.
 * Şema boşsa yalnızca durum seçimi kullanılır.
 */
export function formChecklistInput(input: {
  year: number;
  mileage: number;
  condition: "clean" | "painted" | "damaged";
  damageParts?: { name: string; state: string }[] | null;
  paintSummary?: string | null;
  features?: { fuelType?: string | null; transmission?: string | null } | null;
}): ChecklistInput {
  return {
    year: input.year,
    mileage: input.mileage,
    sourceSite: "user",
    damageFlag: input.condition === "damaged",
    paintChange: input.paintSummary
      ? input.paintSummary
      : input.condition === "painted"
      ? "Boyalı / değişen parça var"
      : input.condition === "clean"
      ? "Tamamı orjinal"
      : "",
    damageParts: input.damageParts ?? null,
    features: input.features ?? null,
  };
}
