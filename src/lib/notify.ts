import { Notification } from "@/models/Notification";

export type NotificationType = "comment" | "business" | "listing" | "offer" | "question" | "report" | "system" | "radar";

/** Push en fazla bu kadar beklenir: bildirimi tetikleyen istek (teklif, soru...) push servisinin yavaşlığıyla uzamasın. */
const PUSH_WAIT_MS = 4000;

/**
 * Uygulama içi bildirim yazar ve kaydın kimliğini döner (yazılamazsa null).
 *
 * push: true ise aynı bildirim telefona (FCM) ve tarayıcıya (web push) da gönderilir. Eskiden teklif, soru, ilan onayı
 * gibi bildirimler yalnızca uygulama içine yazılıyordu: mobil uygulama kapalıyken hiçbiri telefona düşmüyordu (yoklama
 * yalnızca uygulama açıkken çalışır). Bildirimin kimliği push yüküne de konur: mobil uygulama aynı bildirimi hem FCM'den
 * hem yoklamadan iki kez göstermez (bkz. mobile/lib/services/push_service.dart), tarayıcıda da üst üste binmez.
 */
export async function createNotification(params: {
  userId: string;
  type: NotificationType;
  title: string;
  body?: string;
  link?: string;
  push?: boolean;
}): Promise<string | null> {
  let id: string | null = null;
  try {
    const doc = await Notification.create({
      user: params.userId,
      type: params.type,
      title: params.title,
      body: params.body || "",
      link: params.link || "",
    });
    id = String(doc._id);
  } catch (error) {
    console.error("createNotification failed:", error);
    return null;
  }
  if (params.push) {
    try {
      const { sendPushToUsers } = await import("@/lib/web-push");
      await Promise.race([
        sendPushToUsers([params.userId], {
          title: params.title,
          body: (params.body || "").slice(0, 240),
          url: params.link || undefined,
          tag: id,
        }).catch((error) => console.warn("bildirim push'u gönderilemedi:", (error as Error)?.message || error)),
        new Promise((resolve) => setTimeout(resolve, PUSH_WAIT_MS)),
      ]);
    } catch (error) {
      console.warn("bildirim push'u gönderilemedi:", (error as Error)?.message || error);
    }
  }
  return id;
}
