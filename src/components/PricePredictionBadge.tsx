import { formatPrice } from "@/lib/utils";
import { PricePrediction } from "@/lib/price-prediction";
import { SUSPICIOUS_DISCOUNT } from "@/lib/deals";
import { FAIR_BAND_PCT } from "@/lib/market-position";
import type { PriceRange } from "@/lib/price-interval";
import { Icon } from "@/components/Icon";
import { PriceRangeBar } from "@/components/PriceRangeBar";

const METHOD_LABELS: Record<PricePrediction["method"], string> = {
  segment: "Aynı marka/model segmenti",
  "brand+model": "Marka regresyonu + model düzeltmesi",
  brand: "Marka geneli regresyonu",
  global: "Tüm piyasa genel havuzu",
  average: "Genel piyasa ortalaması",
};

type Band = "suspicious" | "cheap" | "fair" | "pricey";

const BAND_STYLE: Record<Band, { text: string; chip: string }> = {
  suspicious: { text: "text-[var(--danger)]", chip: "!border-[var(--danger)] !bg-[var(--danger)] !text-white" },
  cheap: { text: "text-[var(--cheap)]", chip: "!border-[var(--cheap)] !bg-[color-mix(in_srgb,var(--cheap)_14%,transparent)] !text-[var(--cheap)]" },
  fair: { text: "text-[var(--fair)]", chip: "!border-[var(--fair)] !bg-[color-mix(in_srgb,var(--fair)_14%,transparent)] !text-[var(--fair)]" },
  pricey: { text: "text-[var(--pricey)]", chip: "!border-[var(--pricey)] !bg-[color-mix(in_srgb,var(--pricey)_14%,transparent)] !text-[var(--pricey)]" },
};

/**
 * İlan sayfasındaki fiyat analizi: ilan fiyatı, aynı yıl/km/hasar durumundaki emsallerden hesaplanan adil değerle
 * karşılaştırılır (bkz. lib/price-prediction.ts). Bantlar kart göstergesiyle aynı: ±%6 adil, %30+ altı şüpheli.
 */
