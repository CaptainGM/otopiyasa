"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatNumber, formatPrice, trPercent } from "@/lib/utils";
import { automaticPremiumPct } from "@/lib/vehicle-attrs";

export interface MarketInsightData {
  priceBrackets: Array<{ label: string; count: number; avgPrice: number; sharePct: number }>;
  fuelStats: Array<{ fuel: string; count: number; avgPrice: number; sharePct: number }>;
  transmissionStats: Array<{ transmission: string; count: number; avgPrice: number; sharePct: number }>;
  bodyTypeStats: Array<{ bodyType: string; count: number; avgPrice: number; sharePct: number }>;
  topBrands: Array<{ brand: string; count: number; avgPrice: number }>;
  /** Her dağılımın hesaplandığı doğrulanmış ilan sayısı ve toplam aktif ilan (özellik başına ayrı). */
  featureBases?: Partial<Record<"fuelType" | "transmission" | "bodyType", FeatureBase>>;
  generatedAt?: string;
}

type FeatureBase = { trusted: number; total: number; minCoveragePct?: number; gated?: boolean };

interface MarketInsightsChartsProps {
  data: MarketInsightData;
}

const tooltipBox = {
  background: "var(--menu-bg)",
  border: "1px solid var(--border-strong)",
  borderRadius: 12,
  color: "var(--text)",
  padding: "10px 14px",
  boxShadow: "0 10px 25px -5px rgba(0, 0, 0, 0.5)",
};

const BRACKET_COLORS = ["#38bdf8", "#3b82f6", "#6366f1", "#8b5cf6", "#ec4899"];
const FUEL_COLORS = ["#10b981", "#3b82f6", "#f59e0b", "#06b6d4", "#a855f7"];
const BODY_COLORS = ["#f97316", "#3b82f6", "#10b981", "#8b5cf6", "#ec4899", "#64748b"];

/** Dağılımın kaç ilana dayandığı: doğrulanmamış (tahmini) ilanlar hesaba katılmaz. */
function FeatureBaseNote({ base }: { base?: FeatureBase }) {
  if (!base || base.total <= 0) return null;
  const pct = Math.round((base.trusted / base.total) * 100);
  if (base.gated) {
    return (
      <p className="mt-1 text-[11px] text-amber-300/80">
        Doğrulama sürüyor: aktif ilanlarda bu bilginin kaynaktan doğrulanma oranı %{pct}. Güvenilir dağılım için oranın
        %{base.minCoveragePct ?? 25}&apos;e ulaşması bekleniyor; o zamana kadar yanıltıcı olmaması için gösterilmiyor.
      </p>
    );
  }
  return (
    <p className="mt-1 text-[11px] text-amber-300/80">
      {formatNumber(base.trusted)} ilan üzerinden (kaynaktan doğrulanmış; aktif ilanlarda kapsam %{pct}). Doğrulama sürdükçe kapsam büyür.
    </p>
  );
}

