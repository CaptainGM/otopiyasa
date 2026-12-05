/**
 * Arşiv sebebi gösterimi. Yöneticinin elle arşivlediği ilanlarda sebep eskiden "manuel: <yönetici e-postası>" diye
 * yazılıyordu ve ilan sayfasında herkese görünüyordu; artık "manuel: yönetici" yazılır, eski kayıtlar da burada
 * gizlenir. Kaynak sebepleri ("<kaynak>: 404" gibi) olduğu gibi kalır.
 */
export const MANUAL_ARCHIVE_REASON = "manuel: yönetici";

export function isManualArchive(reason: string | null | undefined): boolean {
  return /^manuel\b/i.test((reason || "").trim());
}

export function publicRemovedReason(reason: string | null | undefined): string {
  const text = (reason || "").trim();
  if (!text) return "";
  if (isManualArchive(text)) return "yönetici tarafından arşive alındı";
  // Başka bir sebebin içinde e-posta adresi geçerse de gösterilmez.
  return text.replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "").replace(/\s{2,}/g, " ").trim();
}
