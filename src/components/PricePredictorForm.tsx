"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { formatPrice, formatNumber } from "@/lib/utils";
import { ValuationReportModal } from "@/components/ValuationReportModal";
import InteractiveDamageSelector from "@/components/InteractiveDamageSelector";
import { findModelAdvisory } from "@/lib/model-advisories";
import type { PredictionAccuracy } from "@/lib/prediction-accuracy";
import type { ChecklistItem } from "@/lib/buyer-checklist";
import { FORM_FUELS, FORM_TRANSMISSIONS } from "@/lib/predict-form-input";
import { INITIAL_PARTS, summarizeParts, type CarPart, type MarkedPart, type PartState } from "@/lib/car-parts-layout";
import { unmarkedPhotoFindings, type CarSide, type PhotoFinding } from "@/lib/photo-damage";
import { PhotoDamageFindings, PhotoDamageWarnings } from "@/components/PhotoDamageFindings";
import type { VariantOption } from "@/lib/model-variants";
import type { PriceRange } from "@/lib/price-interval";
import { PriceRangeBar } from "@/components/PriceRangeBar";

type Condition = "clean" | "painted" | "damaged";

interface ComparableCar {
  _id: string;
  title: string;
  brand: string;
  model: string;
  year: number;
  mileage: number;
  price: number;
}

interface PredictionResult {
  predictedPrice: number;
  method: "segment" | "brand+model" | "brand" | "global" | "average";
  sampleSize: number;
  r2: number | null;
  comparables?: ComparableCar[];
  matchedModel?: string;
  lowerBound?: number;
  upperBound?: number;
  annualDepreciationPct?: number;
  outliersRemoved?: number;
  segmentSize?: number;
  comparableRange?: { min: number; max: number };
  accuracy?: PredictionAccuracy | null;
  /** Şema ve paket de girilseydi bu kademede ölçülen isabet; girildiyse null. */
  accuracyFull?: PredictionAccuracy | null;
  checklist?: ChecklistItem[];
  /** Ölçülmüş olası fiyat aralığı (bkz. lib/price-interval.ts). */
  range?: PriceRange | null;
}


const THIN_SEGMENT_LIMIT = 8;

interface LiveMarketResult {
  avg: number;
  min: number;
  max: number;
  count: number;
  source: string;
  /** "benzer": emsal kademeleriyle (paket, yıl, km, hasar, donanım) bulunan ilanların medyanı ve çeyrek aralığı. */
  mode?: "benzer";
  /** Seçilen emsal kademesi; "aile" ise km, hasar ve donanım farkı gözetilmedi. */
  tier?: string;
}

const METHOD_LABELS: Record<PredictionResult["method"], string> = {
  segment: "Aynı marka/model üzerinden regresyon",
  "brand+model": "Marka regresyonu + bu modelin ilanlarıyla düzeltme",
  brand: "Aynı marka üzerinden regresyon",
  global: "Tüm ilanlar üzerinden regresyon",
  average: "Yeterli veri yok, genel ortalama kullanıldı",
};

/** Şemada işaretlenen parçaların özeti ("1 değişen, 2 boyalı, 1 lokal boyalı"; ilanlardaki özetle aynı biçim). */
function partsSummary(parts: MarkedPart[]): string {
  const count = (state: MarkedPart["state"]) => parts.filter((p) => p.state === state).length;
  return [
    count("degisen") ? `${count("degisen")} değişen` : null,
    count("boyali") ? `${count("boyali")} boyalı` : null,
    count("lokal") ? `${count("lokal")} lokal boyalı` : null,
  ]
    .filter(Boolean)
    .join(", ");
}

