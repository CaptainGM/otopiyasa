"use client";

import { Icon } from "@/components/Icon";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { FUEL_TYPES } from "@/lib/normalize-fuel";
import {
  SELL_COLORS,
  BODY_TYPES,
  PROVINCES,
  districtsOf,
  formatNumberInput,
  parseNumberInput,
} from "@/lib/form-options";
import {
  parseEngineSize,
  parseSellDamage,
  priceGuard,
  SELL_DAMAGE_LABELS,
  SELL_DAMAGE_OPTIONS,
  type SellDamage,
} from "@/lib/sell-estimate";
import { SellEstimateCard, type EstimateView } from "@/components/SellEstimateCard";

const CURRENT_YEAR = new Date().getFullYear();
const TRANSMISSIONS = ["Manuel", "Otomatik"] as const;
/** Fiyat aralığı isteğinin debounce süresi: yazarken her tuşta sunucuya gitmemek için. */
const ESTIMATE_DELAY_MS = 500;

interface Props {
  initial?: Record<string, string | number | string[]>;
  listingId?: string;
  brands?: string[];
  brandModels?: Record<string, string[]>;
}

export function SellForm({ initial, listingId, brands = [], brandModels = {} }: Props) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ status: string; reason?: string } | null>(null);

  const [images, setImages] = useState<string[]>(
    Array.isArray(initial?.images) ? (initial!.images as string[]) : []
  );
  const [imgLoading, setImgLoading] = useState(false);

  const init = (k: string) => (initial?.[k] !== undefined ? String(initial[k]) : "");
  const [selectedBrand, setSelectedBrand] = useState(init("brand") || "");
  const availableModels = selectedBrand && brandModels[selectedBrand] ? brandModels[selectedBrand] : [];
  const initialModel = init("model");
  const [selectedModel, setSelectedModel] = useState(initialModel);
  const [customModel, setCustomModel] = useState(
    initialModel && availableModels.length > 0 && !availableModels.includes(initialModel) ? initialModel : ""
  );
  const [isCustomModel, setIsCustomModel] = useState(
    initialModel ? (availableModels.length === 0 || !availableModels.includes(initialModel)) : false
  );

  const [year, setYear] = useState(init("year"));
  const [fuel, setFuel] = useState(init("fuelType"));
  const [transmission, setTransmission] = useState(init("transmission"));
  const [damage, setDamage] = useState<SellDamage | "">(parseSellDamage(init("damage")) ?? "");
  const [engine, setEngine] = useState(initial?.engineSize ? String(initial.engineSize).replace(".", ",") : "");

  const [price, setPrice] = useState(formatNumberInput(init("price")));
  const [mileage, setMileage] = useState(formatNumberInput(init("mileage")));
  const [minOffer, setMinOffer] = useState(formatNumberInput(init("minOffer")));
  const [province, setProvince] = useState(init("city"));
  const [district, setDistrict] = useState(init("district"));

  const priceValue = parseNumberInput(price);
  const minOfferValue = parseNumberInput(minOffer);
  const mileageValue = parseNumberInput(mileage);
  // Model alanı metin kutusuysa (özel model ya da marka seçilmemiş) yazılan değer, listedeyse seçilen değer geçerlidir.
  const modelValue = isCustomModel || availableModels.length === 0 ? customModel.trim() : selectedModel.trim();
  const isElectric = fuel === "Elektrik";
  const engineParsed = isElectric ? { ok: true as const, value: null } : parseEngineSize(engine);

  const minOfferTooHigh = minOfferValue > 0 && priceValue > 0 && minOfferValue > priceValue;

  // Fiyat aralığı: fiyat istek anahtarında yok (yalnızca araç özellikleri belirler). Anahtar değişmedikçe istek atılmaz.
  const estimateRequest =
    selectedBrand && modelValue && Number.isInteger(Number(year)) && Number(year) >= 1950 && Number(year) <= CURRENT_YEAR + 1 &&
    mileageValue > 0 && fuel && transmission && damage && engineParsed.ok
      ? {
          brand: selectedBrand,
          model: modelValue,
          year: Number(year),
          mileage: mileageValue,
          fuelType: fuel,
          transmission,
          engineSize: engineParsed.value,
          damage,
          excludeId: listingId ?? null,
        }
      : null;
  const estimateKey = estimateRequest ? JSON.stringify(estimateRequest) : "";

  const [estimate, setEstimate] = useState<{ key: string; view: EstimateView }>({ key: "", view: { status: "idle" } });

  useEffect(() => {
    if (!estimateKey) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setEstimate({ key: estimateKey, view: { status: "loading" } });
      try {
        const res = await fetch("/api/sell/estimate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: estimateKey,
          signal: controller.signal,
        });
        const data = await res.json();
        if (!res.ok) {
          setEstimate({ key: estimateKey, view: { status: "error", error: data.error || "Fiyat aralığı alınamadı." } });
          return;
        }
        setEstimate({ key: estimateKey, view: { status: "ready", data } });
      } catch {
        if (!controller.signal.aborted) {
          setEstimate({ key: estimateKey, view: { status: "error", error: "Fiyat aralığı alınamadı." } });
        }
      }
    }, ESTIMATE_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [estimateKey]);

  // Görünen görünüm yalnızca mevcut anahtarla eşleşiyorsa kullanılır: eski aralık yeni bilgiye yapıştırılmaz.
  // Anahtar var ama henüz yanıt yoksa (zamanlayıcı bekleniyor) "yükleniyor" gösterilir.
  const view: EstimateView = !estimateKey
    ? { status: "idle" }
    : estimate.key === estimateKey
      ? estimate.view
      : { status: "loading" };
  const guard =
    view.status === "ready" && view.data && priceValue > 0
      ? priceGuard(priceValue, view.data, { damageKnown: view.data.damageKnown })
      : null;

  async function fileToDataUrl(file: File): Promise<string> {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
    const w = Math.round(bitmap.width * scale);
    const h = Math.round(bitmap.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, w, h);
    return canvas.toDataURL("image/jpeg", 0.82);
  }

  async function handleFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []).filter((f) =>
      /image\/(png|jpe?g|webp)/.test(f.type)
    );
    if (files.length === 0) return;
    setImgLoading(true);
    try {
      const dataUrls = await Promise.all(files.slice(0, 12).map(fileToDataUrl));
      setImages((prev) => [...prev, ...dataUrls].slice(0, 12));
    } finally {
      setImgLoading(false);
      e.target.value = "";
    }
  }

  function removeImage(i: number) {
    setImages((prev) => prev.filter((_, idx) => idx !== i));
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (minOfferTooHigh) {
      setError("Kabul ettiğin en düşük teklif, ilan fiyatından yüksek olamaz.");
      return;
    }
    if (!modelValue) {
      setError("Lütfen aracın modelini seçin veya yazın.");
      return;
    }
    if (!engineParsed.ok) {
      setError(engineParsed.error);
      return;
    }
    if (!damage) {
      setError("Hasar durumunu seç.");
      return;
    }
    // Yayın şartı: en az bir fotoğraf (sunucu da denetler; burada gönderimden önce söylenir).
    if (images.length === 0) {
      setError("En az bir fotoğraf eklenmelidir.");
      return;
    }
    setLoading(true);
    setError("");
    setResult(null);

    const fd = new FormData(e.currentTarget);

    const payload = {
      brand: selectedBrand || fd.get("brand"),
      model: modelValue,
      year: Number(year),
      price: priceValue,
      mileage: mileageValue,
      city: province,
      district,
      contactPhone: fd.get("contactPhone"),
      minOffer: minOfferValue,
      fuelType: fuel,
      transmission,
      bodyType: fd.get("bodyType"),
      color: fd.get("color"),
      description: fd.get("description"),
      damage,
      engineSize: engineParsed.value,
      images,
    };

    try {
      const res = await fetch(listingId ? `/api/listings/${listingId}` : "/api/listings", {
        method: listingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "İlan gönderilemedi.");
        return;
      }
      setResult({ status: data.status, reason: data.reason });
      if (data.status === "approved") {
        setTimeout(() => {
          router.push("/profile");
          router.refresh();
        }, 1600);
      }
    } catch {
      setError("Sunucuya bağlanılamadı.");
    } finally {
      setLoading(false);
    }
  }

  const g = (k: string) => (initial?.[k] !== undefined ? String(initial[k]) : "");

  if (result?.status === "approved") {
    return (
      <div className="card space-y-2 p-8 text-center">
        <Icon name="check" size={40} strokeWidth={2} className="mx-auto text-[var(--cheap)]" />
        <p className="font-semibold text-emerald-300">İlanın yayınlandı!</p>
        <p className="text-sm text-slate-400">Profil sayfana yönlendiriliyorsun…</p>
      </div>
    );
  }

  const blocked = guard?.level === "block";

  return (
    <form onSubmit={handleSubmit} className="card space-y-5 p-6">
      {result?.status === "rejected" && (
        <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-sm text-rose-200">
          İlanın yayınlanamadı: {result.reason}
          <br />
          Bilgileri düzeltip tekrar gönderebilirsin. (Sana e-posta da gönderdik.)
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        {/* Marka Seçimi */}
        <div>
          <label className="label" htmlFor="brand">Marka</label>
          <select
            id="brand"
            name="brand"
            className="select"
            value={selectedBrand}
            onChange={(e) => {
              const newBrand = e.target.value;
              setSelectedBrand(newBrand);
              setSelectedModel("");
              setCustomModel("");
              const models = brandModels[newBrand] || [];
              setIsCustomModel(models.length === 0);
            }}
            required
          >
            <option value="">Marka Seçiniz</option>
            {brands.map((b) => (
              <option key={b} value={b}>{b}</option>
            ))}
          </select>
        </div>

        {/* Model Seçimi / Özel Model Yazma */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="label mb-0" htmlFor="model">Model</label>
            {availableModels.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const next = !isCustomModel;
                  setIsCustomModel(next);
                  if (next) setSelectedModel("__custom__");
                  else setSelectedModel(availableModels[0] || "");
                }}
                className="text-xs text-amber-400 hover:text-amber-300 transition underline cursor-pointer"
              >
                {isCustomModel ? "← Listeden Seç" : "Listede Yok / Kendin Yaz"}
              </button>
            )}
          </div>

          {isCustomModel || availableModels.length === 0 ? (
            <input
              id="model"
              name="model"
              type="text"
              className="input"
              value={customModel}
              onChange={(e) => setCustomModel(e.target.value)}
              placeholder="Örn. A3 Sportback, Taycan vb."
              required
            />
          ) : (
            <select
              id="model"
              name="model"
              className="select"
              value={selectedModel}
              onChange={(e) => {
                if (e.target.value === "__custom__") {
                  setIsCustomModel(true);
                  setSelectedModel("");
                } else {
                  setSelectedModel(e.target.value);
                }
              }}
              required
            >
              <option value="">Model Seçiniz</option>
              {availableModels.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
              <option value="__custom__">Diğer (Modeli Kendin Yaz...)</option>
            </select>
          )}
        </div>

        <div>
          <label className="label" htmlFor="year">Yıl</label>
          <input
            id="year"
            name="year"
            type="number"
            className="input"
            min={1950}
            max={CURRENT_YEAR + 1}
            value={year}
            onChange={(e) => setYear(e.target.value)}
            required
          />
        </div>

        <NumberField
          label="Fiyat (₺)"
          value={price}
          onChange={setPrice}
          placeholder="1.600.000"
          required
        />
        <NumberField
          label="Kilometre"
          value={mileage}
          onChange={setMileage}
          placeholder="125.000"
          required
        />

        <div>
          <label className="label" htmlFor="province">İl</label>
          <select
            id="province"
            className="select"
            value={province}
            onChange={(e) => {
              setProvince(e.target.value);
              setDistrict("");
            }}
            required
          >
            <option value="">Seçiniz</option>
            {PROVINCES.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="district">İlçe</label>
          <select
            id="district"
            className="select"
            value={district}
            onChange={(e) => setDistrict(e.target.value)}
            disabled={!province}
          >
            <option value="">{province ? "Seçiniz" : "Önce il seç"}</option>
            {districtsOf(province).map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="label" htmlFor="fuelType">Yakıt</label>
          <select
            id="fuelType"
            name="fuelType"
            className="select"
            value={fuel}
            onChange={(e) => setFuel(e.target.value)}
            required
          >
            <option value="">Seçiniz</option>
            {FUEL_TYPES.map((f) => (
              <option key={f} value={f}>{f}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="transmission">Vites</label>
          <select
            id="transmission"
            name="transmission"
            className="select"
            value={transmission}
            onChange={(e) => setTransmission(e.target.value)}
            required
          >
            <option value="">Seçiniz</option>
            {TRANSMISSIONS.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </div>

        {!isElectric && (
          <div>
            <label className="label" htmlFor="engineSize">Motor hacmi (litre) — isteğe bağlı</label>
            <input
              id="engineSize"
              name="engineSize"
              type="text"
              inputMode="decimal"
              className="input"
              value={engine}
              onChange={(e) => setEngine(e.target.value)}
              placeholder="1,6"
            />
            <p className="mt-1 text-xs text-slate-500">
              Girilirse benzer ilanlar daha dar seçilir. Boş bırakılırsa aralık daha geniş emsallerle hesaplanır.
            </p>
          </div>
        )}

        <div className={isElectric ? "" : "sm:col-span-2"}>
          <label className="label" htmlFor="damage">Hasar durumu</label>
          <select
            id="damage"
            name="damage"
            className="select"
            value={damage}
            onChange={(e) => setDamage(parseSellDamage(e.target.value) ?? "")}
            required
          >
            <option value="">Seçiniz</option>
            {SELL_DAMAGE_OPTIONS.map((option) => (
              <option key={option} value={option}>{SELL_DAMAGE_LABELS[option]}</option>
            ))}
          </select>
          <p className="mt-1 text-xs text-slate-500">
            Tramer kaydı da hasar kaydıdır. Emin değilsen tramer kaydını kontrol et.
          </p>
        </div>

        <Select label="Kasa Tipi" name="bodyType" options={BODY_TYPES} defaultValue={g("bodyType")} />
        <Select label="Renk" name="color" options={SELL_COLORS} defaultValue={g("color")} />
      </div>

      <SellEstimateCard view={view} damage={damage} guard={guard} />

      <Field label="İletişim Telefonu" name="contactPhone" defaultValue={g("contactPhone")} required placeholder="05xx xxx xx xx" />

      <div>
        <NumberField
          label="Kabul ettiğin en düşük teklif (₺) — isteğe bağlı"
          value={minOffer}
          onChange={setMinOffer}
          placeholder="Boş bırakırsan sınırı biz belirleriz"
        />
        <p className="mt-1 text-xs text-slate-500">
          Bu tutarın altındaki teklifler sana hiç ulaşmaz. Alıcılar bu sınırı ilan sayfasında görür.
        </p>
        {minOfferTooHigh && (
          <p className="mt-1 text-xs text-red-400">
            En düşük teklif ({minOffer} ₺), ilan fiyatından ({price} ₺) yüksek olamaz.
          </p>
        )}
      </div>

      <div>
        <label className="label">Fotoğraflar (png/jpg — telefondan/bilgisayardan yükle)</label>
        <div className="flex flex-wrap gap-3">
          {images.map((src, i) => (
            <div key={i} className="relative h-20 w-28 overflow-hidden rounded-lg border border-white/10">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt={`Fotoğraf ${i + 1}`} className="h-full w-full object-cover" />
              <button
                type="button"
                onClick={() => removeImage(i)}
                aria-label="Fotoğrafı kaldır"
                className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-xs text-white"
              >
                ✕
              </button>
            </div>
          ))}
          {images.length < 12 && (
            <label className="flex h-20 w-28 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-white/20 text-xs text-slate-400 transition hover:border-amber-400/40 hover:text-amber-300">
              <span className="text-lg leading-none">＋</span>
              {imgLoading ? "Yükleniyor…" : "Fotoğraf ekle"}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                onChange={handleFiles}
                className="hidden"
              />
            </label>
          )}
        </div>
        <p className="mt-1 text-xs text-slate-500">
          En az 1, en fazla 12 fotoğraf. Fotoğraflar cihazında küçültülüp güvenle yüklenir.
        </p>
      </div>

      <div>
        <label className="label" htmlFor="description">Açıklama</label>
        <textarea
          id="description"
          name="description"
          defaultValue={g("description")}
          className="input min-h-[120px]"
          placeholder="Aracın durumu, bakımları, ekstra donanımlar…"
          required
          minLength={5}
        />
      </div>

      {error && <p className="text-sm text-rose-300">{error}</p>}

      <button type="submit" disabled={loading || blocked} className="btn btn-primary w-full">
        {loading ? "Denetleniyor…" : blocked ? "Fiyatı düzelt" : listingId ? "İlanı Güncelle" : "İlanı Yayınla"}
      </button>
    </form>
  );
}

function Field({
  label, name, type = "text", defaultValue, required, min, max, placeholder,
}: {
  label: string; name: string; type?: string; defaultValue?: string;
  required?: boolean; min?: number; max?: number; placeholder?: string;
}) {
  return (
    <div>
      <label className="label" htmlFor={name}>{label}</label>
      <input
        id={name} name={name} type={type} defaultValue={defaultValue}
        required={required} min={min} max={max} placeholder={placeholder}
        className="input"
      />
    </div>
  );
}

function Select({
  label, name, options, defaultValue,
}: {
  label: string; name: string; options: string[]; defaultValue?: string;
}) {
  return (
    <div>
      <label className="label" htmlFor={name}>{label}</label>
      <select id={name} name={name} defaultValue={defaultValue} className="select">
        {options.map((o) => (
          <option key={o} value={o}>{o}</option>
        ))}
      </select>
    </div>
  );
}


function NumberField({
  label,
  value,
  onChange,
  placeholder,
  required,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
}) {
  return (
    <div>
      <label className="label">{label}</label>
      <input
        className="input"
        inputMode="numeric"
        value={value}
        onChange={(e) => onChange(formatNumberInput(e.target.value))}
        placeholder={placeholder}
        required={required}
      />
    </div>
  );
}
