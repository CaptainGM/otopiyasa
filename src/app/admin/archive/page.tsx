import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { Car } from "@/models/Car";
import { escapeRegExp, formatPrice } from "@/lib/utils";
import { FallbackImage } from "@/components/FallbackImage";
import { Icon } from "@/components/Icon";
import { AdminPageHead, Empty, fmt, LinkPager, Panel, Pill, SOURCE_NAMES, trDate } from "@/components/admin/ui";

export const metadata = { title: "Piyasa arşivi | OtoPiyasa" };
export const dynamic = "force-dynamic";

interface ArchivePageProps {
  searchParams: Promise<{
    q?: string;
    brand?: string;
    city?: string;
    damage?: string;
    dateRange?: string;
    page?: string;
  }>;
}

export default async function AdminArchivePage({ searchParams }: ArchivePageProps) {
  const admin = await requireAdmin();
  if (!admin) notFound();

  const params = await searchParams;
  const q = params.q?.trim() || "";
  const brand = params.brand?.trim() || "";
  const city = params.city?.trim() || "";
  const damage = params.damage || "";
  const dateRange = params.dateRange || "";
  const currentPage = Math.max(1, Number(params.page) || 1);
  const pageSize = 20;

  await connectDB();

  // Filtreleme koşulları: Yalnızca status: 'removed' (arşivlenmiş/kaldırılmış) olanlar
  const filter: Record<string, any> = {
    status: "removed",
  };

  if (q) {
    filter.$or = [
      { title: { $regex: escapeRegExp(q), $options: "i" } },
      { brand: { $regex: escapeRegExp(q), $options: "i" } },
      { model: { $regex: escapeRegExp(q), $options: "i" } },
    ];
  }
  if (brand) {
    filter.brand = { $regex: `^${escapeRegExp(brand)}$`, $options: "i" };
  }
  if (city) {
    filter.city = { $regex: `^${escapeRegExp(city)}$`, $options: "i" };
  }
  if (damage === "yes") {
    filter.damageFlag = true;
  } else if (damage === "no") {
    filter.damageFlag = false;
  } else if (damage === "painted") {
    // $or'a değil $and'e eklenir: anahtar kelime aramasının $or'unu ezmesin.
    filter.$and = [
      {
        $or: [
          { paintChange: { $regex: "boya", $options: "i" } },
          { "damageParts.state": { $in: ["boyali", "lokal-boyali", "painted", "boyalı", "lokal"] } },
        ],
      },
    ];
  }

  if (dateRange === "24h") {
    filter.updatedAt = { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) };
  } else if (dateRange === "3d") {
    filter.updatedAt = { $gte: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) };
  } else if (dateRange === "7d") {
    filter.updatedAt = { $gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) };
  } else if (dateRange === "30d") {
    filter.updatedAt = { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) };
  }

  const [totalCount, cars, totalActiveCount] = await Promise.all([
    Car.countDocuments(filter),
    Car.find(filter)
      .sort({ updatedAt: -1 })
      .skip((currentPage - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    Car.countDocuments({ status: { $ne: "removed" } }),
  ]);

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const filters = { q, brand, city, damage, dateRange };
  const hrefFor = (page: number) => `/admin/archive?${new URLSearchParams({ ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value)), page: String(page) })}`;

  return (
    <div className="space-y-5 pb-12">
      <AdminPageHead title="Piyasa arşivi" note="Kaynağında satılan ya da yayından kalkan ilanlar. Sitede görünmezler; fiyat ve hasar hesaplarında kullanıldıkları için silinmezler." />

      <form method="GET" className="card p-4 sm:p-5">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1.6fr_1fr_1fr_1fr_1fr]">
          <Field label="Ara">
            <input type="search" name="q" defaultValue={q} placeholder="Başlık, marka, model" className="input !text-sm" />
          </Field>
          <Field label="Marka">
            <input type="text" name="brand" defaultValue={brand} placeholder="Örneğin Renault" className="input !text-sm" />
          </Field>
          <Field label="Şehir">
            <input type="text" name="city" defaultValue={city} placeholder="Örneğin İstanbul" className="input !text-sm" />
          </Field>
          <Field label="Hasar">
            <select name="damage" defaultValue={damage} className="select !text-sm">
              <option value="">Hepsi</option>
              <option value="painted">Boyalı</option>
              <option value="yes">Ağır hasarlı</option>
              <option value="no">Ağır hasarsız</option>
            </select>
          </Field>
          <Field label="Arşive girdiği dönem">
            <select name="dateRange" defaultValue={dateRange} className="select !text-sm">
              <option value="">Hepsi</option>
              <option value="24h">Son 24 saat</option>
              <option value="3d">Son 3 gün</option>
              <option value="7d">Son 7 gün</option>
              <option value="30d">Son 30 gün</option>
            </select>
          </Field>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="submit" className="btn btn-primary btn-sm">
            Süz
          </button>
          {Object.values(filters).some(Boolean) && (
            <a href="/admin/archive" className="btn btn-secondary btn-sm">
              Temizle
            </a>
          )}
        </div>
      </form>

      <Panel icon="archive" title={`${fmt(totalCount)} ilan`} note={`Arşive en son girenler üstte. Şu an yayında ${fmt(totalActiveCount)} ilan var.`} flush>
        {cars.length === 0 ? (
          <div className="px-4 pb-5 sm:px-5">
            <Empty icon="archive" title="Süzgece uyan ilan yok" note="Yayından kalkan ilanlar buraya kendiliğinden gelir." />
          </div>
        ) : (
          <div className="overflow-x-auto border-t border-[var(--border)]">
            <table className="admin-table stack">
              <thead>
                <tr>
                  <th>İlan</th>
                  <th className="n">Kilometre</th>
                  <th className="n">Son fiyat</th>
                  <th>Hasar</th>
                  <th>Kaynak</th>
                  <th className="n">Arşive girdi</th>
                </tr>
              </thead>
              <tbody>
                {cars.map((car: any) => {
                  const parts = car.damageParts?.length || 0;
                  return (
                    <tr key={car._id.toString()}>
                      <td className="sm:min-w-[280px]">
                        <div className="flex items-center gap-3">
                          <div className="h-12 w-16 shrink-0 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface-2)]">
                            {/* Kaynak kaldırılan ilanın fotoğrafını silmiş olabilir: sıradaki fotoğrafa, o da yoksa simgeye geçer. */}
                            <FallbackImage
                              src={car.imageUrl}
                              fallbacks={car.images || []}
                              maxPhotos={3}
                              alt=""
                              className="h-full w-full object-cover grayscale-[30%]"
                              fallback={
                                <span className="flex h-full w-full items-center justify-center text-[var(--faint)]">
                                  <Icon name="image" size={18} />
                                </span>
                              }
                            />
                          </div>
                          <div className="min-w-0">
                            <a href={`/cars/${car._id}`} className="font-semibold leading-snug [overflow-wrap:anywhere] hover:text-[var(--accent)]">
                              {car.title}
                            </a>
                            <p className="text-xs text-[var(--muted)]">{[`${car.brand} ${car.model}`, car.year, car.city].filter(Boolean).join(", ")}</p>
                          </div>
                        </div>
                      </td>
                      <td className="n" data-label="Kilometre">
                        {car.mileage ? `${fmt(car.mileage)} km` : "—"}
                      </td>
                      <td className="n" data-label="Son fiyat">
                        <span>
                          {car.price ? formatPrice(car.price) : "—"}
                          {car.priceHistory?.length > 1 && <span className="block text-xs text-[var(--muted)]">{car.priceHistory.length - 1} kez değişti</span>}
                        </span>
                      </td>
                      <td data-label="Hasar">
                        <span className="inline-flex flex-col items-start gap-1 max-sm:items-end">
                          {car.damageFlag && <Pill tone="bad">Ağır hasarlı</Pill>}
                          <span className="max-w-[26ch] text-[13px] text-[var(--muted)]">{parts > 0 ? `${parts} parça işaretli` : car.paintChange || (car.damageFlag ? "" : "Kayıt yok")}</span>
                        </span>
                      </td>
                      <td data-label="Kaynak">
                        {car.listingUrl ? (
                          <a href={car.listingUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:text-[var(--accent)]">
                            {SOURCE_NAMES[car.sourceSite] ?? car.sourceSite}
                            <Icon name="external" size={13} />
                          </a>
                        ) : (
                          (SOURCE_NAMES[car.sourceSite] ?? car.sourceSite)
                        )}
                      </td>
                      <td className="n text-[var(--muted)]" data-label="Arşive girdi">
                        {trDate(car.removedAt ?? car.updatedAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <LinkPager page={currentPage} pages={totalPages} hrefFor={hrefFor} />
      </Panel>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block text-[13px] text-[var(--muted)]">
      <span className="mb-1.5 block">{label}</span>
      {children}
    </label>
  );
}
