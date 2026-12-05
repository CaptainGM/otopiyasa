import mongoose, { Schema, models, model } from "mongoose";

/**
 * Radar ölçütleri: ana sayfadaki arama filtreleriyle aynı adlar (bkz. lib/car-query.ts buildCarQuery). Eşleşme aynı sorgu
 * kurucusuyla yapılır; "radarın yakaladığı" ile "aramada görünen" ilanlar aynı kuralla seçilir.
 */
const RadarFiltersSchema = new Schema(
  {
    q: String,
    brand: String,
    model: String,
    city: String,
    color: String,
    yearMin: Number,
    yearMax: Number,
    priceMin: Number,
    priceMax: Number,
    mileageMin: Number,
    mileageMax: Number,
    seller: { type: String, enum: ["galeriden", "bireysel"] },
    noDamage: Boolean,
    fuelType: String,
    transmission: String,
    vehicleClass: String,
    /** below: piyasa değerinin altında; deal: "fırsat" ölçütündeki ilanlar (bkz. lib/market-fair.ts). */
    market: { type: String, enum: ["below", "deal"] },
  },
  { _id: false }
);

/**
 * Kullanıcının radarı (kind "radar": kriterine uyan yeni ilan / kritere giren fiyat düşüşü) ya da piyasa ortalaması
 * alarmı (kind "avg"). Eski kayıtlarda yalnızca brand/model/maxPrice/targetAvgPrice alanları vardı; okurken
 * lib/radar-filters.ts radarFiltersOf ile yeni biçime çevrilir.
 */
const SubscriptionSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    email: { type: String, required: true },
    kind: { type: String, enum: ["radar", "avg"], default: "radar" },
    name: { type: String, default: "" },
    filters: { type: RadarFiltersSchema, default: undefined },
    // Eski alanlar (geriye dönük uyum: eski mobil sürümler bunları gönderir ve okur).
    brand: { type: String },
    model: { type: String },
    yearMin: { type: Number },
    yearMax: { type: Number },
    maxPrice: { type: Number },
    targetAvgPrice: { type: Number, default: null },
    /** Bildirim kanalları: uygulama içi bildirim her zaman yazılır; push (web + mobil) ve e-posta seçilebilir. */
    notifyPush: { type: Boolean, default: true },
    notifyEmail: { type: Boolean, default: false },
    /** Yayındaki bir ilanın fiyatı düşüp kritere girince de haber ver. */
    includePriceDrops: { type: Boolean, default: true },
    active: { type: Boolean, default: true },
    lastNotifiedAt: { type: Date, default: null },
    lastEmailAt: { type: Date, default: null },
    hitCount: { type: Number, default: 0 },
    lastHitAt: { type: Date, default: null },
    /** Günlük push sınırı (Europe/Istanbul günü): geniş bir radar telefonu bildirime boğmasın. */
    pushDay: { type: String, default: "" },
    pushCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

SubscriptionSchema.index({ active: 1, kind: 1 });
SubscriptionSchema.index({ brand: 1, model: 1, maxPrice: 1 });

export const Subscription = models.Subscription || model("Subscription", SubscriptionSchema);

export type SubscriptionDocument = mongoose.InferSchemaType<typeof SubscriptionSchema> & {
  _id: mongoose.Types.ObjectId;
};
