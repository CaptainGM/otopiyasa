import { Schema, models, model } from "mongoose";

/**
 * Aynı paketteki ilanların donanım istatistiği (bkz. src/lib/package-equipment.ts). Anahtar: kaynak + kaynağın paket anahtarı
 * ("arabam:fiat-egea-1-4-fire-easy") ve model yılı. n: metni olan farklı ilan sayısı (aynı açıklama bir kez sayılır);
 * f: donanım kimliği → [ilan metninde "var" yazan, "yok" yazan]. Motor günde bir yeniden hesaplar.
 */
const PackageEquipmentSchema = new Schema(
  {
    k: { type: String, required: true },
    y: { type: Number, required: true },
    n: { type: Number, required: true },
    f: { type: Schema.Types.Mixed, default: {} },
    at: { type: Date, default: Date.now },
  },
  { versionKey: false, minimize: false }
);

PackageEquipmentSchema.index({ k: 1, y: 1 }, { unique: true });
PackageEquipmentSchema.index({ at: 1 });

export const PackageEquipment = models.PackageEquipment || model("PackageEquipment", PackageEquipmentSchema);
