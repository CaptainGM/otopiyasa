"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { PushToggle } from "@/components/PushToggle";
import { FormattedNumberInput } from "@/components/FormattedNumberInput";
import { CarThumb } from "@/components/CarThumb";
import { fuelTypes, transmissions } from "@/lib/seed-data";
import { VEHICLE_CLASSES } from "@/lib/vehicle-scope";
import { COLORS } from "@/lib/derive-specs";
import { formatPrice, formatRelativeTr } from "@/lib/utils";
import { compactTl, MAX_RADARS_PER_USER, radarLabel, radarSearchHref, sanitizeRadarFilters } from "@/lib/radar-filters";
import type { RadarDTO } from "@/lib/radar";
import type { Car } from "@/types";

type FormState = Record<FormKey, string>;
type FormKey =
  | "q"
  | "brand"
  | "model"
  | "city"
  | "color"
  | "yearMin"
  | "yearMax"
  | "priceMin"
  | "priceMax"
  | "mileageMax"
  | "seller"
  | "fuelType"
  | "transmission"
  | "vehicleClass"
  | "market"
  | "noDamage";

const FORM_KEYS: FormKey[] = [
  "q",
  "brand",
  "model",
  "city",
  "color",
  "yearMin",
  "yearMax",
  "priceMin",
  "priceMax",
  "mileageMax",
  "seller",
  "fuelType",
  "transmission",
  "vehicleClass",
  "market",
  "noDamage",
];

interface HitItem {
  kind: "new" | "price";
  price: number | null;
  oldPrice: number | null;
  at: string | null;
  car: Car;
}

interface HitState {
  loading: boolean;
  items: HitItem[];
  removed: number;
  error: string;
}

interface Preview {
  loading: boolean;
  active: number | null;
  lastWeek: number | null;
}

function emptyForm(): FormState {
  return Object.fromEntries(FORM_KEYS.map((k) => [k, ""])) as FormState;
}

function formFromPrefill(prefill: Record<string, string>): FormState {
  const form = emptyForm();
  for (const key of FORM_KEYS) if (prefill[key]) form[key] = prefill[key];
  if (!form.market && prefill.firsat === "1") form.market = "deal";
  if (form.market !== "below" && form.market !== "deal") form.market = "";
  form.noDamage = prefill.noDamage === "true" ? "true" : "";
  return form;
}

function formQuery(form: FormState): string {
  const params = new URLSearchParams();
  for (const key of FORM_KEYS) if (form[key]) params.set(key, form[key]);
  return params.toString();
}

const sum = (n: number | null | undefined) => (typeof n === "number" ? n.toLocaleString("tr-TR") : "—");

/** Son 7 günde düşen ilan sayısından kabaca bildirim sıklığı. */
function cadence(lastWeek: number | null): string {
  if (lastWeek === null) return "";
  if (lastWeek === 0) return "Son 7 günde bu ölçüte uyan yeni ilan düşmedi; bildirim seyrek gelir.";
  const perDay = lastWeek / 7;
  if (perDay < 1) return `Son 7 günde ${lastWeek} yeni ilan düştü: haftada birkaç bildirim beklenir.`;
  return `Son 7 günde ${lastWeek.toLocaleString("tr-TR")} yeni ilan düştü: günde yaklaşık ${Math.round(perDay).toLocaleString("tr-TR")} eşleşme.`;
}

