import { Schema, models, model } from "mongoose";

/**
 * Donanım motorunun "bilinmiyor" bıraktığı öğeler için AI'nın (Gemini) tahmini. Anahtar PAKET + MODEL YILIdır
 * ("arabam:fiat-egea-1-4-fire-easy|2019"); paketi bilinmeyen (üye) ilanda "car:<ilan no>". Aynı paketteki iki ilan böylece aynı
 * tahmini görür: eski önbellek ilan başınaydı ve AI'ya pazarlama başlığı gidiyordu, aynı paketteki ilanlar farklı cevap alıyordu.
 * Motor her istekte yeniden çalışır: bir öğe sonradan ilan metni, paket payı ya da kuralla çözülürse buradaki tahmin okunmaz
 * (bkz. src/app/api/compare/equipment-ai/route.ts).
 */
const EquipmentGuessSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    /** itemId -> present (true/false). */
    guesses: { type: Map, of: Boolean, default: {} },
    model: { type: String, default: "" },
    createdAt: { type: Date, default: Date.now },
  },
  { timestamps: false }
);

export const EquipmentGuess = models.EquipmentGuess || model("EquipmentGuess", EquipmentGuessSchema);
