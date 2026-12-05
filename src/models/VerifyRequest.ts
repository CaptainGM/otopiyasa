import mongoose, { Schema, Types } from "mongoose";

/**
 * Yöneticinin ilan sayfasındaki "Kaynakta kontrol et" isteği.
 *
 * Arabam ilan sayfası yalnızca Türkiye'deki gerçek bir tarayıcıdan açılabiliyor; yurtdışındaki web sunucusu her denemede
 * ~50 sn bekleyip "kontrol edilemedi" diyordu. Bu yüzden istek kuyruğa yazılır, evdeki bekçi (scripts/arabam-bekci.ts)
 * birkaç saniyede bir kuyruğa bakar, sayfayı açar ve sonucu buraya yazar. Kayıtlar bir gün sonra kendiliğinden silinir.
 */
export interface VerifyRequestResult {
  status: "active" | "gone" | "redirected" | "blocked" | "error";
  reason: string;
  archived: boolean;
  /** Canlı çıkıp fiyatı/bilgisi değişen ilan. */
  updated: boolean;
  /** Zayıf kanıt (yönlendirme döngüsü): ilan arşivlenmedi, bir sonraki kontrolde de aynıysa arşivlenir. */
  held?: boolean;
}

export interface VerifyRequestDoc {
  car: Types.ObjectId;
  status: "pending" | "running" | "done";
  requestedAt: Date;
  claimedAt?: Date;
  finishedAt?: Date;
  result?: VerifyRequestResult;
}

const VerifyRequestSchema = new Schema<VerifyRequestDoc>(
  {
    car: { type: Schema.Types.ObjectId, ref: "Car", required: true },
    status: { type: String, enum: ["pending", "running", "done"], default: "pending" },
    requestedAt: { type: Date, default: Date.now },
    claimedAt: Date,
    finishedAt: Date,
    result: {
      status: String,
      reason: String,
      archived: Boolean,
      updated: Boolean,
      held: Boolean,
    },
  },
  { timestamps: false }
);

VerifyRequestSchema.index({ status: 1, requestedAt: 1 });
VerifyRequestSchema.index({ car: 1, requestedAt: -1 });
VerifyRequestSchema.index({ requestedAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });

export const VerifyRequest =
  mongoose.models.VerifyRequest || mongoose.model<VerifyRequestDoc>("VerifyRequest", VerifyRequestSchema);
