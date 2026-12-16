"use client";

import { useState, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { formatNumber, formatPrice } from "@/lib/utils";
import { marketPosition } from "@/lib/market-position";
import { findModelAdvisory } from "@/lib/model-advisories";
import { resolveTechnicalSpecs } from "@/lib/catalog/specs-catalog";
import { evaluateCarEquipment, type EquipmentCategory, type EquipmentItem } from "@/lib/catalog/car-equipment";
import { heavyDamageRecord, TRAMER_FLAG_SOURCES } from "@/lib/damage-effective";
import type { ChecklistItem } from "@/lib/buyer-checklist";
import { BuyerChecklistList } from "@/components/BuyerChecklistCard";
import { horsepowerText, isCertainEquipmentSource, isCertainSpec, type TechSpecFieldName } from "@/lib/certainty";
import { formatPriceRange, type PriceRange } from "@/lib/price-interval";

interface ValuationReportModalProps {
  car: {
    _id: string;
    title: string;
    brand: string;
    model: string;
    year: number;
    price: number;
    mileage: number;
    city: string;
    address?: string;
    description?: string;
    features?: {
      fuelType?: string;
      transmission?: string;
      bodyType?: string;
      color?: string;
      engineSize?: number;
      horsepower?: number;
      drivetrain?: string;
      acceleration?: number;
      topSpeed?: number;
      torque?: number;
      fuelTank?: string;
      horsepowerRange?: number[] | null;
      filledFrom?: { horsepower?: string | null; engineSize?: string | null; drivetrain?: string | null; fuelTank?: string | null } | null;
    };
    damageFlag?: boolean;
    /** Hasar bayrağının anlamı kaynağa göre değişir (bkz. heavyDamageRecord); tahmin formunda verilmez (beyan). */
    sourceSite?: string;
    paintChange?: string;
    damageParts?: { name: string; state: string }[];
    marketAvgPrice?: number | null;
    marketListingCount?: number | null;
    marketFamilyLabel?: string;
    /** marketAvgPrice benzer ilanların medyanıysa (emsal kademesi; bkz. price-scale.ts) kademenin adı. */
    marketBasisLabel?: string;
  };
  predictedPrice?: number | null;
  /**
   * Modelin pratikte yıllık değer kaybı (%, Değer Kaybı sayfasındaki "Pratikte yıllık"). Verilmezse rapor açılınca aynı sayfanın
   * özet ucundan okunur; hesaplanamıyorsa projeksiyon gösterilmez (sabit oran uydurulmaz).
   */
  annualLossPct?: number | null;
  /**
   * İlanın kayıtlı adil piyasa değeri ve emsal sayısı (ilan sayfası). Verilirse rapordaki fiyat yorumu ilan sayfasındaki göstergeyle
   * aynı hesaptan gelir (bkz. marketPosition); eskiden rapor ham "aynı model/yıl ortalaması"na bakıyor, sayfa adil değere bakıyordu.
   */
  fairValue?: number | null;
  fairN?: number | null;
  /** Adil değerin / tahminin ölçülmüş olası aralığı (bkz. lib/price-interval.ts); yalnızca o değer gösterilirken yazılır. */
  priceRange?: PriceRange | null;
  /** İlandaki (ya da formdaki) bilgilere göre satıcıya/eksperde sorulacaklar; boşsa bölüm gösterilmez. */
  checklist?: ChecklistItem[];
  /**
   * Sunucuda hesaplanmış donanım matrisi (ilan sayfası; aynı paketteki ilanların payı dahil, karşılaştırma ekranıyla aynı sonuç).
   * Verilmezse (tahmin formu) yalnızca metin ve kurallarla burada hesaplanır.
   */
  equipmentCategories?: EquipmentCategory[] | null;
  comparables?: Array<{
    _id: string;
    title: string;
    brand: string;
    model: string;
    year: number;
    mileage: number;
    price: number;
    city?: string;
    listingUrl?: string;
  }>;
}

/** Donanım rozeti: ilanda yazan ya da yasal zorunlu düz "✓ Var"/"✕ Yok"; paket payı "~Var %62"; kural tahmini "~Var"/"~Yok". */
function equipmentBadgeText(item: EquipmentItem): string {
  if (item.status === "bilinmiyor") return "Bilinmiyor";
  const solid = isCertainEquipmentSource(item.source);
  if (item.status === "var") {
    if (solid) return "✓ Var";
    return item.source === "paket" && item.packageShare !== undefined ? `~Var %${Math.round(item.packageShare * 100)}` : "~Var";
  }
  return solid ? "✕ Yok" : "~Yok";
}

function equipmentBadgeClass(item: EquipmentItem): string {
  const solid = isCertainEquipmentSource(item.source);
  if (item.status === "var") {
    return solid ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30" : "bg-emerald-500/5 text-emerald-300/70 border border-emerald-500/15";
  }
  if (item.status === "yok") {
    return solid ? "bg-rose-500/15 text-rose-300 border border-rose-500/20" : "bg-rose-500/5 text-rose-300/60 border border-rose-500/10";
  }
  return "bg-slate-800 text-slate-400 border border-slate-700";
}

function formatEngineVolume(size?: number | string | null): string {
  if (size === undefined || size === null || size === "") return "—";
  const num = typeof size === "number" ? size : parseFloat(String(size).replace(",", "."));
  if (isNaN(num) || num <= 0) return "—";
  if (num >= 50) return `${Math.round(num)} cc`;
  const l = Number(num).toFixed(1).replace(/\.0$/, "");
  const cc = Math.round(num * 1000);
  return `${l} L (${cc} cc)`;
}

export function ValuationReportModal({
  car,
  predictedPrice,
  annualLossPct,
  fairValue,
  fairN,
  priceRange,
  checklist = [],
  comparables = [],
  equipmentCategories: serverEquipment,
}: ValuationReportModalProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [activeTab, setActiveTab] = useState<"certificate" | "comparables" | "advisory" | "specs" | "all">("all");
  // undefined: henüz okunmadı; null: bu model için hesaplanamadı.
  const [fetchedLoss, setFetchedLoss] = useState<number | null | undefined>(undefined);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Projeksiyon oranı verilmediyse (ilan sayfası) rapor ilk açıldığında Değer Kaybı sayfasının özet ucundan okunur (CDN'de 6 saat).
  useEffect(() => {
    if (!isOpen || annualLossPct !== undefined || fetchedLoss !== undefined) return;
    const params = new URLSearchParams({ brand: car.brand, model: car.model, ozet: "1" });
    let cancelled = false;
    fetch(`/api/analytics/model-breakdown?${params}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (cancelled) return;
        const value = json?.effects?.typicalAnnualLossPct;
        setFetchedLoss(typeof value === "number" && value > 0 ? value : null);
      })
      .catch(() => !cancelled && setFetchedLoss(null));
    return () => {
      cancelled = true;
    };
  }, [isOpen, annualLossPct, fetchedLoss, car.brand, car.model]);
  const yearlyLoss = annualLossPct !== undefined ? (annualLossPct && annualLossPct > 0 ? annualLossPct : null) : fetchedLoss;

  useEffect(() => {
    if (!isOpen) return;
    const origOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = origOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [isOpen]);

  const reportDate = new Date().toLocaleDateString("tr-TR", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const reportTime = new Date().toLocaleTimeString("tr-TR", {
    hour: "2-digit",
    minute: "2-digit",
  });
  const reportId = `OTP-${car.year}-${car._id.toString().slice(-6).toUpperCase()}`;

  // İlan sayfasında kayıtlı adil değer varsa fiyat yorumu sayfadaki göstergeyle aynı hesaptan gelir.
  const fairPosition = fairValue ? marketPosition(car.price, fairValue, fairN) : null;
  const hasMarketAverage =
    Boolean(car.marketAvgPrice) && (car.marketListingCount ?? 0) >= 3;
  const avgPrice = fairPosition
    ? fairValue!
    : hasMarketAverage
      ? car.marketAvgPrice!
      : predictedPrice || car.price;
  const diffFromAvg = car.price - avgPrice;
  const diffPct = Math.round((Math.abs(diffFromAvg) / avgPrice) * 100);

  let marketStatusBadge = fairPosition
    ? {
        label: fairPosition.label,
        desc:
          fairPosition.band === "fair"
            ? `İlan fiyatı, model yılı, kilometre, hasar durumu ve donanıma göre ${fairN} emsalle hesaplanan adil piyasa değerine yakın.`
            : fairPosition.band === "invalid"
              ? "İlan fiyatı adil piyasa değerinin kat kat üstünde; büyük olasılıkla fiyat hatalı girilmiş."
              : `İlan fiyatı, model yılı, kilometre, hasar durumu ve donanıma göre ${fairN} emsalle hesaplanan adil piyasa değerinden %${Math.abs(fairPosition.pct)} ${fairPosition.pct < 0 ? "düşük" : "yüksek"}.`,
        color:
          fairPosition.band === "cheap"
            ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
            : fairPosition.band === "fair"
              ? "bg-blue-500/15 text-blue-400 border-blue-500/30"
              : "bg-amber-500/15 text-amber-400 border-amber-500/30",
        printColor: "bg-blue-100 text-blue-800 border-blue-300",
      }
    : null;

  const hasReference = Boolean(fairPosition || hasMarketAverage || (predictedPrice && predictedPrice > 0));
  if (!marketStatusBadge && !hasReference) {
    marketStatusBadge = {
      label: "Yeterli emsal yok",
      desc: "Bu araç için fiyat karşılaştırması yapacak kadar benzer ilan bulunamadı.",
      color: "bg-slate-500/15 text-slate-300 border-slate-500/30",
      printColor: "bg-slate-100 text-slate-800 border-slate-300",
    };
  }
  if (!marketStatusBadge) marketStatusBadge = {
    label: hasMarketAverage ? "Piyasa ortalamasına yakın" : "AI tahminine yakın",
    desc: hasMarketAverage
      ? "İlan fiyatı, aynı marka/model/yıldaki aktif ilan ortalamasına yakındır."
      : "Yeterli canlı ilan verisi yok; bu karşılaştırmada AI tahmini referans alınmıştır.",
    color: "bg-blue-500/15 text-blue-400 border-blue-500/30",
    printColor: "bg-blue-100 text-blue-800 border-blue-300",
  };

  if (!fairPosition && diffFromAvg < -avgPrice * 0.04) {
    marketStatusBadge = {
      label: `%${diffPct} ${hasMarketAverage ? "Piyasa ortalamasının" : "AI tahmininin"} altında`,
      desc: hasMarketAverage
        ? `Bu ilan aynı marka, model ve yıldaki aktif ilan ortalamasından %${diffPct} daha düşük fiyatlı.`
        : `İlan fiyatı modelin AI tahmininden %${diffPct} düşük. Bu, canlı piyasa ortalaması değildir.`,
      color: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
      printColor: "bg-emerald-100 text-emerald-800 border-emerald-300",
    };
  } else if (!fairPosition && diffFromAvg > avgPrice * 0.04) {
    marketStatusBadge = {
      label: `%${diffPct} ${hasMarketAverage ? "Piyasa ortalamasının" : "AI tahmininin"} üstünde`,
      desc: hasMarketAverage
        ? `Bu ilan aynı marka, model ve yıldaki aktif ilan ortalamasından %${diffPct} daha yüksek fiyatlı.`
        : `İlan fiyatı modelin AI tahmininden %${diffPct} yüksek. Bu, canlı piyasa ortalaması değildir.`,
      color: "bg-amber-500/15 text-amber-400 border-amber-500/30",
      printColor: "bg-amber-100 text-amber-800 border-amber-300",
    };
  }

  const damagedPartsList = (car.damageParts || []).filter(
    (p) => p.state && p.state !== "Orijinal" && p.state !== "Belirtilmemiş"
  );
  // Arabam'da bayrak "ağır hasarlı", kurumsal kaynaklarda her tramer kaydı; bayrak yoksa Arabam'da tramer bilinmiyor demektir.
  const heavyRecord = heavyDamageRecord({ damageFlag: car.damageFlag, sourceSite: car.sourceSite });
  const recordBadge = car.damageFlag
    ? heavyRecord
      ? car.sourceSite === "user"
        ? "Hasar kaydı bildirilmiş (tramer ya da ağır hasar)"
        : "Ağır hasar kaydı bildirilmiş"
      : "Hasar kaydı (tramer) bildirilmiş"
    : TRAMER_FLAG_SOURCES.has(car.sourceSite ?? "")
      ? "Hasar kaydı bildirilmemiş"
      : "Ağır hasar kaydı bildirilmemiş";

  // Model tavsiyesi kontrolü
  const modelAdvisory = findModelAdvisory(car.brand, car.model, car.features?.fuelType);

  // Teknik özellikleri katalog & dinamik modelden çöz
  const techSpecs = useMemo(() => {
    return resolveTechnicalSpecs({
      brand: car.brand,
      model: car.model,
      year: car.year,
      title: car.title,
      features: car.features
        ? {
            engineSize: car.features.engineSize,
            horsepower: car.features.horsepower,
            fuelType: car.features.fuelType,
            bodyType: car.features.bodyType,
            acceleration: car.features.acceleration,
            topSpeed: car.features.topSpeed,
            torque: car.features.torque,
            fuelTank: car.features.fuelTank,
            horsepowerRange: car.features.horsepowerRange,
            filledFrom: car.features.filledFrom,
          }
        : undefined,
      sourceSite: car.sourceSite,
    });
  }, [car]);
  // Değer başına kesinlik (lib/certainty.ts): katalog/türetilmiş tahmin "~" ile yazılır; ilanın, eşdeğer ilanların ya da resmi
  // sitenin değeri düz. Eskiden tahmini hızlanma "Fabrika test verisi" diye, "~"suz gösteriliyordu.
  const tm = (field: TechSpecFieldName) => (isCertainSpec(techSpecs, field) ? "" : "~");

  // Donanım matrisi: ilan sayfasında sunucunun sonucu; formda metin ve kurallarla burada (Güvenlik, Konfor, Multimedya, Dış Donanım).
  const equipmentCategories = useMemo(() => {
    if (serverEquipment && serverEquipment.length > 0) return serverEquipment;
    return evaluateCarEquipment({
      brand: car.brand,
      model: car.model,
      year: car.year,
      title: car.title,
      description: car.description || car.paintChange,
      features: car.features
        ? {
            fuelType: car.features.fuelType,
            bodyType: car.features.bodyType,
            transmission: car.features.transmission,
          }
        : undefined,
    });
  }, [car, serverEquipment]);

  // 12 aylık değer projeksiyonu: modelin ölçülen pratikte yıllık kaybından (yaşın etkisi + yılda ~15 bin km). Eskiden her araç
  // için sabit %1,5 / %3 / %6 yazılıyordu; oran hesaplanamıyorsa projeksiyon gösterilmez.
  const depreciationMonths =
    yearlyLoss != null
      ? [
          { label: "Bugün", val: avgPrice, note: "Güncel referans" },
          ...[3, 6, 12].map((months) => ({
            label: `${months} Ay Sonra`,
            val: Math.round(avgPrice * Math.pow(1 - yearlyLoss / 100, months / 12)),
            note: `−%${formatNumber(Math.round((1 - Math.pow(1 - yearlyLoss / 100, months / 12)) * 1000) / 10)}`,
          })),
        ]
      : [];

  function handlePrint() {
    window.print();
  }

  const modalElement = isOpen ? (
    <div
      id="valuation-modal-portal"
      className="fixed inset-0 z-[99999] isolate flex items-center justify-center overflow-y-auto bg-black/85 p-3 sm:p-6 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="OtoPiyasa piyasa değerleme raporu"
      onClick={() => setIsOpen(false)}
    >
      {/* Modal Kartı - max-w-6xl genişliğinde ferahtır */}
      <div
        className="relative w-full max-w-6xl max-h-[92vh] flex flex-col rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Üst Eylem Çubuğu (Yazdırmada gizlenir) */}
        <div className="no-print flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-800 bg-slate-950 px-6 py-3.5 gap-3">
          <div className="flex items-center gap-2">
            <span className="flex h-3 w-3 rounded-full bg-emerald-400 animate-pulse" />
            <span className="text-sm font-bold text-slate-200">
              OtoPiyasa Piyasa Değerleme Raporu
            </span>
            <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-400 border border-emerald-500/30">
              ÜCRETSİZ RAPOR
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handlePrint}
              className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400 transition shadow"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
              >
                <polyline points="6 9 6 2 18 2 18 9" />
                <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                <rect x="6" y="14" width="12" height="8" />
              </svg>
              Yazdır / PDF İndir
            </button>
            <button
              onClick={() => setIsOpen(false)}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-[var(--text)] transition"
              aria-label="Kapat"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Bölüm Sekmeleri (Ekran görünümünde geniş ve ferah) */}
        <div className="no-print flex flex-wrap items-center gap-2 border-b border-slate-800 bg-slate-950/70 px-6 py-2.5 text-xs">
          <button
            onClick={() => setActiveTab("all")}
            className={`px-3.5 py-1.5 rounded-lg font-semibold transition ${
              activeTab === "all"
                ? "bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-sm"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Tam Rapor (Tümü)
          </button>
          <button
            onClick={() => setActiveTab("certificate")}
            className={`px-3.5 py-1.5 rounded-lg font-semibold transition ${
              activeTab === "certificate"
                ? "bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-sm"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            1. Değerlendirme Özeti
          </button>
          <button
            onClick={() => setActiveTab("comparables")}
            className={`px-3.5 py-1.5 rounded-lg font-semibold transition ${
              activeTab === "comparables"
                ? "bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-sm"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            2. Pazardaki Emsal İlanlar ({comparables.length})
          </button>
          <button
            onClick={() => setActiveTab("advisory")}
            className={`px-3.5 py-1.5 rounded-lg font-semibold transition ${
              activeTab === "advisory"
                ? "bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-sm"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            3. Değer Kaybı & Kontrol Rehberi
          </button>
          <button
            onClick={() => setActiveTab("specs")}
            className={`px-3.5 py-1.5 rounded-lg font-semibold transition ${
              activeTab === "specs"
                ? "bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-sm"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            4. Teknik Özellikler & Donanım
          </button>
        </div>

        {/* Yazdırılabilir Doküman Alanı */}
        <div
          id="printable-valuation-report"
          className="overflow-y-auto p-6 sm:p-8 space-y-6 text-slate-100 bg-slate-900 print-page"
        >
          {/* BÖLÜM 1: PİYASA DEĞERLENDİRME ÖZETİ */}
          <div className={activeTab === "all" || activeTab === "certificate" ? "space-y-5" : "hidden print:block space-y-5"}>
            {/* Başlık ve Antet */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between border-b-2 border-amber-500/40 pb-5 gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-2xl font-black tracking-wider text-amber-400 uppercase">
                    OtoPiyasa AI
                  </span>
                  <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-300 uppercase tracking-widest border border-amber-500/30">
                    Algoritmik Piyasa Değerlendirmesi
                  </span>
                </div>
                <h1 className="mt-1 text-lg sm:text-xl font-black text-[var(--text)]">
                  ARAÇ PİYASA DEĞERLENDİRME VE FİYAT ANALİZ RAPORU
                </h1>
                <p className="text-xs text-slate-400">
                  İlan sitelerinden toplanan verilerle hazırlanan regresyon raporu
                </p>
              </div>

              <div className="text-left sm:text-right text-xs text-slate-400 space-y-1 bg-slate-950/60 p-3 rounded-xl border border-slate-800 min-w-[200px]">
                <p>
                  <span className="font-semibold text-slate-300">Rapor No:</span>{" "}
                  <span className="font-mono text-amber-400 font-bold">{reportId}</span>
                </p>
                <p>
                  <span className="font-semibold text-slate-300">Tarih / Saat:</span>{" "}
                  {reportDate}, {reportTime}
                </p>
              </div>
            </div>

            {/* Araç Kimlik Kartı */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-4 space-y-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Araç Kimlik & Temel Bilgiler
              </h2>
              <div>
                <h3 className="text-lg font-bold text-[var(--text)] leading-snug">{car.title}</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {car.city} {car.address ? `• ${car.address}` : ""}
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-800/80 text-xs">
                <div>
                  <span className="text-slate-500 block">Marka / Model</span>
                  <span className="font-semibold text-slate-200">
                    {car.brand} {car.model}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Model Yılı</span>
                  <span className="font-semibold text-slate-200">{car.year}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Kilometre</span>
                  <span className="font-semibold text-slate-200">
                    {formatNumber(car.mileage)} km
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Kasa Tipi</span>
                  <span className="font-semibold text-slate-200">
                    {car.features?.bodyType || "—"}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Yakıt Türü</span>
                  <span className="font-semibold text-slate-200">
                    {car.features?.fuelType || "—"}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Vites Tipi</span>
                  <span className="font-semibold text-slate-200">
                    {car.features?.transmission || "—"}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Motor Gücü</span>
                  <span className="font-semibold text-slate-200">
                    {horsepowerText(car.features, car.sourceSite) ?? "—"}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Motor Hacmi</span>
                  <span className="font-semibold text-slate-200">
                    {formatEngineVolume(car.features?.engineSize)}
                  </span>
                </div>
              </div>
            </div>

            {/* Fiyat Değerlendirmesi & Piyasa Konumu */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-5 space-y-3">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  {fairPosition ? "Adil Piyasa Değeri" : hasMarketAverage ? "Aktif İlan Ortalaması" : "Tahmini Piyasa Değeri"}
                </span>
                <div>
                  <p className="text-3xl font-black text-amber-400">
                    {hasReference ? formatPrice(avgPrice) : "—"}
                  </p>
                  <p className="text-xs text-slate-400 mt-1">
                    {!hasReference
                      ? "Benzer ilan yetersiz; tahmin yapılamadı"
                      : fairPosition
                      ? "Model yılı, kilometre, hasar durumu ve donanıma göre; ilan sayfasındaki göstergeyle aynı hesap"
                      : hasMarketAverage
                        ? car.marketBasisLabel
                          ? `Benzer ilanların medyanı (${car.marketBasisLabel.toLocaleLowerCase("tr-TR")})`
                          : car.marketFamilyLabel
                          ? `Model ailesi ortalaması: ${car.marketFamilyLabel}`
                          : "Aynı marka, model ve yıldaki aktif ilanların ortalaması"
                        : "Referans: kendi ilan verimizle eğitilen fiyat tahmini"}
                  </p>
                  {priceRange && (fairPosition || (!hasMarketAverage && predictedPrice)) && (
                    <p className="mt-2 text-xs leading-relaxed text-slate-300">
                      Olası aralık: <span className="font-semibold">{formatPriceRange(priceRange.low50, priceRange.high50)}</span> (her 2
                      benzer ilandan 1&apos;i), {formatPriceRange(priceRange.low80, priceRange.high80)} (her 5 ilandan 4&apos;ü)
                    </p>
                  )}
                </div>
                <div className="text-xs text-slate-400 pt-2 border-t border-slate-800/80">
                  Hesap dayanağı:{" "}
                  <span className="font-semibold text-slate-300">
                    {!hasReference
                      ? "—"
                      : fairPosition
                      ? `${fairN} emsal ilan (regresyon)`
                      : hasMarketAverage
                        ? `${car.marketListingCount} ${car.marketBasisLabel ? "benzer" : "aktif"} ilan`
                        : "Regresyon modeli (yaş, kilometre, hasar, donanım)"}
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-5 space-y-3">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  İlan Fiyat Analizi & Durumu
                </span>
                <div>
                  <p className="text-2xl font-bold text-slate-200">
                    İlan Fiyatı: {formatPrice(car.price)}
                  </p>
                  <div
                    className={`inline-flex items-center mt-2 px-2.5 py-1 rounded-lg text-xs font-bold border ${marketStatusBadge.color}`}
                  >
                    {marketStatusBadge.label}
                  </div>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  {marketStatusBadge.desc}
                </p>
              </div>
            </div>

            {/* Kullanıcı Beyanı (Hasar / Boya Durumu) */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Boya & Değişen Durumu (Kullanıcı / İlan Beyanı)
                </h2>
                <span
                  className={`text-xs px-2.5 py-0.5 rounded font-bold ${
                    car.damageFlag
                      ? "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                      : "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                  }`}
                >
                  {recordBadge}
                </span>
              </div>

              {car.paintChange && (
                <div className="text-xs text-slate-300 bg-slate-900 p-3 rounded-lg border border-slate-800">
                  <strong className="text-slate-400">Beyan Edilen Durum:</strong> {car.paintChange}
                </div>
              )}

              {damagedPartsList.length > 0 ? (
                <div>
                  <p className="text-xs text-slate-400 mb-2 font-semibold">
                    İşlem Görmüş Parçalar ({damagedPartsList.length} Adet):
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                    {damagedPartsList.map((part, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between bg-slate-900 border border-slate-800 px-3 py-1.5 rounded"
                      >
                        <span className="text-slate-200 font-medium">{part.name}</span>
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                            part.state === "Değişmiş"
                              ? "bg-rose-500/20 text-rose-300"
                              : part.state === "Boyanmış"
                              ? "bg-orange-500/20 text-orange-300"
                              : "bg-amber-500/20 text-amber-300"
                          }`}
                        >
                          {part.state}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-400 italic">
                  {car.damageFlag
                    ? `${recordBadge}; parça bazlı boya/değişen dökümü girilmemiş.`
                    : car.paintChange
                      ? "Parça bazlı boya/değişen dökümü yok; yukarıdaki durum ilanın özet beyanıdır."
                      : "Boya/değişen bilgisi verilmemiş."}
                </p>
              )}
            </div>
          </div>

          {/* BÖLÜM 2: PAZARDAKİ EMSAL İLANLAR MATRİSİ */}
          <div className={activeTab === "all" || activeTab === "comparables" ? "rounded-xl border border-slate-800 bg-slate-950/40 p-4 sm:p-5 space-y-4" : "hidden print:block rounded-xl border border-slate-800 bg-slate-950/40 p-4 sm:p-5 space-y-4"}>
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-amber-400">
                  Bölüm 2: Pazardaki En Yakın Emsal İlanlar Matrisi
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Kurumsal ve bireysel ilan sitelerinden eşleştirilen en yakın {comparables.length || 0} emsal araç
                </p>
              </div>
              <span className="text-xs font-semibold text-slate-400">
                {comparables.length} Emsal Listelendi
              </span>
            </div>

            {comparables.length > 0 ? (
              <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="border-b border-slate-800 text-slate-400 uppercase tracking-wider bg-slate-950/60">
                    <tr>
                      <th className="px-3.5 py-2.5">Emsal İlan Başlığı</th>
                      <th className="px-3.5 py-2.5 whitespace-nowrap">Yıl</th>
                      <th className="px-3.5 py-2.5 whitespace-nowrap">Kilometre</th>
                      <th className="px-3.5 py-2.5 whitespace-nowrap">Şehir</th>
                      <th className="px-3.5 py-2.5 text-right whitespace-nowrap">İlan Fiyatı</th>
                      <th className="px-3.5 py-2.5 text-right whitespace-nowrap">İlan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 text-slate-300">
                    {comparables.slice(0, 12).map((comp) => {
                      const compUrl = `https://otopiyasa.app/cars/${comp._id}`;
                      return (
                        <tr key={comp._id} className="hover:bg-slate-900/50 transition">
                          <td className="px-3.5 py-2.5 font-medium text-slate-200 max-w-[280px]">
                            <a
                              href={compUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="break-words hover:text-amber-300 transition"
                            >
                              {comp.title}
                            </a>
                          </td>
                          <td className="px-3.5 py-2.5 whitespace-nowrap">{comp.year}</td>
                          <td className="px-3.5 py-2.5 whitespace-nowrap">{formatNumber(comp.mileage)} km</td>
                          <td className="px-3.5 py-2.5 text-slate-400 whitespace-nowrap">{comp.city || "Türkiye"}</td>
                          <td className="px-3.5 py-2.5 text-right font-bold text-amber-300 whitespace-nowrap">
                            {formatPrice(comp.price)}
                          </td>
                          <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                            <a
                              href={compUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded bg-amber-500/15 border border-amber-500/30 px-2 py-1 text-[11px] font-bold text-amber-300 hover:bg-amber-500/25 transition shadow-sm print:bg-amber-100 print:text-amber-900 print:border-amber-400"
                            >
                              İlana Git
                              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                                <polyline points="15 3 21 3 21 9" />
                                <line x1="10" y1="14" x2="21" y2="3" />
                              </svg>
                            </a>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-slate-400 italic p-3 bg-slate-900 rounded-lg">
                Bu araç segmenti için anlık filtreye uyan doğrudan emsal bulunamadı. Genel regresyon modeli referans alınmıştır.
              </p>
            )}
          </div>

          {/* BÖLÜM 3: 12 AYLIK DEĞER KAYBI & SATIN ALMA ÖNCESİ KONTROL REHBERİ */}
          <div className={activeTab === "all" || activeTab === "advisory" ? "space-y-4" : "hidden print:block space-y-4"}>
            {/* Model Tavsiyesi (Varsa) */}
            {modelAdvisory && (
              <div
                className={`rounded-xl border p-4 sm:p-5 space-y-2 ${
                  modelAdvisory.severity === "warning"
                    ? "border-amber-500/40 bg-amber-500/10"
                    : "border-sky-500/40 bg-sky-500/10"
                }`}
              >
                <div className="flex items-center gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">
                    Satın Alma Öncesi Uzman Kontrol Önerisi ({modelAdvisory.title})
                  </h3>
                </div>
                <p className="text-xs text-slate-200 leading-relaxed">
                  {modelAdvisory.advice}
                </p>
                <div className="text-[11px] font-semibold text-amber-200/90 pt-1 border-t border-amber-500/20">
                  <strong>Öncelikli Kontrol:</strong> {modelAdvisory.checkItem}
                </div>
              </div>
            )}

            {/* 12 Aylık Amortisman & Değer Eğrisi */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-4 sm:p-5 space-y-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Bölüm 3: 12 Aylık Tahmini Amortisman & Değer Projeksiyonu
              </h2>
              <p className="text-xs text-slate-400">
                {yearlyLoss != null
                  ? `Bu model ilanlarda pratikte yılda ortalama %${formatNumber(yearlyLoss)} değer kaybediyor (yaşın etkisi + yılda ~15 bin km; Değer Kaybı sayfasıyla aynı hesap). Fiyat artışı (enflasyon) hesaba katılmaz.`
                  : yearlyLoss === null
                    ? "Bu model için değer kaybını hesaplayacak kadar ilan yok; projeksiyon gösterilmiyor."
                    : "Modelin değer kaybı oranı okunuyor…"}
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                {depreciationMonths.map((item, idx) => (
                  <div
                    key={idx}
                    className="bg-slate-900 border border-slate-800 p-3 rounded-xl text-center"
                  >
                    <span className="text-[11px] text-slate-400 block font-medium">
                      {item.label}
                    </span>
                    <span className="text-sm font-bold text-[var(--text)] block mt-0.5">
                      {formatPrice(item.val)}
                    </span>
                    <span className="text-[10px] text-slate-500 block mt-0.5">
                      {item.note}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Satıcıya / eksperde sorulacaklar: ilandaki bilgilerden (bkz. lib/buyer-checklist.ts). Eskiden her araçta aynı 5 soru vardı. */}
            {checklist.length > 0 && (
              <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-4 sm:p-5 space-y-3 print-avoid-break">
                <div>
                  <h2 className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                    Satıcıya ve Eksperde Sorulacaklar
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Araçtaki bilgilere göre seçildi; her maddenin altında nedeni yazıyor.
                  </p>
                </div>
                <BuyerChecklistList items={checklist} />
              </div>
            )}
          </div>

          {/* BÖLÜM 4: FABRİKA TEKNİK ÖZELLİKLERİ VE KAPSAMLI DONANIM MATRİSİ */}
          <div className={activeTab === "all" || activeTab === "specs" ? "rounded-xl border border-slate-800 bg-slate-950/40 p-4 sm:p-5 space-y-6" : "hidden print:block rounded-xl border border-slate-800 bg-slate-950/40 p-4 sm:p-5 space-y-6"}>
            {/* Üst Başlık & Rozet */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-sky-400">
                  Bölüm 4: Fabrika Teknik Özellikleri & Kapsamlı Donanım Matrisi
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Motor dinamikleri, hızlanma/kapasite verileri ve doğrulanmış güvenlik/konfor donanımları
                </p>
              </div>
              {techSpecs.specSource === "web" ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-3 py-1 text-[11px] font-bold text-emerald-300">
                  ✓ Marka Resmi Sitesinden Doğrulandı
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/15 border border-sky-500/30 px-3 py-1 text-[11px] font-bold text-sky-300">
                  ℹ Fabrika Kataloğu & Dinamik Model
                </span>
              )}
            </div>

            {/* Kısım A: Motor Performansı & Boyutlar */}
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">
                Motor Performansı & Ölçüler
              </h3>
              <p className="mb-2 text-[10px] leading-relaxed text-slate-500">
                Önünde “~” olan değer doğrulanmamış tahmindir. Düz değer ilanın kendisinde, aynı marka, model ve motordaki başka
                ilanlarda ya da marka resmi sitesinde yazar.
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="rounded-lg border border-slate-800/80 bg-slate-900/60 p-3">
                  <span className="text-slate-400 block text-[11px]">0-100 km/s Hızlanma</span>
                  <span className="text-base font-bold text-[var(--text)] mt-1 block">
                    {techSpecs.acceleration ? `${tm("acceleration")}${techSpecs.acceleration} sn` : "—"}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {isCertainSpec(techSpecs, "acceleration") ? "Fabrika test verisi" : "Doğrulanmamış tahmin"}
                  </span>
                </div>

                <div className="rounded-lg border border-slate-800/80 bg-slate-900/60 p-3">
                  <span className="text-slate-400 block text-[11px]">Azami Hız</span>
                  <span className="text-base font-bold text-[var(--text)] mt-1 block">
                    {techSpecs.topSpeed ? `${tm("topSpeed")}${techSpecs.topSpeed} km/s` : "—"}
                  </span>
                  <span className="text-[10px] text-slate-500">Maksimum sürat limiti</span>
                </div>

                <div className="rounded-lg border border-slate-800/80 bg-slate-900/60 p-3">
                  <span className="text-slate-400 block text-[11px]">Maksimum Tork</span>
                  <span className="text-base font-bold text-amber-300 mt-1 block">
                    {techSpecs.torque ? `${tm("torque")}${techSpecs.torque} Nm` : "—"}
                  </span>
                  <span className="text-[10px] text-slate-500">Dönme momenti</span>
                </div>

                <div className="rounded-lg border border-slate-800/80 bg-slate-900/60 p-3">
                  <span className="text-slate-400 block text-[11px]">Motor Gücü</span>
                  <span className="text-base font-bold text-emerald-300 mt-1 block">
                    {horsepowerText(car.features, car.sourceSite) ?? "—"}
                  </span>
                  <span className="text-[10px] text-slate-500">Beygir gücü</span>
                </div>

                <div className="rounded-lg border border-slate-800/80 bg-slate-900/60 p-3">
                  <span className="text-slate-400 block text-[11px]">Bagaj Hacmi</span>
                  <span className="text-base font-bold text-[var(--text)] mt-1 block">
                    {techSpecs.trunkCapacity ? `${tm("trunkCapacity")}${techSpecs.trunkCapacity} L` : "—"}
                  </span>
                  <span className="text-[10px] text-slate-500">Yükleme kapasitesi</span>
                </div>

                <div className="rounded-lg border border-slate-800/80 bg-slate-900/60 p-3">
                  <span className="text-slate-400 block text-[11px]">Yakıt Deposu / Batarya</span>
                  <span className="text-base font-bold text-[var(--text)] mt-1 block">
                    {techSpecs.fuelTank ? `${tm("fuelTank")}${techSpecs.fuelTank}` : "—"}
                  </span>
                  <span className="text-[10px] text-slate-500">Menzil kapasitesi</span>
                </div>

                <div className="rounded-lg border border-slate-800/80 bg-slate-900/60 p-3">
                  <span className="text-slate-400 block text-[11px]">Boş Ağırlık</span>
                  <span className="text-base font-bold text-[var(--text)] mt-1 block">
                    {techSpecs.curbWeight ? `${tm("curbWeight")}${techSpecs.curbWeight} kg` : "—"}
                  </span>
                  <span className="text-[10px] text-slate-500">Net araç kütlesi</span>
                </div>

                <div className="rounded-lg border border-slate-800/80 bg-slate-900/60 p-3">
                  <span className="text-slate-400 block text-[11px]">Çekiş & Şanzıman</span>
                  <span className="text-sm font-semibold text-slate-200 mt-1 block">
                    {car.features?.drivetrain || "—"} • {car.features?.transmission || "—"}
                  </span>
                  <span className="text-[10px] text-slate-500">Aktarma organı</span>
                </div>
              </div>
            </div>

            {/* Kısım B: Donanım ve Güvenlik Özellikleri Matrisi */}
            <div className="space-y-4 pt-2 border-t border-slate-800/80">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Donanım & Güvenlik Özellikleri
                </h3>
                <div className="flex flex-wrap items-center gap-2.5 text-[10px] text-slate-400 bg-slate-900/80 px-2.5 py-1 rounded-lg border border-slate-800">
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> ✓ Var / ✕ Yok: kesin
                  </span>
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-400/70">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400/50" /> ~: tahmin
                  </span>
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-slate-500" /> Bilinmiyor
                  </span>
                </div>
              </div>
              <p className="text-[10px] leading-relaxed text-slate-500">
                Kesin değer ilanın kendi açıklamasından ya da yasal zorunluluktan gelir (2016 ve sonrası otomobilde ESP ve lastik basınç
                uyarısı). “~Var %62”: ilanda yazmıyor ama aynı paketteki (aynı motor ve donanım paketi, model yılı ±1) ilanların %62’si
                yazıyor. Diğer “~” değerler paket adı ya da model yılı kuralından gelen, doğrulanmamış tahminlerdir.
              </p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {equipmentCategories.map((cat) => (
                  <div
                    key={cat.id}
                    className="rounded-xl border border-slate-800/90 bg-slate-900/60 p-4 space-y-2.5 print-avoid-break"
                  >
                    <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                      <span className="text-xs font-bold text-amber-300 uppercase tracking-wide">
                        {cat.title}
                      </span>
                      <span className="text-[10px] text-slate-400 font-medium">
                        {cat.items.filter((i) => i.status === "var" && isCertainEquipmentSource(i.source)).length} kesin ·{" "}
                        {cat.items.filter((i) => i.status === "var" && !isCertainEquipmentSource(i.source)).length} tahmini / {cat.items.length}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      {cat.items.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between bg-slate-950/60 border border-slate-800/70 px-2.5 py-1.5 rounded-lg"
                        >
                          <span className="mr-1 min-w-0 break-words text-[11px] font-medium text-slate-200">
                            {item.name}
                          </span>
                          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ${equipmentBadgeClass(item)}`}>
                            {equipmentBadgeText(item)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* YASAL SORUMLULUK REDDİ (HER ZAMAN GÖRÜNÜR) */}
          <div className="border-t border-slate-800 pt-5 space-y-3">
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="text-[10px] text-slate-400 leading-relaxed max-w-xl">
                <strong className="text-slate-300">Yasal Bilgilendirme ve Sorumluluk Reddi:</strong>
                <br />
                Bu rapor fiziki araç muayenesi, mekanik ekspertiz veya TSE belgeli ekspertiz raporu yerine geçmez. Kullanıcının ve ilan sitelerinin beyan ettiği verilere dayanarak, ilan sitelerinden toplanan veriler ve regresyon modeli üzerinden üretilmiş algoritmik bir piyasa fiyat rehberidir. Karar destek amaçlıdır.
              </div>

              {/* Modern Analitik Doğrulama Rozeti */}
              <div className="flex items-center gap-3 border border-white/10 rounded-xl px-4 py-2.5 bg-white/[0.03] text-slate-300 shadow-sm">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                    <path d="m9 12 2 2 4-4" />
                  </svg>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    OtoPiyasa AI
                  </p>
                  <p className="text-xs font-bold text-[var(--text)]">
                    Piyasa Analiz Modeli
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  ) : null;

  return (
    <>
      <button
        onClick={() => setIsOpen(true)}
        className="btn btn-secondary"
        title="Bu aracın piyasa ve fiyat değerlendirme raporunu görüntüle/yazdır"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="16" y1="13" x2="8" y2="13" />
          <line x1="16" y1="17" x2="8" y2="17" />
          <polyline points="10 9 9 9 8 9" />
        </svg>
        <span>Değerleme raporu</span>
      </button>

      {mounted && typeof document !== "undefined" && modalElement
        ? createPortal(modalElement, document.body)
        : null}
    </>
  );
}
