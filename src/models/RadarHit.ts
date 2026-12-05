import { Schema, models, model } from "mongoose";

/**
 * Bir radarın yakaladığı ilan. (sub, car) tekildir: aynı ilan için aynı radardan ikinci bildirim gitmez; tarama birden
 * fazla makinede (sunucudaki motor, evdeki bilgisayar) aynı anda çalışsa da bildirimi yalnızca kaydı ilk yazan gönderir.
 * Kayıtlar 60 gün sonra kendiliğinden silinir (eşleşme geçmişi ekranı için yeterli).
 */
const RadarHitSchema = new Schema(
  {
    sub: { type: Schema.Types.ObjectId, ref: "Subscription", required: true },
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    car: { type: Schema.Types.ObjectId, ref: "Car", required: true },
    /** new: yeni ilan; price: fiyatı düşüp kritere giren ilan. */
    kind: { type: String, enum: ["new", "price"], default: "new" },
    price: { type: Number },
    oldPrice: { type: Number },
    emailed: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

RadarHitSchema.index({ sub: 1, car: 1 }, { unique: true });
RadarHitSchema.index({ sub: 1, createdAt: -1 });
RadarHitSchema.index({ sub: 1, emailed: 1 });
RadarHitSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 24 * 60 * 60 });

export const RadarHit = models.RadarHit || model("RadarHit", RadarHitSchema);
