import { formatPriceRange, type PriceRange } from "@/lib/price-interval";

/**
 * Ölçülmüş olası fiyat aralığı (bkz. lib/price-interval.ts): dar bant benzer ilanların yarısını, geniş bant beşte dördünü kapsar.
 * Emsal azaldıkça ya da benzer ilanların fiyatları dağıldıkça bantlar genişler. Kanca kullanmaz: ilan sayfasında (sunucu) ve tahmin
 * formunda (istemci) aynı bileşen. Açıklama dokununca açılır (yerel <details>), üzerine gelince değil.
 */
export function PriceRangeBar({
  range,
  center,
  price,
  context = "ilan",
}: {
  range: PriceRange;
  /** Gösterilen adil değer / tahmin (bantların içinde işaretlenir). */
  center: number;
  /** İlan fiyatı (ilan sayfasında); verilirse çubukta işaretlenir ve konumu yazılır. */
  price?: number;
  context?: "ilan" | "form";
}) {
  const lo = Math.min(range.low80, price ?? range.low80);
  const hi = Math.max(range.high80, price ?? range.high80);
  const pad = (hi - lo) * 0.08 || hi * 0.05;
  const min = lo - pad;
  const span = hi + pad - min;
  const pos = (v: number) => `${Math.max(0, Math.min(100, ((v - min) / span) * 100))}%`;
  const width = (a: number, b: number) => `${Math.max(0, ((b - a) / span) * 100)}%`;

  const where =
    price === undefined
      ? null
      : price < range.low80
        ? "İlan fiyatı olası aralığın altında."
        : price < range.low50
          ? "İlan fiyatı olası aralığın alt kısmında."
          : price <= range.high50
            ? "İlan fiyatı en olası aralığın içinde."
            : price <= range.high80
              ? "İlan fiyatı olası aralığın üst kısmında."
              : "İlan fiyatı olası aralığın üstünde.";

  return (
    <div className="space-y-2.5 rounded-xl border border-[var(--border)] p-3">
      <p className="text-xs font-semibold text-[var(--muted)]">Olası fiyat aralığı</p>
      <div className="relative h-3 rounded-full bg-[color-mix(in_srgb,var(--muted)_14%,transparent)]" aria-hidden>
        <span
          className="absolute inset-y-0 rounded-full bg-[color-mix(in_srgb,var(--fair)_26%,transparent)]"
          style={{ left: pos(range.low80), width: width(range.low80, range.high80) }}
        />
        <span
          className="absolute inset-y-0 rounded-full bg-[color-mix(in_srgb,var(--fair)_62%,transparent)]"
          style={{ left: pos(range.low50), width: width(range.low50, range.high50) }}
        />
        <span className="absolute top-1/2 h-4 w-0.5 -translate-x-1/2 -translate-y-1/2 bg-[var(--fair)]" style={{ left: pos(center) }} />
        {price !== undefined && (
          <span
            className="absolute top-1/2 h-5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_2px_rgba(0,0,0,0.4)]"
            style={{ left: pos(price) }}
          />
        )}
      </div>
      <dl className="space-y-1.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <dt className="num text-sm font-semibold">{formatPriceRange(range.low50, range.high50)}</dt>
          <dd className="text-xs text-[var(--muted)]">her 2 benzer ilandan 1&apos;i bu aralıkta</dd>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <dt className="num text-sm">{formatPriceRange(range.low80, range.high80)}</dt>
          <dd className="text-xs text-[var(--muted)]">her 5 benzer ilandan 4&apos;ü bu aralıkta</dd>
        </div>
      </dl>
      {where && <p className="text-xs text-[var(--muted)]">{where}{price !== undefined && " Beyaz çizgi ilan fiyatı, mavi çizgi adil değer."}</p>}
      <details className="group">
        <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 text-xs font-semibold text-[var(--accent)] [&::-webkit-details-marker]:hidden">
          <span aria-hidden className="grid h-5 w-5 place-items-center rounded-full border border-current text-[0.7rem] font-bold">
            i
          </span>
          Aralık nasıl hesaplanıyor?
        </summary>
        <p className="mt-2 text-xs leading-relaxed text-[var(--muted)]">
          Aralık, geçmiş ilanlarla yapılan testte ölçüldü: bu kadar emsali olan ve benzer ilanlarının fiyatları bu kadar tutarlı
          araçlarda ilan fiyatlarının yarısı dar aralıkta, beşte dördü geniş aralıkta kaldı. Emsal azaldıkça, araç yaşlandıkça ya da
          benzer ilanların fiyatları dağıldıkça aralık genişler.
          {context === "form" && " Paket ve parça şeması girilirse tahmin ve aralık daha isabetli olur."} Aralık ilan (istek)
          fiyatlarına göredir; pazarlıkla satış fiyatı farklı olabilir.
        </p>
      </details>
    </div>
  );
}
