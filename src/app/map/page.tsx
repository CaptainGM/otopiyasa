import Link from "next/link";
import { ListingsMap } from "@/components/ListingsMap";

export const metadata = {
  title: "Harita | OtoPiyasa",
  description: "Satılık araç ilanlarını Türkiye haritası üzerinde keşfedin.",
};

// 6 saatte bir (ISR yazma limiti; kümeler saatler içinde anlamlı değişmez, ilan listesi açılınca canlı yüklenir).
export const revalidate = 21600;

/**
 * Harita verisi artık sunucu bileşeninden DEĞİL, `/api/map` üzerinden KÜMELENMİŞ
 * olarak gelir. Eskiden 5511 ilanın tamamı (başlık/görsel/fiyat) sayfaya gömülüp
 * 5511 Leaflet işareti çiziliyordu; sayfa bu yüzden çok ağırdı.
 */
export default async function MapPage() {
  return (
    <div className="space-y-5 pb-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-[var(--text)]">İlan haritası</h1>
          <p className="mt-1 max-w-2xl text-sm text-[var(--muted)]">Bir ile dokun, ilçelerini ve oradaki araçları gör.</p>
        </div>
        <div className="segmented text-sm">
          <Link href="/">Liste</Link>
          <span aria-current="true">Harita</span>
        </div>
      </div>
      <ListingsMap />
    </div>
  );
}