export function PricePredictorForm() {
  const [brand, setBrand] = useState("");
  const [model, setModel] = useState("");
  const [year, setYear] = useState(new Date().getFullYear() - 3);
  const [mileage, setMileage] = useState(60000);
  const [condition, setCondition] = useState<Condition>("clean");
  const [transmission, setTransmission] = useState("");
  const [fuelType, setFuelType] = useState("");
  // Paket (isteğe bağlı): model ailesinin yayındaki ilanlarında görülen paketler (bkz. /api/variants).
  const [variant, setVariant] = useState("");
  const [variants, setVariants] = useState<VariantOption[] | null>(null);
  // Parça şemasında işaretlenen parçalar; null: adet belirtilmedi (yalnız hazır durum seçildi).
  const [parts, setParts] = useState<MarkedPart[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PredictionResult | null>(null);
  const [liveMarket, setLiveMarket] = useState<LiveMarketResult | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);
  const [photoLoading, setPhotoLoading] = useState(false);
  const [photoPreviews, setPhotoPreviews] = useState<string[]>([]);
  const [photoNote, setPhotoNote] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  // Fotoğraftaki parça bazında kusurlar; şemayla karşılaştırma her şema değişiminde yeniden yapılır (yeni yapay zeka çağrısı yok).
  const [photoFindings, setPhotoFindings] = useState<{ findings: PhotoFinding[]; unseen: CarSide[] } | null>(null);
  const [dismissedParts, setDismissedParts] = useState<string[]>([]);
  // Parça şeması durumu formda tutulur: fotoğraf uyarısından tek dokunuşla parça işaretlenebilsin.
  const [diagramParts, setDiagramParts] = useState<CarPart[]>(INITIAL_PARTS);
  const photoWarnings = useMemo(
    () => (photoFindings ? unmarkedPhotoFindings(photoFindings.findings, parts).filter((w) => !dismissedParts.includes(w.key)) : []),
    [photoFindings, parts, dismissedParts]
  );

  function markFromPhoto(id: string, state: Exclude<PartState, "orijinal">) {
    const updated = diagramParts.map((p) => (p.id === id ? { ...p, state } : p));
    setDiagramParts(updated);
    const summary = summarizeParts(updated, condition);
    setCondition(summary.condition);
    setParts(summary.marked);
  }

  
  useEffect(() => {
    const b = brand.trim();
    const m = model.trim();
    if (b.length < 2 || !m || !Number.isInteger(year) || year < 1980) {
      setVariants(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/variants?brand=${encodeURIComponent(b)}&model=${encodeURIComponent(m)}&year=${year}`, { signal: controller.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => setVariants(Array.isArray(json?.variants) ? json.variants : []))
        .catch(() => {});
    }, 600);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [brand, model, year]);

  // Marka/model/yıl değişince seçili paket yeni listede yoksa bırakılır.
  useEffect(() => {
    if (variant && variants && !variants.some((v) => v.key === variant)) setVariant("");
  }, [variants, variant]);

  async function fileToBase64(file: File): Promise<{ data: string; mimeType: string; preview: string }> {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
    const w = Math.round(bitmap.width * scale);
    const h = Math.round(bitmap.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, w, h);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    return { data: dataUrl.split(",")[1], mimeType: "image/jpeg", preview: dataUrl };
  }

  async function handlePhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []).slice(0, 6);
    if (files.length === 0) return;
    setPhotoError(null);
    setPhotoNote(null);
    setPhotoFindings(null);
    setDismissedParts([]);
    setPhotoLoading(true);
    try {
      const processed = await Promise.all(files.map(fileToBase64));
      setPhotoPreviews(processed.map((p) => p.preview));
      const res = await fetch("/api/predict-price/analyze-photo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          images: processed.map((p) => ({ image: p.data, mimeType: p.mimeType })),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Fotoğraf analiz edilemedi.");
      const a = json.analysis;
      
      if (a.brand) setBrand(a.brand);
      if (a.model) setModel(a.model);
      if (typeof a.year === "number") setYear(a.year);
      // Hasar durumu fotoğraftan kendiliğinden değiştirilmez (eskiden "hasarlı" görünce "boyalı" seçiliyordu): onarılmamış çizik ya da
      // göçük bir onarım geçmişi değildir ve doğrulanmamış bir bulgu fiyatı değiştirmemeli. Parça bazında bulgular gösterilir, şemada
      // işaretlenmemiş parçadaki kusur için kullanıcıya en yakın fiyat sınıfı önerilir (bkz. PhotoDamageWarnings).
      if (Array.isArray(a.findings)) {
        setPhotoFindings({ findings: a.findings, unseen: Array.isArray(a.unseen) ? a.unseen : [] });
        setPhotoNote(a.note || null);
      } else {
        setPhotoNote([a.note, a.damageNote ? `Hasar: ${a.damageNote}` : ""].filter(Boolean).join(" "));
      }
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : "Fotoğraf analiz edilemedi.");
    } finally {
      setPhotoLoading(false);
      e.target.value = ""; 
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    setLiveMarket(null);
    setLoading(true);
    setLiveLoading(true);

     
    const marketParams = new URLSearchParams({
      brand,
      model,
      year: String(year),
      mileage: String(mileage),
      condition,
      ...(transmission ? { transmission } : {}),
      ...(fuelType ? { fuelType } : {}),
      ...(variant ? { variant } : {}),
      ...(parts && parts.length > 0 ? { parts: parts.map((p) => `${p.id}:${p.state}`).join(",") } : {}),
    });
    fetch(`/api/market-average?${marketParams.toString()}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((json) => setLiveMarket(json))
      .catch(() => setLiveMarket(null))
      .finally(() => setLiveLoading(false));

    try {
      const res = await fetch("/api/predict-price", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brand,
          model,
          year,
          mileage,
          condition,
          transmission: transmission || undefined,
          fuelType: fuelType || undefined,
          variant: variant || undefined,
          parts: parts && parts.length > 0 ? parts : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Tahmin yapılamadı.");
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Tahmin yapılamadı.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-5">
        <div className="flex items-center gap-2">
          
          <div>
            <p className="font-semibold">Fotoğrafla otomatik doldur</p>
            <p className="text-xs text-slate-500">
              Araç fotoğrafı yükle: yapay zeka markayı, modeli ve yılı doldursun, kaportayı parça parça incelesin; görünen çizik, göçük
              ya da kırık şemada işaretli değilse uyarsın.{" "}
              <span className="text-amber-300/80">
                Aracın dört yanından ve hasarlı yerin yakından çekilmiş fotoğrafı daha isabetli sonuç verir (en fazla 6).
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <label className="btn btn-secondary cursor-pointer">
            {photoLoading ? "Analiz ediliyor..." : "Fotoğraf(lar) seç"}
            <input
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={handlePhoto}
              disabled={photoLoading}
            />
          </label>
          {photoPreviews.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {photoPreviews.map((preview, i) => (
                // Numara, bulgulardaki "fotoğraf N" ile eşleşsin diye.
                <span key={i} className="relative inline-block">
                  <img src={preview} alt={`Yüklenen araç ${i + 1}`} className="h-16 w-24 rounded-lg object-cover ring-1 ring-white/10" />
                  <span className="absolute left-1 top-1 rounded bg-black/70 px-1.5 text-[11px] font-semibold leading-5 text-white">{i + 1}</span>
                </span>
              ))}
            </div>
          )}
          {photoLoading && (
            <span className="flex items-center gap-2 text-sm text-slate-400">
              <span className="h-3 w-3 animate-spin rounded-full border-2 border-amber-300/40 border-t-amber-300" />
              Görsel analiz ediliyor...
            </span>
          )}
        </div>

        {photoNote && (
          <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
            {photoNote}
            <span className="mt-1 block text-xs text-amber-200/70">
              Alanları kontrol edip gerekiyorsa düzelt, sonra “Fiyat Tahmin Et”e bas.
            </span>
          </p>
        )}
        {photoFindings && <PhotoDamageFindings findings={photoFindings.findings} unseen={photoFindings.unseen} />}
        {photoError && (
          <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-200">{photoError}</p>
        )}
      </div>

      <form onSubmit={submit} className="card grid gap-4 p-5 sm:grid-cols-2">
        <div>
          <label className="block text-sm text-slate-400">Marka</label>
          <input
            className="input w-full"
            value={brand}
            onChange={(e) => setBrand(e.target.value)}
            placeholder="Örn: Volkswagen"
            required
          />
        </div>
        <div>
          <label className="block text-sm text-slate-400">Model</label>
          <input
            className="input w-full"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="Örn: Golf"
            required
          />
        </div>
        <div>
          <label className="block text-sm text-slate-400">Yıl</label>
          <input
            type="number"
            className="input w-full"
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            min={1980}
            max={new Date().getFullYear() + 1}
            required
          />
        </div>
        <div>
          <label className="block text-sm text-slate-400">Kilometre</label>
          <input
            type="number"
            className="input w-full"
            value={mileage}
            onChange={(e) => setMileage(Number(e.target.value))}
            min={0}
            required
          />
        </div>
        <div>
          <label className="block text-sm text-slate-400" htmlFor="predict-gear">Vites</label>
          <select
            id="predict-gear"
            className="input w-full"
            value={transmission}
            onChange={(e) => setTransmission(e.target.value)}
            required
          >
            <option value="" disabled>
              Seç
            </option>
            {FORM_TRANSMISSIONS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm text-slate-400" htmlFor="predict-fuel">Yakıt</label>
          <select id="predict-fuel" className="input w-full" value={fuelType} onChange={(e) => setFuelType(e.target.value)} required>
            <option value="" disabled>
              Seç
            </option>
            {FORM_FUELS.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </div>
        {variants && variants.length > 0 && (
          <div className="sm:col-span-2">
            <label className="block text-sm text-slate-400" htmlFor="predict-variant">
              Paket <span className="text-slate-500">(isteğe bağlı)</span>
            </label>
            <select id="predict-variant" className="input w-full" value={variant} onChange={(e) => setVariant(e.target.value)}>
              <option value="">Bilmiyorum / seçmeyeceğim</option>
              {variants.map((v) => (
                <option key={v.key} value={v.key}>
                  {v.label} ({v.count} ilan)
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              Paket seçersen tahmin, aynı paketteki ilanların modele göre fiyat farkını da hesaba katar.
            </p>
          </div>
        )}
        <div className="sm:col-span-2">
          <InteractiveDamageSelector
            condition={condition}
            parts={diagramParts}
            onPartsChange={setDiagramParts}
            onChange={(c: Condition, note?: string, marked?: MarkedPart[] | null) => {
              setCondition(c);
              if (marked !== undefined) setParts(marked);
              if (note) {
                setPhotoNote((prev) => (prev ? `${prev} | ${note}` : note));
              }
            }}
          />
        </div>
        {photoWarnings.length > 0 && (
          <div className="sm:col-span-2">
            <PhotoDamageWarnings
              warnings={photoWarnings}
              onMark={markFromPhoto}
              onDismiss={(part) => setDismissedParts((prev) => [...prev, part])}
            />
          </div>
        )}
        <div className="sm:col-span-2">
          <button className="btn btn-primary" disabled={loading}>
            {loading ? "Tahmin ediliyor..." : "Fiyat Tahmin Et"}
          </button>
        </div>
      </form>

      {error && (
        <div className="card border border-red-400/30 bg-red-500/10 p-4 text-red-200">
          {error}
        </div>
      )}

      {(result || liveLoading || liveMarket) && (
        <div className="grid gap-4 sm:grid-cols-2">
          {result && (
            <div className="card space-y-2 p-5">
              <p className="text-sm uppercase tracking-widest text-amber-300">
                ML tahmini (kendi verimiz)
              </p>
              <p className="text-3xl font-black">{formatPrice(result.predictedPrice)}</p>
              {result.range && <PriceRangeBar range={result.range} center={result.predictedPrice} context="form" />}
              {(() => {
                // Güven bilgisi geriye dönük testte ölçülen isabetten gelir (src/lib/prediction-accuracy.ts). Eskiden emsal sayısından
                // uydurulan "%90+ güven" ve "±%4 sapma" gibi metinler gösteriliyordu.
                const sampleCount = result.sampleSize;
                const acc = result.accuracy ?? null;
                const badgeClass =
                  acc?.level === "yuksek"
                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                    : acc?.level === "orta"
                    ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                    : acc
                    ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
                    : "bg-sky-500/15 text-sky-300 border-sky-500/30";

                return (
                  <div className="mt-3 space-y-2 rounded-xl border border-white/10 bg-white/5 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
                        Tahmin isabeti (ölçülmüş)
                      </span>
                      <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-bold ${badgeClass}`}>
                        {acc ? acc.label : "İsabet ölçülemedi"}
                      </span>
                    </div>
                    {acc ? (
                      <>
                        <p className="text-xs leading-relaxed text-slate-300">
                          Tahminde aynı model ailesinin en güncel ilanları kullanıldı; bunların {sampleCount} tanesi ±3 model yılı
                          içinde (emsal). Geçmiş ilanlarla yapılan testte, bu kadar emsali olan araçlarda{" "}
                          {acc.input === "paket"
                            ? "paket ve parça şeması girildiğinde"
                            : acc.input === "sema"
                            ? "parça şeması girildiğinde"
                            : "parça şeması ve paket girilmeden"}{" "}
                          tahminin ilan fiyatına uzaklığı:
                        </p>
                        <div className="grid grid-cols-3 gap-2 text-center">
                          <div className="rounded-lg bg-black/20 px-1.5 py-1.5">
                            <p className="text-sm font-bold text-slate-100">%{acc.within10Pct}</p>
                            <p className="text-[11px] leading-tight text-slate-400">±%10 içinde</p>
                          </div>
                          <div className="rounded-lg bg-black/20 px-1.5 py-1.5">
                            <p className="text-sm font-bold text-slate-100">%{acc.within20Pct}</p>
                            <p className="text-[11px] leading-tight text-slate-400">±%20 içinde</p>
                          </div>
                          <div className="rounded-lg bg-black/20 px-1.5 py-1.5">
                            <p className="text-sm font-bold text-slate-100">%{formatNumber(acc.medianErrorPct)}</p>
                            <p className="text-[11px] leading-tight text-slate-400">tipik sapma</p>
                          </div>
                        </div>
                        {result.accuracyFull && result.accuracyFull.within10Pct > acc.within10Pct && (
                          <p className="text-[11px] leading-relaxed text-amber-200/90">
                            Parça şemasını işaretleyip paketi de seçersen bu kademede ölçülen ±%10 isabet %{acc.within10Pct} yerine %
                            {result.accuracyFull.within10Pct}.
                          </p>
                        )}
                      </>
                    ) : sampleCount > 0 ? (
                      <p className="text-xs leading-relaxed text-slate-300">
                        Tahminde aynı model ailesinin en güncel ilanları kullanıldı; bunların {sampleCount} tanesi ±3 model yılı
                        içinde (emsal). Bu hesap yöntemi için isabet ölçümü yok; geniş bir aralık bekle.
                      </p>
                    ) : (
                      <p className="text-xs leading-relaxed text-slate-300">
                        Bu model için yayında emsal ilan yok; tahmin marka ya da tüm ilanlar üzerinden kuruldu ve bu durumun
                        isabeti test edilmedi. Geniş bir aralık bekle.
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-3 border-t border-white/5 pt-1.5 text-[11px] text-slate-400">
                      <span>{METHOD_LABELS[result.method]}</span>
                      {result.outliersRemoved ? <span>{result.outliersRemoved} aykırı ilan elendi</span> : null}
                    </div>
                  </div>
                );
              })()}

              {/* Az ilanı olan modellerde tahminin neye dayandığını gizlemeyelim */}
              {typeof result.segmentSize === "number" &&
                result.segmentSize < THIN_SEGMENT_LIMIT && (
                  <p className="rounded-lg bg-sky-500/10 px-3 py-2 text-xs text-sky-200">
                    Bu model için veritabanında yalnızca{" "}
                    <span className="font-semibold">{result.segmentSize} ilan</span> var.
                    {result.segmentSize > 0
                      ? " Tahmin marka geneline dayanıyor, mevcut ilanlarla düzeltildi — yine de geniş bir aralık bekle."
                      : " Tahmin marka geneline dayanıyor; farklı modeller karıştığı için aralık geniş."}
                  </p>
                )}
              {result.matchedModel && (
                <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  “{model}” yerine <span className="font-semibold">{result.matchedModel}</span> modeli
                  eşleştirildi (yazım farkı düzeltildi).
                </p>
              )}
              {typeof result.annualDepreciationPct === "number" &&
                result.annualDepreciationPct > 0 && (
                  <p className="rounded-lg bg-white/5 px-3 py-2 text-xs text-slate-300">
                    Bu model ilanlarda pratikte yılda ortalama{" "}
                    <span className="font-semibold text-amber-300">
                      %{formatNumber(result.annualDepreciationPct)}
                    </span>{" "}
                    değer kaybediyor (yaşın etkisi + yılda ~15 bin km; Değer Kaybı sayfasıyla aynı hesap).
                  </p>
                )}
            </div>
          )}

          <div className="card space-y-2 p-5">
            <p className="text-sm uppercase tracking-widest text-amber-300">
              {liveMarket?.mode === "benzer" ? "Benzer ilanların medyanı" : "Piyasa ortalaması"}
            </p>
            {liveLoading && !liveMarket ? (
              <p className="flex items-center gap-2 py-2 text-sm text-slate-400">
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-amber-300/40 border-t-amber-300" />
                Yayındaki ilanlar hesaplanıyor...
              </p>
            ) : liveMarket ? (
              <>
                <p className="text-3xl font-black">{formatPrice(liveMarket.avg)}</p>
                {liveMarket.mode === "benzer" ? (
                  <>
                    <p className="text-sm text-slate-400">
                      {liveMarket.count} benzer ilan · yarısı {formatPrice(liveMarket.min)} – {formatPrice(liveMarket.max)} arasında
                    </p>
                    <p className="text-xs leading-relaxed text-slate-500">
                      Ölçüt: {liveMarket.source.toLocaleLowerCase("tr-TR")}. Yayındaki ilanlardan; yeterli ilan yoksa ölçüt adım adım
                      genişler (paket → motor ve vites → km → model ailesi).
                    </p>
                    {liveMarket.tier === "aile" && (
                      <p className="text-xs text-amber-300/90">
                        Bu araca km, hasar ve donanımca yakın yeterli ilan yok; yalnızca model ailesinin geneli gösteriliyor.
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-slate-400">
                    {liveMarket.count} ilan · {formatPrice(liveMarket.min)} – {formatPrice(liveMarket.max)}
                    <br />
                    Kaynak: {liveMarket.source}
                  </p>
                )}
              </>
            ) : (
              <p className="py-2 text-sm text-slate-500">
                Bu araca benzer yeterli ilan yok.
              </p>
            )}
          </div>
        </div>
      )}

      {result && (
        <>
          {(() => {
            const advisory = brand && model ? findModelAdvisory(brand, model) : null;
            if (!advisory) return null;
            return (
              <div
                className={`rounded-2xl border p-4 text-xs ${
                  advisory.severity === "warning"
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
                    : "border-sky-500/40 bg-sky-500/10 text-sky-200"
                }`}
              >
                <div className="flex items-center gap-2 font-bold">
                  
                  <span>Satın Alma Öncesi Uzman Kontrol Tavsiyesi ({advisory.title})</span>
                </div>
                <p className="mt-1.5 text-slate-300 leading-relaxed">{advisory.advice}</p>
                <div className="mt-2 text-[11px] font-semibold text-amber-300">
                  Öncelikli Kontrol Noktası: {advisory.checkItem}
                </div>
              </div>
            );
          })()}

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-gradient-to-r from-amber-500/10 via-slate-900 to-slate-900 p-4">
            <div>
              <h4 className="text-sm font-bold text-amber-200">
                Piyasa Değerleme Raporu
              </h4>
              <p className="text-xs text-slate-400">
                Emsal ilanlar, modelin değer kaybına göre 12 aylık projeksiyon ve piyasa konumu tek sayfada (ücretsiz).
              </p>
            </div>
          <ValuationReportModal
            car={{
              _id: "calc-" + Date.now(),
              title: `${year} ${brand} ${model}`,
              brand,
              model,
              year: Number(year),
              price: result.predictedPrice,
              mileage: Number(mileage),
              city: "Türkiye Geneli",
              features: {
                color: "Standart",
                transmission: transmission || undefined,
                fuelType: fuelType || undefined,
              },
              damageFlag: condition === "damaged",
              paintChange:
                parts && parts.length > 0
                  ? `${partsSummary(parts)} (beyan)`
                  : condition === "painted"
                  ? "Boyalı / değişen parça var (beyan)"
                  : condition === "damaged"
                  ? "Ağır hasar kaydı var (beyan)"
                  : "Hatasız / boyasız (beyan)",
              marketAvgPrice: liveMarket?.avg ?? null,
              marketListingCount: liveMarket?.count ?? 0,
              marketBasisLabel: liveMarket?.mode === "benzer" ? liveMarket.source : undefined,
            }}
            predictedPrice={result.predictedPrice}
            priceRange={result.range ?? null}
            annualLossPct={result.annualDepreciationPct ?? null}
            checklist={result.checklist ?? []}
            comparables={result.comparables}
          />
        </div>
        </>
      )}

      {result?.comparables && result.comparables.length > 0 && (
        <div className="card p-5">
          <p className="mb-1 text-sm uppercase tracking-widest text-amber-300">
            Tahminin dayandığı benzer ilanlar
          </p>
          <p className="mb-3 text-xs text-slate-500">
            Girdiğin yıl/kilometreye en yakın gerçek ilanlar — tahminin mantığını buradan görebilirsin.
            {result.comparableRange && (
              <>
                {" "}Bu ilanların gerçek aralığı:{" "}
                <span className="font-semibold text-slate-300">
                  {formatPrice(result.comparableRange.min)} –{" "}
                  {formatPrice(result.comparableRange.max)}
                </span>
                . Aradaki farkın büyük kısmı motor/donanım ve hasar durumundan
                gelir; tahmin bu değişkenleri de hesaba katar.
              </>
            )}
          </p>
          <div className="divide-y divide-white/5">
            {result.comparables.map((car) => (
              <Link
                key={car._id}
                href={`/cars/${car._id}`}
                className="flex items-center justify-between gap-3 py-2.5 transition hover:text-amber-200"
              >
                <span className="min-w-0 flex-1 break-words text-sm text-slate-300">
                  {car.title}
                </span>
                <span className="shrink-0 text-xs text-slate-500">
                  {car.year} · {formatNumber(car.mileage)} km
                </span>
                <span className="shrink-0 text-sm font-bold text-amber-300">
                  {formatPrice(car.price)}
                </span>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
