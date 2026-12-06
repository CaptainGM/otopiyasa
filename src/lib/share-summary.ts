import { parseDamageReport } from "@/lib/damage-report";
import { effectivePaintChange, heavyDamageRecord, TRAMER_FLAG_SOURCES } from "@/lib/damage-effective";
import { marketPosition } from "@/lib/market-position";
import { PENDING_FEATURE_LABEL } from "@/lib/scraper/feature-merge";
import type { DescDamageRecord } from "@/types";

/**
 * PAYLAŞIM ÖZETİ: WhatsApp ya da başka bir uygulamayla paylaşılan mesaj yalnızca başlık + bağlantı değil, aracın temel bilgilerini
 * de taşır (fiyat ve piyasa konumu, km, yakıt, vites, şehir, boya/değişen ve tramer). Alan, bağlantıyı açmadan aracı görür.
 * Satıcı adı ve telefonu gibi kişisel bilgi yazılmaz. Bilinmeyen alan satıra hiç girmez (tahmin yazılmaz).
 */
export interface ShareSummaryInput {
  title: string;
  year?: number | null;
  price: number;
  mileage?: number | null;
  city?: string | null;
  sourceSite?: string | null;
  damageFlag?: boolean | null;
  paintChange?: string | null;
  descDamage?: DescDamageRecord | null;
  features?: { fuelType?: string | null; transmission?: string | null } | null;
  fair?: number | null;
  fairN?: number | null;
}

const fmt = (n: number) => new Intl.NumberFormat("tr-TR").format(Math.round(n));
const known = (v?: string | null) => Boolean(v && v.trim() && v !== "Bilinmiyor" && v !== PENDING_FEATURE_LABEL && v !== "Belirtilmemiş");

function damageLine(car: ShareSummaryInput): string | null {
  const parts: string[] = [];
  if (heavyDamageRecord(car)) {
    parts.push(car.sourceSite === "user" ? "Hasar kaydı var (tramer ya da ağır hasar)" : "Ağır hasar kaydı var");
  } else {
    const report = parseDamageReport(effectivePaintChange(car).paintChange);
    if (report.allOriginal) parts.push("Boya/değişen yok");
    else if (!report.unknown && report.level === "heavy" && report.affected === 0) parts.push("Tamamı boyalı");
    else if (report.affected > 0) {
      const counts: string[] = [];
      if (report.changed) counts.push(`${report.changed} değişen`);
      if (report.painted) counts.push(`${report.painted} boyalı`);
      if (report.localPainted) counts.push(`${report.localPainted} lokal boyalı`);
      parts.push(counts.join(", "));
    } else if (!report.unknown) parts.push("Boyalı/değişen parça var");

    const tramer = car.descDamage?.tramer;
    if (Boolean(car.damageFlag) && TRAMER_FLAG_SOURCES.has(car.sourceSite ?? "")) parts.push("tramer kaydı var");
    else if (typeof tramer === "number" && tramer > 0) parts.push(`tramer ${fmt(tramer)} TL`);
    else if (tramer === 0) parts.push("tramer yok (ilan açıklaması)");
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** Bağlantısız özet metni (satır satır). Paylaşımda bağlantı ayrıca eklenir. */
export function buildShareSummary(car: ShareSummaryInput): string {
  const lines: string[] = [`🚗 ${car.title.trim()}`];

  const position = marketPosition(car.price, car.fair, car.fairN);
  const priceLine = `💰 ${fmt(car.price)} TL`;
  if (position && position.band !== "invalid" && car.fair) {
    const label = position.label.charAt(0).toLocaleLowerCase("tr-TR") + position.label.slice(1);
    lines.push(`${priceLine} · ${label} (adil değer ~${fmt(car.fair)} TL, ${car.fairN} emsal)`);
  } else {
    lines.push(priceLine);
  }

  const specs = [
    car.year ? `${car.year} model` : null,
    car.mileage && car.mileage > 0 ? `${fmt(car.mileage)} km` : null,
    known(car.features?.fuelType) ? car.features!.fuelType! : null,
    known(car.features?.transmission) ? car.features!.transmission! : null,
  ].filter(Boolean);
  if (specs.length > 0) lines.push(`🛣️ ${specs.join(" · ")}`);
  if (known(car.city)) lines.push(`📍 ${car.city}`);
  const damage = damageLine(car);
  if (damage) lines.push(`🛠️ ${damage}`);
  return lines.join("\n");
}

/** Bağlantı dahil tek metin (uygulama paylaşımı, WhatsApp bağlantısı). */
export function shareTextWithUrl(summary: string, url: string): string {
  return `${summary}\n🔗 ${url}`;
}
