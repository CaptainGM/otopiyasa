import { Schema, models, model } from "mongoose";

/**
 * Radar taramasının su çizgisi: bir sonraki tarama bu andan (biraz örtüşerek) sonra eklenen ilanlara bakar.
 * Tek belge (_id "sweep"). lastStats yönetim panelinde ve sağlık denetiminde "radar çalışıyor mu" sorusunu yanıtlar.
 */
const RadarStateSchema = new Schema(
  {
    _id: { type: String, required: true },
    lastSweepAt: { type: Date },
    lastRunBy: { type: String, default: "" },
    lastStats: { type: Schema.Types.Mixed, default: undefined },
  },
  { timestamps: true }
);

export const RadarState = models.RadarState || model("RadarState", RadarStateSchema);