export function MarketInsightsCharts({ data }: MarketInsightsChartsProps) {
  const autoPremium = automaticPremiumPct(data.transmissionStats.map((t) => ({ label: t.transmission, avgPrice: t.avgPrice })));
  // Rozet ve en pahalı/en ucuz marka veriden hesaplanır (eskiden "%80" ve "Audi"/"Fiat" sabit yazılıydı).
  const knownBrackets = data.priceBrackets.filter((b) => b.label !== "Diğer");
  const bracketTotal = knownBrackets.reduce((sum, b) => sum + b.count, 0);
  const under2mCount = knownBrackets.filter((b) => !/^(2M|4M)/.test(b.label)).reduce((sum, b) => sum + b.count, 0);
  const under2mPct = bracketTotal > 0 ? Math.round((under2mCount / bracketTotal) * 100) : null;
  const pricedBrands = data.topBrands.filter((b) => b.avgPrice > 0);
  const priciestBrand = pricedBrands.length ? pricedBrands.reduce((a, b) => (b.avgPrice > a.avgPrice ? b : a)) : null;
  const cheapestBrand = pricedBrands.length ? pricedBrands.reduce((a, b) => (b.avgPrice < a.avgPrice ? b : a)) : null;
  return (
    <div className="space-y-8">
      {/* 1. BÜTÇE SEGMENTLERİ & EN ÇOK İLANLI 10 MARKA */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Bütçe Dağılımı */}
        <div className="card p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[var(--text)] flex items-center gap-2">
                Bütçe Segmentleri Dağılımı
              </h3>
              {under2mPct !== null && (
                <span className="text-xs px-2.5 py-1 rounded-full bg-blue-500/10 text-blue-400 font-semibold border border-blue-500/20">
                  İlanların {trPercent(under2mPct)} &lt;2M ₺
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Piyasadaki araçların fiyat aralıklarına göre adedi ve pazar payı yüzdesi.
            </p>
          </div>

          <div className="mt-4 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.priceBrackets} margin={{ top: 12, right: 8, bottom: 4, left: 4 }}>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: "var(--muted)", fontSize: 11 }}
                  axisLine={{ stroke: "var(--border-strong)" }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: "var(--muted)", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={38}
                />
                <Tooltip
                  contentStyle={tooltipBox}
                  formatter={(value: number, _name, item: any) => [
                    `${formatNumber(value)} araç (%${item.payload.sharePct}) • Ort: ${formatPrice(item.payload.avgPrice)}`,
                    "İlan Adedi",
                  ]}
                  labelStyle={{ color: "var(--text)", fontWeight: "bold" }}
                />
                <Bar dataKey="count" radius={[6, 6, 0, 0]}>
                  {data.priceBrackets.map((_, idx) => (
                    <Cell key={idx} fill={BRACKET_COLORS[idx % BRACKET_COLORS.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-2 border-t border-white/5 pt-3">
            {data.priceBrackets.map((b, idx) => (
              <div key={b.label} className="bg-white/[0.02] p-2 rounded-lg border border-white/5">
                <div className="flex items-center gap-1.5">
                  <span
                    className="w-2.5 h-2.5 rounded-full"
                    style={{ backgroundColor: BRACKET_COLORS[idx % BRACKET_COLORS.length] }}
                  />
                  <span className="text-[11px] font-medium text-slate-300 truncate">{b.label}</span>
                </div>
                <div className="mt-1 flex items-baseline justify-between">
                  <span className="text-xs font-bold text-[var(--text)]">{formatNumber(b.count)}</span>
                  <span className="text-[10px] text-slate-400 font-semibold">%{b.sharePct}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* En Popüler 10 Marka */}
        <div className="card p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[var(--text)] flex items-center gap-2">
                En Çok İlana Sahip 10 Marka
              </h3>
              <span className="text-xs px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-400 font-semibold border border-emerald-500/20">
                Pazar Liderleri
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Türkiye pazarında en fazla aktif ikinci el ilanına sahip markalar ve ortalama fiyatları.
            </p>
          </div>

          <div className="mt-4 h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data.topBrands}
                layout="vertical"
                margin={{ top: 4, right: 16, bottom: 4, left: 16 }}
              >
                <CartesianGrid stroke="var(--border)" horizontal={false} />
                <XAxis
                  type="number"
                  tick={{ fill: "var(--muted)", fontSize: 11 }}
                  axisLine={{ stroke: "var(--border-strong)" }}
                  tickLine={false}
                />
                <YAxis
                  dataKey="brand"
                  type="category"
                  tick={{ fill: "var(--text)", fontSize: 12, fontWeight: 500 }}
                  axisLine={false}
                  tickLine={false}
                  width={104}
                />
                <Tooltip
                  contentStyle={tooltipBox}
                  formatter={(value: number, _name, item: any) => [
                    `${formatNumber(value)} ilan • Ortalama: ${formatPrice(item.payload.avgPrice)}`,
                    "İlan Adedi",
                  ]}
                  labelStyle={{ color: "var(--text)", fontWeight: "bold" }}
                />
                <Bar dataKey="count" fill="#10b981" radius={[0, 6, 6, 0]} barSize={16} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-4 flex items-center justify-between text-xs text-slate-400 border-t border-white/5 pt-3">
            {priciestBrand && cheapestBrand ? (
              <>
                <span>En yüksek ortalama: <strong className="text-slate-200">{priciestBrand.brand} ({formatPrice(priciestBrand.avgPrice)})</strong></span>
                <span>En ekonomik ortalama: <strong className="text-slate-200">{cheapestBrand.brand} ({formatPrice(cheapestBrand.avgPrice)})</strong></span>
              </>
            ) : (
              <span>Yeterli veri yok.</span>
            )}
          </div>
        </div>
      </div>

      {/* 2. YAKIT TÜRÜ, VİTES TÜRÜ & KASA TİPİ DAĞILIMI */}
      <div className="grid gap-6 md:grid-cols-3">
        {/* Yakıt Türü Dağılımı */}
        <div className="card p-5 flex flex-col justify-between">
          <div>
            <h3 className="text-base font-bold text-[var(--text)] flex items-center gap-2">
              Yakıt Türü Dağılımı
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Pazar payı ve ortalama satış fiyatları
            </p>
            <FeatureBaseNote base={data.featureBases?.fuelType} />
          </div>

          <div className="mt-4 space-y-3">
            {data.fuelStats.map((f, idx) => (
              <div key={f.fuel} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: FUEL_COLORS[idx % FUEL_COLORS.length] }}
                    />
                    {f.fuel}
                  </span>
                  <span className="text-slate-400">
                    <strong className="text-[var(--text)]">%{f.sharePct}</strong> ({formatNumber(f.count)})
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${Math.min(100, f.sharePct)}%`,
                      backgroundColor: FUEL_COLORS[idx % FUEL_COLORS.length],
                    }}
                  />
                </div>
                <div className="text-[11px] text-slate-400 flex justify-end">
                  Ort. <span className="text-slate-300 font-medium ml-1">{formatPrice(f.avgPrice)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Vites Türü Tercihleri */}
        <div className="card p-5 flex flex-col justify-between">
          <div>
            <h3 className="text-base font-bold text-[var(--text)] flex items-center gap-2">
              Vites Türü Tercihleri
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Otomatik vs Manuel pazar oranı ve fiyat farkı
            </p>
            <FeatureBaseNote base={data.featureBases?.transmission} />
          </div>

          <div className="mt-4 space-y-4">
            {data.transmissionStats.map((t) => {
              const isAuto = t.transmission.toLowerCase().includes("oto");
              return (
                <div key={t.transmission} className="bg-white/[0.02] p-3 rounded-xl border border-white/5 space-y-2">
                  <div className="flex justify-between items-center">
                    <span className="text-sm font-bold text-[var(--text)]">{t.transmission}</span>
                    <span className="text-xs px-2 py-0.5 rounded bg-white/5 font-semibold text-slate-300">
                      %{t.sharePct}
                    </span>
                  </div>
                  <div className="flex justify-between text-xs text-slate-400">
                    <span>Toplam ilan: <strong className="text-slate-200">{formatNumber(t.count)}</strong></span>
                    <span>Ortalama: <strong className={isAuto ? "text-emerald-400" : "text-blue-400"}>{formatPrice(t.avgPrice)}</strong></span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${isAuto ? "bg-emerald-500" : "bg-blue-500"}`}
                      style={{ width: `${t.sharePct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-4 text-[11px] text-slate-400 bg-blue-500/5 border border-blue-500/10 p-2.5 rounded-lg text-center">
            {autoPremium !== null ? (
              <>
                Otomatik vitesli ilanların ortalama fiyatı manuel olanlardan{" "}
                <strong className="text-blue-300">
                  %{Math.abs(autoPremium)} {autoPremium >= 0 ? "daha yüksek" : "daha düşük"}
                </strong>{" "}
                (otomatik araçlar daha yeni ve üst segment olma eğiliminde).
              </>
            ) : (
              <>Karşılaştırma için yeterli otomatik/manuel ilan verisi yok.</>
            )}
          </div>
        </div>

        {/* Kasa Tipi Dağılımı */}
        <div className="card p-5 flex flex-col justify-between">
          <div>
            <h3 className="text-base font-bold text-[var(--text)] flex items-center gap-2">
              Kasa Tipi Dağılımı
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Piyasadaki gövde tipleri ve ortalamaları
            </p>
            <FeatureBaseNote base={data.featureBases?.bodyType} />
          </div>

          <div className="mt-4 space-y-3">
            {data.bodyTypeStats.map((b, idx) => (
              <div key={b.bodyType} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: BODY_COLORS[idx % BODY_COLORS.length] }}
                    />
                    {b.bodyType}
                  </span>
                  <span className="text-slate-400">
                    <strong className="text-[var(--text)]">%{b.sharePct}</strong> ({formatNumber(b.count)})
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${Math.min(100, b.sharePct)}%`,
                      backgroundColor: BODY_COLORS[idx % BODY_COLORS.length],
                    }}
                  />
                </div>
                <div className="text-[11px] text-slate-400 flex justify-end">
                  Ort. <span className="text-slate-300 font-medium ml-1">{formatPrice(b.avgPrice)}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-4 text-[11px] text-slate-400 border-t border-white/5 pt-3">
            {data.bodyTypeStats.length >= 2
              ? `${data.bodyTypeStats[0].bodyType} (%${data.bodyTypeStats[0].sharePct}) ve ${data.bodyTypeStats[1].bodyType} (%${data.bodyTypeStats[1].sharePct}) aktif ilanlarda en yaygın kasa tipleri. Kasa tipi belirtilmeyen ilanlar dahil değildir.`
              : "Kasa tipi dağılımı için yeterli veri yok."}
          </div>
        </div>
      </div>
    </div>
  );
}
