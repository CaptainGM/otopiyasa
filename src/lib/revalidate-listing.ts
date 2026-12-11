import { revalidatePath } from "next/cache";
import { invalidateCache } from "@/lib/cache";

/** İlan sayfasının ilan belgesini tuttuğu sunucu önbelleği kaydı (1 dk taze + bayat pencere). */
export function carDocCacheKey(id: unknown): string {
  return `car-doc:${String(id)}`;
}

/**
 * İlan sayfası önbellekte (30 dk) durduğu için ilan değişince (onay, düzenleme, satıldı, silme, arşiv)
 * sayfayı hemen yenile; aksi hâlde eski hâli yarım saat görünürdü. İlan belgesinin sunucu önbelleği de silinir: silinmezse
 * yeniden çizilen sayfa son 1 dakikada okunmuş eski belgeyi kullanır (ör. yönetici sayfayı açıp hemen "Kaynakta kontrol et"e
 * basınca "Kaynakta son kontrol" yine eski tarihte kalıyordu).
 */
export function revalidateListing(id: unknown): void {
  invalidateCache(carDocCacheKey(id));
  try {
    revalidatePath(`/cars/${String(id)}`);
  } catch {
    // betiklerden (Next dışından) çağrılırsa sessizce geç
  }
}