export function PricePredictionBadge({
  actualPrice,
  prediction,
  marketAvgPrice,
  marketListingCount,
  marketScope,
  marketFamilyLabel,
  marketBasisLabel,
  range,
}: {
  actualPrice: number;
  prediction: PricePrediction;
  /** Ölçülmüş olası fiyat aralığı (bkz. price-interval.ts); hesaplanamadıysa gösterilmez. */
  range?: PriceRange | null;
  marketAvgPrice?: number;
  marketListingCount?: number;
  marketScope?: "model" | "family";
  marketFamilyLabel?: string;
  /** Ortalamanın geldiği emsal kademesi (ör. "Aynı yıl, km, hasar, motor ve vites"). Verilirse eski ham ortalama metni yerine bu yazılır. */
  marketBasisLabel?: string;
}) {
  if (prediction.sampleSize < 3) {
    return null;
  }

  const diff = actualPrice - prediction.predictedPrice;
  const pct = prediction.predictedPrice ? Math.round((diff / prediction.predictedPrice) * 100) : 0;
  // Termometre ibresi: fiyatın adil değere oranı; %70 (çok ucuz) soldan, %130 (çok pahalı) sağdan.
  const thermoPos = prediction.predictedPrice
    ? Math.min(100, Math.max(0, ((actualPrice / prediction.predictedPrice - 0.7) / 0.6) * 100))
    : 50;


  let band: Band = "fair";
  let statusTag = "Piyasa değerinde";
  let analysisDesc =
    "İlan fiyatı, aracın model yılı, kilometresi ve hasar durumuna göre hesaplanan adil piyasa değeriyle uyumlu.";

  if (pct <= -Math.round(SUSPICIOUS_DISCOUNT * 100)) {
    band = "suspicious";
    statusTag = `Dikkat: piyasanın %${Math.abs(pct)} altında`;
    analysisDesc =
      "Bu fiyat benzer araçların çok altında. Bu kadar düşük fiyatlar çoğu zaman hatalı girilmiş ya da kapora/dolandırıcılık amaçlı ilanlardır: aracı görmeden ve ekspertiz yaptırmadan ödeme yapma, IBAN'a kapora gönderme.";
  } else if (pct <= -FAIR_BAND_PCT) {
    band = "cheap";
    statusTag = `Emsallerine göre %${Math.abs(pct)} hesaplı`;
    analysisDesc = `Bu araç, benzer kilometre ve hasar durumundaki emsallerine göre %${Math.abs(pct)} daha uygun fiyatlı.`;
  } else if (pct >= FAIR_BAND_PCT) {
    band = "pricey";
    statusTag = `Emsallerine göre %${pct} yüksek`;
    analysisDesc = `Bu araç, aynı kilometre ve hasar durumundaki piyasa beklentisinin %${pct} üzerinde fiyatlandırılmış.`;
  }

  const lowConfidence =
    (prediction.method === "brand" || prediction.method === "global") && (prediction.segmentSize ?? 0) < 3;
  const showSegment = !!marketAvgPrice && !!marketListingCount && marketListingCount >= 3;
  const style = BAND_STYLE[band];

  return (
    <section className="surface-2 space-y-4 p-4" aria-label="Fiyat analizi">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="eyebrow flex items-center gap-1.5">
            {/* Küçük termometre, fiyatın bandına göre renklenir (ucuz yeşil, adil mavi, pahalı mercan). */}
            <span className={style.text} aria-hidden>
              <Icon name="thermo" size={14} />
            </span>
            Fiyat analizi
          </p>
          <p className="mt-1 text-xs text-[var(--muted)]">
            {METHOD_LABELS[prediction.method]} · kayıtlı marka/model/yıl grubunda {prediction.sampleSize} aktif ilan
          </p>
          {prediction.comparables.length > 0 && (
            <p className="mt-1 text-[0.7rem] text-[var(--muted)]">
              {prediction.comparables.length} yakın ilan örneği kullanılıyor; alt donanım adları aynı grupta toplanmış olabilir.
            </p>
          )}
        </div>
        <span className={`badge !px-2.5 !py-1 !text-xs ${style.chip}`}>
          {band === "suspicious" && <Icon name="warning" size={13} />}
          {statusTag}
        </span>
      </div>

      <dl className={`grid gap-3 ${showSegment ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2"}`}>
        <div>
          <dt className="text-xs text-[var(--muted)]">Adil piyasa değeri</dt>
          <dd className="num mt-0.5 text-base font-semibold">{formatPrice(prediction.predictedPrice)}</dd>
          <dd className="text-[0.72rem] text-[var(--muted)]">km ve hasara göre</dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--muted)]">Fark</dt>
          <dd className={`num mt-0.5 text-base font-semibold ${style.text}`}>
            {diff > 0 ? "+" : ""}
            {formatPrice(diff)} ({pct > 0 ? "+" : pct < 0 ? "−" : ""}%{Math.abs(pct)})
          </dd>
          <dd className="text-[0.72rem] text-[var(--muted)]">
            {pct < 0 ? "değerinin altında" : pct > 0 ? "değerinin üstünde" : "tam değerinde"}
          </dd>
        </div>
        {showSegment ? (
          <div>
            <dt className="text-xs text-[var(--muted)]">{marketBasisLabel ? "Emsal medyanı" : "Ham ilan ortalaması"}</dt>
            <dd className="num mt-0.5 text-base font-semibold">{formatPrice(marketAvgPrice!)}</dd>
            <dd className="text-[0.72rem] text-[var(--muted)]">
              {marketBasisLabel
                ? `${marketBasisLabel}: ${marketListingCount} emsal ilan`
                : marketScope === "family" && marketFamilyLabel
                  ? `${marketFamilyLabel} ailesi, aynı yıl (tüm donanımlar): ${marketListingCount} aktif ilan`
                  : `Aynı marka/model/yıl: ${marketListingCount} aktif ilan`}
              {!marketBasisLabel && " · km ve donanım farkı gözetmez"}
            </dd>
          </div>
        ) : null}
      </dl>

      {range && <PriceRangeBar range={range} price={actualPrice} center={prediction.predictedPrice} />}

      <div className="space-y-1.5" aria-hidden>
        <div
          className="relative h-2.5 rounded-full"
          style={{ background: "linear-gradient(90deg, var(--cheap), var(--fair) 50%, var(--pricey))" }}
        >
          <span
            className="absolute top-1/2 h-4 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_2px_rgba(0,0,0,0.35)]"
            style={{ left: `${thermoPos}%` }}
          />
        </div>
        <div className="flex justify-between text-[0.7rem] font-semibold">
          <span style={{ color: "var(--cheap)" }}>Ucuz</span>
          <span style={{ color: "var(--fair)" }}>Adil</span>
          <span style={{ color: "var(--pricey)" }}>Pahalı</span>
        </div>
      </div>

      <p className={`border-t border-[var(--border)] pt-3 text-[0.82rem] leading-relaxed ${band === "suspicious" ? "text-[var(--danger)]" : "text-[var(--muted)]"}`}>{analysisDesc}</p>

      {lowConfidence && (
        <p className="flex gap-2 rounded-lg border border-[var(--border-strong)] p-2.5 text-xs leading-relaxed text-[var(--muted)]">
          <Icon name="warning" size={14} className="mt-0.5 shrink-0 text-[var(--accent)]" />
          <span>
            Bu model segmentinde piyasada sınırlı sayıda ({prediction.segmentSize} ilan) veri bulunduğu için aralık geniş
            olabilir.
            {prediction.comparableRange &&
              ` Bulunan ilanlar: ${formatPrice(prediction.comparableRange.min)} – ${formatPrice(prediction.comparableRange.max)}.`}
          </span>
        </p>
      )}
    </section>
  );
}
