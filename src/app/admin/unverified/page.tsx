import { notFound } from "next/navigation";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { AdminPageHead, Empty, fmt, LinkPager, Panel, trDate } from "@/components/admin/ui";
import { requireAdmin } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { Car } from "@/models/Car";
import { formatPrice, formatRelativeTr } from "@/lib/utils";
import {
  UNVERIFIED_ARABAM_FILTER,
  UNVERIFIED_PAGE_SIZE,
  UNVERIFIED_PROJECTION,
  describeVerifyStatus,
} from "@/lib/unverified-listings";

export const metadata = { title: "Kontrol edilmemiş ilanlar | OtoPiyasa" };
export const dynamic = "force-dynamic";

interface PageProps {
  searchParams: Promise<{ page?: string }>;
}

export default async function UnverifiedListingsPage({ searchParams }: PageProps) {
  const admin = await requireAdmin();
  if (!admin) notFound();

  const params = await searchParams;
  const currentPage = Math.max(1, Math.min(Number(params.page) || 1, 10_000));

  await connectDB();
  const [total, cars] = await Promise.all([
    Car.countDocuments(UNVERIFIED_ARABAM_FILTER),
    Car.find(UNVERIFIED_ARABAM_FILTER, UNVERIFIED_PROJECTION)
      .sort({ createdAt: 1, _id: 1 })
      .skip((currentPage - 1) * UNVERIFIED_PAGE_SIZE)
      .limit(UNVERIFIED_PAGE_SIZE)
      .lean(),
  ]);
  const totalPages = Math.max(1, Math.ceil(total / UNVERIFIED_PAGE_SIZE));

  return (
    <div className="space-y-5 pb-12">
      <AdminPageHead
        title="Kontrol edilmemiş ilanlar"
        note="Bekçinin kaynağında henüz hiç doğrulamadığı aktif ilanlar; sırası gelen buradan düşer. Kaynakta kaldırılmış ilanın bağlantısı arama sayfasına yönlenir, bekçi bunu görünce ilanı arşive alır."
      />
      <Panel icon="shield" title={`${fmt(total)} ilan bekliyor`} note="En uzun süredir bekleyen üstte." flush>
        {cars.length === 0 ? (
          <div className="px-4 pb-5 sm:px-5">
            <Empty icon="check" title="Kontrol bekleyen ilan kalmadı" />
          </div>
        ) : (
          <div className="overflow-x-auto border-t border-[var(--border)]">
            <table className="admin-table stack">
              <thead>
                <tr>
                  <th>İlan</th>
                  <th className="n">Fiyat</th>
                  <th className="n">Eklendi</th>
                  <th>Son deneme</th>
                  <th className="n">Kaynak</th>
                </tr>
              </thead>
              <tbody>
                {cars.map((car: any) => (
                  <tr key={car._id.toString()}>
                    <td className="sm:min-w-[260px]">
                      <Link href={`/cars/${car._id}`} className="font-semibold leading-snug [overflow-wrap:anywhere] hover:text-[var(--accent)]">
                        {car.title}
                      </Link>
                      <p className="text-xs text-[var(--muted)]">{[`${car.brand} ${car.model}`, car.year, car.city].filter(Boolean).join(", ")}</p>
                    </td>
                    <td className="n" data-label="Fiyat">
                      {car.price ? formatPrice(car.price) : "—"}
                    </td>
                    <td className="n text-[var(--muted)]" data-label="Eklendi">
                      {trDate(car.createdAt)}
                    </td>
                    <td data-label="Son deneme">
                      <span className={car.lastVerifyStatus === "gone-held" ? "text-[var(--pricey)]" : "text-[var(--muted)]"}>
                        {describeVerifyStatus(car.lastVerifyStatus, car.lastVerifyAttemptAt)}
                        {car.lastVerifyAttemptAt && `, ${formatRelativeTr(car.lastVerifyAttemptAt) || "az önce"}`}
                      </span>
                    </td>
                    <td className="n">
                      {car.listingUrl && (
                        <a href={car.listingUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">
                          Kaynağı aç
                          <Icon name="external" size={14} />
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <LinkPager page={currentPage} pages={totalPages} hrefFor={(page) => `/admin/unverified?page=${page}`} />
      </Panel>
    </div>
  );
}
