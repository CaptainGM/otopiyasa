/** Kart yüklenirken yerini tutar: boş ekran yerine sayfanın dolduğunu gösterir (ilan listesi, benzer ilanlar). */
export function CarCardSkeleton() {
  return (
    <div className="card overflow-hidden" aria-hidden>
      <div className="aspect-[16/10] animate-pulse bg-white/5" />
      <div className="space-y-3 p-4">
        <div className="h-3 w-1/3 animate-pulse rounded bg-white/10" />
        <div className="h-4 w-2/3 animate-pulse rounded bg-white/10" />
        <div className="h-3 w-full animate-pulse rounded bg-white/5" />
        <div className="h-6 w-1/2 animate-pulse rounded bg-white/10" />
      </div>
    </div>
  );
}