export function RadarManager({
  initialRadars,
  brands,
  brandModels,
  cities,
  prefill,
  focusId,
}: {
  initialRadars: RadarDTO[];
  brands: string[];
  brandModels: Record<string, string[]>;
  cities: string[];
  prefill: Record<string, string>;
  focusId: string;
}) {
  const [radars, setRadars] = useState<RadarDTO[]>(initialRadars);
  const [form, setForm] = useState<FormState>(() => formFromPrefill(prefill));
  const [name, setName] = useState("");
  const [notifyPush, setNotifyPush] = useState(true);
  const [notifyEmail, setNotifyEmail] = useState(false);
  const [includePriceDrops, setIncludePriceDrops] = useState(true);
  const [moreOpen, setMoreOpen] = useState(() => ["q", "color", "vehicleClass", "seller", "mileageMax"].some((k) => !!prefill[k]));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [preview, setPreview] = useState<Preview>({ loading: false, active: null, lastWeek: null });
  const [hits, setHits] = useState<Record<string, HitState>>({});
  const [openId, setOpenId] = useState("");
  const [rowError, setRowError] = useState<Record<string, string>>({});

  const [avgBrand, setAvgBrand] = useState("");
  const [avgModel, setAvgModel] = useState("");
  const [avgTarget, setAvgTarget] = useState("");
  const [avgSaving, setAvgSaving] = useState(false);
  const [avgMessage, setAvgMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const radarList = radars.filter((r) => r.kind === "radar");
  const avgList = radars.filter((r) => r.kind === "avg");
  const atLimit = radars.length >= MAX_RADARS_PER_USER;

  const query = formQuery(form);
  const check = useMemo(() => sanitizeRadarFilters(Object.fromEntries(new URLSearchParams(query))), [query]);
  const models = (form.brand && brandModels[form.brand]) || [];
  const avgModels = (avgBrand && brandModels[avgBrand]) || [];

  const set = (key: FormKey, value: string) =>
    setForm((prev) => ({ ...prev, [key]: value, ...(key === "brand" ? { model: "" } : {}) }));

  // Canlı önizleme: şu an uyan ilan sayısı + son 7 günde düşen (yazmayı bitirmesini bekler).
  useEffect(() => {
    if (!check.ok) {
      setPreview({ loading: false, active: null, lastWeek: null });
      return;
    }
    const controller = new AbortController();
    setPreview((p) => ({ ...p, loading: true }));
    const timer = setTimeout(() => {
      fetch(`/api/radar/preview?${query}`, { signal: controller.signal })
        .then((res) => res.json())
        .then((data) => setPreview({ loading: false, active: data.active ?? null, lastWeek: data.lastWeek ?? null }))
        .catch((error) => {
          if ((error as Error)?.name !== "AbortError") setPreview({ loading: false, active: null, lastWeek: null });
        });
    }, 450);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, check.ok]);

  async function loadHits(id: string) {
    setHits((prev) => ({ ...prev, [id]: { loading: true, items: prev[id]?.items ?? [], removed: 0, error: "" } }));
    try {
      const res = await fetch(`/api/radar/${id}/hits`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Eşleşmeler yüklenemedi.");
      setHits((prev) => ({ ...prev, [id]: { loading: false, items: data.items ?? [], removed: data.removed ?? 0, error: "" } }));
    } catch (error) {
      setHits((prev) => ({ ...prev, [id]: { loading: false, items: [], removed: 0, error: (error as Error).message } }));
    }
  }

  function toggleHits(id: string) {
    if (openId === id) {
      setOpenId("");
      return;
    }
    setOpenId(id);
    loadHits(id);
  }

  // Bildirimden gelindiyse (/radar?r=<id>) o radarın eşleşmeleri açık gelsin.
  const focused = useRef(false);
  useEffect(() => {
    if (focused.current || !focusId) return;
    focused.current = true;
    if (!initialRadars.some((r) => r._id === focusId)) return;
    setOpenId(focusId);
    loadHits(focusId);
    requestAnimationFrame(() => document.getElementById(`radar-${focusId}`)?.scrollIntoView({ behavior: "smooth", block: "start" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId]);

  async function createRadar(event: React.FormEvent) {
    event.preventDefault();
    if (!check.ok || saving) return;
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/radar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filters: Object.fromEntries(new URLSearchParams(query)),
          name,
          notifyPush,
          notifyEmail,
          includePriceDrops,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Radar kurulamadı.");
      setRadars((prev) => [data.radar as RadarDTO, ...prev]);
      setName("");
      setMessage({ tone: "ok", text: "Radar kuruldu. Uyan ilan düşünce web'de ve mobil uygulamada haber vereceğiz." });
    } catch (error) {
      setMessage({ tone: "error", text: (error as Error).message });
    } finally {
      setSaving(false);
    }
  }

  async function createAvgAlert(event: React.FormEvent) {
    event.preventDefault();
    if (avgSaving) return;
    setAvgSaving(true);
    setAvgMessage(null);
    try {
      const res = await fetch("/api/radar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "avg", filters: { brand: avgBrand, model: avgModel }, targetAvgPrice: avgTarget, notifyPush: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Alarm kurulamadı.");
      setRadars((prev) => [data.radar as RadarDTO, ...prev]);
      setAvgTarget("");
      setAvgMessage({ tone: "ok", text: "Alarm kuruldu." });
    } catch (error) {
      setAvgMessage({ tone: "error", text: (error as Error).message });
    } finally {
      setAvgSaving(false);
    }
  }

  async function patch(id: string, change: Partial<Pick<RadarDTO, "active" | "notifyPush" | "notifyEmail" | "includePriceDrops">>) {
    const before = radars.find((r) => r._id === id);
    if (!before) return;
    setRowError((prev) => ({ ...prev, [id]: "" }));
    setRadars((prev) => prev.map((r) => (r._id === id ? { ...r, ...change } : r)));
    try {
      const res = await fetch(`/api/radar/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(change),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Kaydedilemedi.");
      setRadars((prev) => prev.map((r) => (r._id === id ? (data.radar as RadarDTO) : r)));
    } catch (error) {
      setRadars((prev) => prev.map((r) => (r._id === id ? before : r)));
      setRowError((prev) => ({ ...prev, [id]: (error as Error).message }));
    }
  }

  async function remove(id: string) {
    if (!window.confirm("Bu radar silinsin mi? Eşleşme geçmişi de silinir.")) return;
    setRowError((prev) => ({ ...prev, [id]: "" }));
    try {
      const res = await fetch(`/api/radar/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Silinemedi.");
      setRadars((prev) => prev.filter((r) => r._id !== id));
      if (openId === id) setOpenId("");
    } catch (error) {
      setRowError((prev) => ({ ...prev, [id]: (error as Error).message }));
    }
  }

  const draftLabel = check.ok ? radarLabel(check.filters) : "";

  return (
    <div className="space-y-6 py-6 sm:py-8">
      <header className="space-y-2">
        <p className="eyebrow">Radar</p>
        <h1 className="flex items-start gap-2 font-display text-2xl font-semibold sm:text-3xl">
          <Icon name="radar" size={26} className="mt-1 shrink-0 text-amber-300" />
          Aradığın araç ilana düşünce haber verelim
        </h1>
        <p className="max-w-2xl text-sm text-slate-400">
          Ölçütünü kaydet; yeni ilanlar dakikada bir kontrol edilir. Uyan ilan düştüğünde ya da takip ettiğin ölçüte giren bir
          ilanın fiyatı düştüğünde bildirim web’de ve mobil uygulamada anında gelir.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <form onSubmit={createRadar} className="card space-y-4 p-4 sm:p-5">
          <div>
            <h2 className="font-display text-lg font-semibold">Yeni radar kur</h2>
            <p className="text-xs text-slate-500">En az bir ölçüt seç. Ana sayfadaki aramayla aynı kurallar geçerli.</p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2 sm:col-span-1">
              <label className="label" htmlFor="r-brand">Marka</label>
              <select id="r-brand" className="select" value={form.brand} onChange={(e) => set("brand", e.target.value)}>
                <option value="">Tümü</option>
                {brands.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="label" htmlFor="r-model">Model</label>
              <select
                id="r-model"
                className="select"
                value={form.model}
                onChange={(e) => set("model", e.target.value)}
                disabled={!form.brand || models.length === 0}
              >
                <option value="">{form.brand ? "Tümü" : "Önce marka seç"}</option>
                {models.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="r-priceMin">Min fiyat</label>
              <FormattedNumberInput id="r-priceMin" value={form.priceMin} onChange={(v) => set("priceMin", v)} placeholder="500.000 ₺" />
            </div>
            <div>
              <label className="label" htmlFor="r-priceMax">Maks fiyat</label>
              <FormattedNumberInput id="r-priceMax" value={form.priceMax} onChange={(v) => set("priceMax", v)} placeholder="1.500.000 ₺" />
            </div>
            <div>
              <label className="label" htmlFor="r-yearMin">Min yıl</label>
              <input id="r-yearMin" type="number" inputMode="numeric" className="input" value={form.yearMin} onChange={(e) => set("yearMin", e.target.value)} placeholder="2018" />
            </div>
            <div>
              <label className="label" htmlFor="r-yearMax">Maks yıl</label>
              <input id="r-yearMax" type="number" inputMode="numeric" className="input" value={form.yearMax} onChange={(e) => set("yearMax", e.target.value)} placeholder="2024" />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="label" htmlFor="r-city">Şehir</label>
              <select id="r-city" className="select" value={form.city} onChange={(e) => set("city", e.target.value)}>
                <option value="">Tümü</option>
                {cities.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="label" htmlFor="r-mileageMax">Maks km</label>
              <FormattedNumberInput id="r-mileageMax" value={form.mileageMax} onChange={(v) => set("mileageMax", v)} placeholder="150.000 km" />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="label" htmlFor="r-fuel">Yakıt</label>
              <select id="r-fuel" className="select" value={form.fuelType} onChange={(e) => set("fuelType", e.target.value)}>
                <option value="">Tümü</option>
                {fuelTypes.map((f) => (
                  <option key={f} value={f}>{f}</option>
                ))}
              </select>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="label" htmlFor="r-trans">Vites</label>
              <select id="r-trans" className="select" value={form.transmission} onChange={(e) => set("transmission", e.target.value)}>
                <option value="">Tümü</option>
                {transmissions.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <p className="label mb-0">Fiyat koşulu</p>
            <div className="flex flex-wrap gap-2">
              {[
                { value: "", label: "Hepsi" },
                { value: "below", label: "Piyasa değerinin altında" },
                { value: "deal", label: "Yalnızca fırsatlar" },
              ].map((opt) => (
                <button
                  key={opt.value || "all"}
                  type="button"
                  aria-pressed={form.market === opt.value}
                  className={`chip ${form.market === opt.value ? "chip-active" : ""}`}
                  onClick={() => set("market", opt.value)}
                >
                  {opt.label}
                </button>
              ))}
              <button
                type="button"
                aria-pressed={form.noDamage === "true"}
                className={`chip ${form.noDamage === "true" ? "chip-active" : ""}`}
                onClick={() => set("noDamage", form.noDamage === "true" ? "" : "true")}
              >
                Hasarsız
              </button>
            </div>
            {form.market === "below" && (
              <p className="text-xs text-slate-500">Emsallerine göre hesaplanan piyasa değerinin en az %5 altındaki ilanlar (en az 3 emsal).</p>
            )}
            {form.market === "deal" && (
              <p className="text-xs text-slate-500">Sitedeki fırsat rozetini alan ilanlar: 2015 ve sonrası, piyasa değerinin %10–40 altı, ağır hasarsız.</p>
            )}
          </div>

          <div>
            <button type="button" className="btn btn-ghost -ml-2 text-sm" onClick={() => setMoreOpen((v) => !v)} aria-expanded={moreOpen}>
              <Icon name={moreOpen ? "close" : "plus"} size={15} />
              {moreOpen ? "Ek ölçütleri gizle" : "Ek ölçütler"}
              <span className="hidden text-xs font-normal text-[var(--faint)] sm:inline">anahtar kelime, renk, araç tipi, satıcı</span>
            </button>
            {moreOpen && (
              <div className="mt-3 grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <label className="label" htmlFor="r-q">Anahtar kelime</label>
                  <input id="r-q" className="input" value={form.q} onChange={(e) => set("q", e.target.value)} placeholder="ör. sunroof, 1.6 dizel, M Sport" maxLength={60} />
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label className="label" htmlFor="r-color">Renk</label>
                  <select id="r-color" className="select" value={form.color} onChange={(e) => set("color", e.target.value)}>
                    <option value="">Tümü</option>
                    {COLORS.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label className="label" htmlFor="r-class">Araç tipi</label>
                  <select id="r-class" className="select" value={form.vehicleClass} onChange={(e) => set("vehicleClass", e.target.value)}>
                    <option value="">Tümü</option>
                    {VEHICLE_CLASSES.map((c) => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                  </select>
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label className="label" htmlFor="r-seller">Satıcı</label>
                  <select id="r-seller" className="select" value={form.seller} onChange={(e) => set("seller", e.target.value)}>
                    <option value="">Tümü</option>
                    <option value="galeriden">Galeriden</option>
                    <option value="bireysel">Bireysel</option>
                  </select>
                </div>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-soft)] p-3 text-sm">
            {!check.ok ? (
              <p className="text-slate-400">{check.error}</p>
            ) : (
              <div className="space-y-1">
                <p className="break-words font-medium text-slate-200">{draftLabel}</p>
                <p className="text-slate-400">
                  {preview.loading ? "Sayılıyor…" : `Şu an ${sum(preview.active)} ilan uyuyor.`}{" "}
                  <Link href={radarSearchHref(check.filters)} className="text-amber-300 underline-offset-2 hover:underline">
                    Uyanları gör
                  </Link>
                </p>
                {!preview.loading && preview.lastWeek !== null && <p className="text-xs text-slate-500">{cadence(preview.lastWeek)}</p>}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div>
              <label className="label" htmlFor="r-name">Radar adı (isteğe bağlı)</label>
              <input id="r-name" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="ör. İlk arabam" />
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={notifyPush} onChange={(e) => setNotifyPush(e.target.checked)} />
              <span>Anlık bildirim (web ve mobil uygulama)</span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={notifyEmail} onChange={(e) => setNotifyEmail(e.target.checked)} />
              <span>E-posta özeti (en fazla 30 dakikada bir)</span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={includePriceDrops} onChange={(e) => setIncludePriceDrops(e.target.checked)} />
              <span>Fiyatı düşüp ölçütüme giren ilanları da bildir</span>
            </label>
          </div>

          {message && (
            <p className={`text-sm ${message.tone === "ok" ? "text-emerald-300" : "text-red-300"}`} role="status">
              {message.text}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3 border-t border-[var(--border)] pt-4">
            <button type="submit" className="btn btn-primary" disabled={!check.ok || saving || atLimit}>
              <Icon name="radar" size={16} />
              {saving ? "Kuruluyor…" : "Radarı kur"}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setForm(emptyForm())}>
              Temizle
            </button>
            {atLimit && <span className="text-xs text-amber-300">En fazla {MAX_RADARS_PER_USER} radar tutabilirsin; yeni kurmak için birini sil.</span>}
          </div>
        </form>

        <div className="space-y-4">
          <PushToggle description="Radar eşleşmeleri bu tarayıcıya da anında gelsin. Mobil uygulamada bildirim izni vermen yeterli." />

          <section className="card space-y-3 p-4 sm:p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-lg font-semibold">Radarlarım</h2>
              <span className="text-xs text-slate-500">
                {radarList.length} radar · en fazla {MAX_RADARS_PER_USER}
              </span>
            </div>
            {radarList.length === 0 && (
              <p className="text-sm text-slate-400">Henüz radarın yok. Soldaki formdan ölçütünü seçip kur; ana sayfadaki filtrelerden de “Radara ekle” diyebilirsin.</p>
            )}
            <ul className="space-y-3">
              {radarList.map((r) => {
                const h = hits[r._id];
                return (
                  <li key={r._id} id={`radar-${r._id}`} className={`rounded-xl border p-3 ${r.active ? "border-[var(--border)]" : "border-dashed border-[var(--border)] opacity-70"}`}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="break-words font-medium text-slate-100">{r.label}</p>
                        {r.name && <p className="break-words text-xs text-slate-500">{radarLabel(r.filters)}</p>}
                        <p className="text-xs text-slate-500">
                          {r.hitCount > 0 ? `${r.hitCount.toLocaleString("tr-TR")} eşleşme` : "Henüz eşleşme yok"}
                          {r.lastHitAt ? ` · son ${formatRelativeTr(r.lastHitAt)}` : ""}
                          {!r.active ? " · duraklatıldı" : ""}
                        </p>
                      </div>
                      <button
                        type="button"
                        className={`chip ${r.active ? "chip-active" : ""}`}
                        aria-pressed={r.active}
                        onClick={() => patch(r._id, { active: !r.active })}
                        title={r.active ? "Radarı duraklat" : "Radarı yeniden aç"}
                      >
                        {r.active ? "Açık" : "Duraklatıldı"}
                      </button>
                    </div>

                    <div className="mt-2 flex flex-wrap gap-2 text-xs">
                      <button type="button" className={`chip ${r.notifyPush ? "chip-active" : ""}`} aria-pressed={r.notifyPush} onClick={() => patch(r._id, { notifyPush: !r.notifyPush })}>
                        <Icon name="bell" size={13} /> Anlık
                      </button>
                      <button type="button" className={`chip ${r.notifyEmail ? "chip-active" : ""}`} aria-pressed={r.notifyEmail} onClick={() => patch(r._id, { notifyEmail: !r.notifyEmail })}>
                        E-posta
                      </button>
                      <button
                        type="button"
                        className={`chip ${r.includePriceDrops ? "chip-active" : ""}`}
                        aria-pressed={r.includePriceDrops}
                        onClick={() => patch(r._id, { includePriceDrops: !r.includePriceDrops })}
                      >
                        <Icon name="trendDown" size={13} /> Fiyatı düşenler
                      </button>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                      <button type="button" className="text-amber-300 hover:underline" onClick={() => toggleHits(r._id)} aria-expanded={openId === r._id}>
                        {openId === r._id ? "Eşleşmeleri gizle" : "Eşleşmeler"}
                      </button>
                      <Link href={r.searchHref} className="text-slate-300 hover:underline">
                        Aramada aç
                      </Link>
                      <button type="button" className="inline-flex items-center gap-1 text-red-300 hover:underline" onClick={() => remove(r._id)}>
                        <Icon name="trash" size={14} /> Sil
                      </button>
                    </div>
                    {rowError[r._id] && <p className="mt-1 text-xs text-red-300">{rowError[r._id]}</p>}

                    {openId === r._id && (
                      <div className="mt-3 space-y-2 border-t border-[var(--border)] pt-3">
                        {h?.loading && h.items.length === 0 && <p className="text-sm text-slate-500">Yükleniyor…</p>}
                        {h?.error && <p className="text-sm text-red-300">{h.error}</p>}
                        {h && !h.loading && !h.error && h.items.length === 0 && (
                          <p className="text-sm text-slate-500">
                            Bu radar henüz ilan yakalamadı. Uyan yeni ilan düşünce burada listelenir.
                            {h.removed > 0 ? ` (${h.removed} eşleşme yayından kalktı.)` : ""}
                          </p>
                        )}
                        {h?.items.map((item) => (
                          <Link key={item.car._id} href={`/cars/${item.car._id}`} className="flex gap-3 rounded-lg p-1.5 transition hover:bg-white/5">
                            <span className="relative h-16 w-24 shrink-0 overflow-hidden rounded-md bg-[var(--bg-soft)]">
                              <CarThumb src={item.car.imageUrl} fallbacks={item.car.images} alt={item.car.title} sizes="96px" />
                            </span>
                            <span className="min-w-0 flex-1 text-sm">
                              <span className="block break-words font-medium text-slate-100">{item.car.title}</span>
                              <span className="block text-slate-400">
                                {formatPrice(item.car.price)} · {item.car.year} · {item.car.mileage.toLocaleString("tr-TR")} km · {item.car.city}
                              </span>
                              <span className="block text-xs text-slate-500">
                                {item.kind === "price" && item.oldPrice ? `Fiyatı düştü (önce ${compactTl(item.oldPrice)}) · ` : "Yeni ilan · "}
                                {formatRelativeTr(item.at)}
                              </span>
                            </span>
                          </Link>
                        ))}
                        {h && h.removed > 0 && h.items.length > 0 && <p className="text-xs text-slate-500">{h.removed} eşleşme yayından kalktığı için listede yok.</p>}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="card space-y-3 p-4 sm:p-5">
            <div>
              <h2 className="font-display text-lg font-semibold">Ortalama fiyat alarmı</h2>
              <p className="text-xs text-slate-500">Bir model ailesinin piyasa ortalaması hedefinin altına inince haber verir (en fazla 3 günde bir).</p>
            </div>
            <form onSubmit={createAvgAlert} className="grid grid-cols-2 gap-3">
              <div className="col-span-2 sm:col-span-1">
                <label className="label" htmlFor="a-brand">Marka</label>
                <select
                  id="a-brand"
                  className="select"
                  value={avgBrand}
                  onChange={(e) => {
                    setAvgBrand(e.target.value);
                    setAvgModel("");
                  }}
                >
                  <option value="">Seç</option>
                  {brands.map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className="label" htmlFor="a-model">Model</label>
                <select id="a-model" className="select" value={avgModel} onChange={(e) => setAvgModel(e.target.value)} disabled={!avgBrand || avgModels.length === 0}>
                  <option value="">Tümü</option>
                  {avgModels.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className="label" htmlFor="a-target">Hedef ortalama</label>
                <FormattedNumberInput id="a-target" value={avgTarget} onChange={setAvgTarget} placeholder="1.200.000 ₺" />
              </div>
              <div className="col-span-2 flex items-end sm:col-span-1">
                <button type="submit" className="btn btn-secondary w-full justify-center" disabled={!avgBrand || !avgTarget || avgSaving || atLimit}>
                  {avgSaving ? "Kuruluyor…" : "Alarm kur"}
                </button>
              </div>
            </form>
            {avgMessage && <p className={`text-sm ${avgMessage.tone === "ok" ? "text-emerald-300" : "text-red-300"}`}>{avgMessage.text}</p>}
            {avgList.length > 0 && (
              <ul className="space-y-2">
                {avgList.map((r) => (
                  <li key={r._id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] p-3 text-sm">
                    <span className="min-w-0 flex-1 break-words">
                      <span className="font-medium text-slate-100">{[r.filters.brand, r.filters.model].filter(Boolean).join(" ")}</span>
                      <span className="text-slate-400"> · ortalama {r.targetAvgPrice ? compactTl(r.targetAvgPrice) : "—"} altına inince</span>
                    </span>
                    <span className="flex items-center gap-3">
                      <button type="button" className={`chip ${r.active ? "chip-active" : ""}`} aria-pressed={r.active} onClick={() => patch(r._id, { active: !r.active })}>
                        {r.active ? "Açık" : "Duraklatıldı"}
                      </button>
                      <button type="button" className="inline-flex items-center gap-1 text-red-300 hover:underline" onClick={() => remove(r._id)}>
                        <Icon name="trash" size={14} /> Sil
                      </button>
                    </span>
                    {rowError[r._id] && <p className="w-full text-xs text-red-300">{rowError[r._id]}</p>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
