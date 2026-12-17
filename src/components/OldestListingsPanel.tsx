"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { Thumb } from "@/components/admin/CarRow";
import { Empty, fmt, Notice, Pager, Panel, Pill, plain, Seg, Skeleton, SOURCE_NAMES, trDate } from "@/components/admin/ui";
import { formatPrice } from "@/lib/utils";
import { verifyOutcome, waitForWatcher, type VerifyReply } from "@/lib/verify-client";

interface CarItem {
  _id: string;
  title: string;
  brand: string;
  model: string;
  year: number;
  price: number;
  city: string;
  imageUrl?: string;
  sourceSite: string;
  listingUrl: string;
  externalId?: string;
  createdAt?: string;
  updatedAt?: string;
  lastVerifiedAt?: string;
}

interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

const SOURCES = ["arabam", "otokoc", "dod", "vavacars", "otoplus", "ikinciyeni", "otomerkezi", "carvak"];

/** Arşive alınan ilan üstteki sayaca ve menüye hemen yansır (bkz. AdminDashboard). */
function bumpArchive(count: number) {
  for (const id of ["admin-stat-archive", "admin-badge-archive"]) {
    const el = document.getElementById(id);
    if (el) el.textContent = fmt(parseInt(el.textContent?.replace(/\D/g, "") || "0", 10) + count);
  }
}

/** Cevap başarısızsa sunucunun söylediği sebebi hata olarak fırlatır. */
async function readReply(res: Response) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) throw new Error(data.error || data.message || "İşlem yapılamadı.");
  return data;
}

/** En uzun süredir doğrulanmayan ilanlar: kaynağında dene, yayından kalkanı arşive al; tek tek ya da toplu. */
export function OldestListingsPanel() {
  const [cars, setCars] = useState<CarItem[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    limit: 50,
    total: 0,
    totalPages: 1,
  });
  const [sourceFilter, setSourceFilter] = useState("all");
  const [sortBy, setSortBy] = useState<"updatedAt" | "createdAt">("updatedAt");
  const [loading, setLoading] = useState(true);

  const [isSweeping, setIsSweeping] = useState(false);
  const [sweepResult, setSweepResult] = useState<{
    checked: number;
    archived: number;
    active: number;
    message: string;
  } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [isContinuousSweeping, setIsContinuousSweeping] = useState(false);
  const stopContinuousRef = useRef(false);

  // Her araç için anlık doğrulama durumu
  const [verifyMap, setVerifyMap] = useState<Record<string, VerifyReply>>({});
  const [verifyingMap, setVerifyingMap] = useState<Record<string, boolean>>({});

  async function loadListings(pageToLoad = 1, currentSource = sourceFilter, currentSort = sortBy) {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/admin/listings/oldest?page=${pageToLoad}&limit=50&source=${currentSource}&sortBy=${currentSort}`
      );
      const data = await readReply(res);
      setCars(data.cars || []);
      setPagination(data.pagination || { page: 1, limit: 50, total: 0, totalPages: 1 });
    } catch (err) {
      setProblem(`Liste yüklenemedi: ${(err as Error).message}`);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadListings(1, sourceFilter, sortBy);
  }, [sourceFilter, sortBy]);

  async function handleVerify(carId: string) {
    setVerifyingMap((prev) => ({ ...prev, [carId]: true }));
    try {
      const res = await fetch("/api/admin/listings/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ carId, autoArchive: true }),
      });
      let data: VerifyReply = await readReply(res);
      // Yalnız evdeki bilgisayardan açılabilen ilan kuyruğa bırakılır; sonuç birkaç saniye sonra gelir.
      if (data.queued && data.requestId) data = await waitForWatcher(data.requestId, data.waitMs || 90_000);
      setVerifyMap((prev) => ({ ...prev, [carId]: data }));
      if (data.archived) bumpArchive(1);
    } catch (err) {
      setVerifyMap((prev) => ({ ...prev, [carId]: { status: "error", reason: (err as Error).message || "İstek başarısız oldu" } }));
    } finally {
      setVerifyingMap((prev) => ({ ...prev, [carId]: false }));
    }
  }

  async function handleManualArchive(carId: string) {
    setVerifyingMap((prev) => ({ ...prev, [carId]: true }));
    try {
      const res = await fetch("/api/admin/listings/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ carId, action: "archive" }),
      });
      await readReply(res);
      setVerifyMap((prev) => ({ ...prev, [carId]: { status: "gone", reason: "Elle arşive alındı", archived: true } }));
      bumpArchive(1);
    } catch (err) {
      setVerifyMap((prev) => ({ ...prev, [carId]: { status: "error", reason: `Arşive alınamadı: ${(err as Error).message}` } }));
    } finally {
      setVerifyingMap((prev) => ({ ...prev, [carId]: false }));
    }
  }

  // Sıradaki en eski ilanları tek seferde dener.
  async function runBulkClean(count = 50) {
    setIsSweeping(true);
    setSweepResult(null);
    setProblem(null);
    try {
      const res = await fetch("/api/admin/listings/bulk-clean", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limit: count, source: sourceFilter }),
      });
      const data = await readReply(res);
      setSweepResult({
        checked: data.checked,
        archived: data.archived,
        active: data.active,
        message: data.message,
      });
      if (data.archived) bumpArchive(Number(data.archived));
      await loadListings(pagination.page, sourceFilter, sortBy);
    } catch (err) {
      setProblem(`Toplu deneme tamamlanamadı: ${(err as Error).message}`);
    } finally {
      setIsSweeping(false);
    }
  }

  // 50'şerlik turlar: durdurulana ya da 500 ilana kadar.
  async function handleContinuousSweep() {
    if (isContinuousSweeping) {
      stopContinuousRef.current = true;
      setIsContinuousSweeping(false);
      return;
    }

    stopContinuousRef.current = false;
    setProblem(null);
    setIsContinuousSweeping(true);
    let totalCleaned = 0;
    let totalChecked = 0;

    for (let round = 1; round <= 10; round++) {
      if (stopContinuousRef.current) break;

      setIsSweeping(true);
      try {
        const res = await fetch("/api/admin/listings/bulk-clean", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ limit: 50, source: sourceFilter }),
        });
        const data = await readReply(res);
        totalChecked += data.checked;
        totalCleaned += data.archived;

        setSweepResult({
          checked: totalChecked,
          archived: totalCleaned,
          active: totalChecked - totalCleaned,
          message: `${round}. tur bitti (en çok 10): ${totalChecked} ilan denendi, ${totalCleaned} ilan arşive alındı.`,
        });
        if (data.archived) bumpArchive(Number(data.archived));

        await loadListings(1, sourceFilter, sortBy);

        if (data.checked === 0) break;
      } catch (err) {
        setProblem(`${round}. turda durdu: ${(err as Error).message}`);
        break;
      } finally {
        setIsSweeping(false);
      }

      await new Promise((r) => setTimeout(r, 1500));
    }

    setIsContinuousSweeping(false);
  }

  const busy = isSweeping || isContinuousSweeping;
  const changeSort = (value: "updatedAt" | "createdAt") => {
    setSortBy(value);
    setPagination((p) => ({ ...p, page: 1 }));
  };

  return (
    <>
      <Panel
        icon="refresh"
        title="Toplu dene"
        note="Sıradaki en eski ilanların kaynağına bakılır; yayından kalkmış olan arşive alınır, yayında olan yenilenir."
        actions={
          busy && (
            <Pill tone="warn" live dot>
              Çalışıyor
            </Pill>
          )
        }
      >
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => runBulkClean(50)} disabled={busy} className="btn btn-secondary btn-sm">
            50 ilan dene
          </button>
          <button type="button" onClick={() => runBulkClean(250)} disabled={busy} className="btn btn-secondary btn-sm">
            250 ilan dene
          </button>
          <button type="button" onClick={handleContinuousSweep} disabled={isSweeping && !isContinuousSweeping} data-tone={isContinuousSweeping ? "bad" : "info"} className="btn btn-tone btn-sm">
            <Icon name={isContinuousSweeping ? "stop" : "play"} size={15} />
            {isContinuousSweeping ? "Durdur" : "Sürekli dene (500 ilan)"}
          </button>
        </div>
        {sweepResult && (
          <div className="mt-4">
            <Notice tone="ok" onClose={() => setSweepResult(null)}>
              {plain(sweepResult.message)}
            </Notice>
          </div>
        )}
        {problem && (
          <div className="mt-4">
            <Notice tone="bad" onClose={() => setProblem(null)}>
              {problem}
            </Notice>
          </div>
        )}
        <p className="mt-4 text-[13px] leading-relaxed text-[var(--muted)]">
          Binlerce ilan için proje klasöründeki <b className="font-semibold text-[var(--text)]">temizle-olu-ilanlari.bat</b> daha hızlıdır; istekler senin bağlantından gittiği için
          kaynak engeline takılmaz.
        </p>
      </Panel>

      <Panel
        icon="clock"
        title="En eski ilanlar"
        note={pagination.total > 0 ? `${fmt(pagination.total)} aktif ilan, en eskisi üstte.` : undefined}
        actions={
          <>
            <Seg
              label="Sıralama"
              value={sortBy}
              onChange={changeSort}
              options={[
                { value: "updatedAt", label: "En uzun süredir bakılmayan" },
                { value: "createdAt", label: "İlk eklenen" },
              ]}
            />
            <select
              aria-label="Kaynak"
              value={sourceFilter}
              onChange={(event) => {
                setSourceFilter(event.target.value);
                setPagination((p) => ({ ...p, page: 1 }));
              }}
              className="select !w-auto !rounded-[10px] !py-1.5 !text-[13px]"
            >
              <option value="all">Bütün kaynaklar</option>
              {SOURCES.map((key) => (
                <option key={key} value={key}>
                  {SOURCE_NAMES[key]}
                </option>
              ))}
            </select>
          </>
        }
        flush
      >
        {loading && cars.length === 0 ? (
          <div className="px-4 pb-5 sm:px-5">
            <Skeleton rows={8} />
          </div>
        ) : cars.length === 0 ? (
          <div className="px-4 pb-5 sm:px-5">
            <Empty icon="clock" title="Bu kaynakta aktif ilan yok" />
          </div>
        ) : (
          <div className={`overflow-x-auto border-t border-[var(--border)] transition ${loading ? "opacity-50" : ""}`}>
            <table className="admin-table stack">
              <thead>
                <tr>
                  <th>İlan</th>
                  <th>Kaynak</th>
                  <th className="n">Fiyat</th>
                  <th className="n">Son bakılan</th>
                  <th className="n">Eklendi</th>
                  <th className="n">İşlem</th>
                </tr>
              </thead>
              <tbody>
                {cars.map((car) => {
                  const result = verifyMap[car._id] && verifyOutcome(verifyMap[car._id]);
                  const verifying = verifyingMap[car._id];
                  return (
                    <tr key={car._id} className={result?.archived ? "opacity-50" : ""}>
                      <td className="sm:min-w-[260px]">
                        <div className="flex items-center gap-3">
                          <Thumb src={car.imageUrl} small />
                          <div className="min-w-0">
                            <Link href={`/cars/${car._id}`} className="font-semibold leading-snug [overflow-wrap:anywhere] hover:text-[var(--accent)]">
                              {car.title}
                            </Link>
                            <p className="text-xs text-[var(--muted)]">{[car.year, car.city].filter(Boolean).join(", ")}</p>
                            {result?.reason && <p className="mt-1 max-w-[420px] text-xs leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">{plain(result.reason)}</p>}
                          </div>
                        </div>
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
                      <td className="n" data-label="Fiyat">
                        {formatPrice(car.price)}
                      </td>
                      <td className="n text-[var(--muted)]" data-label="Son bakılan">
                        {car.lastVerifiedAt ? trDate(car.lastVerifiedAt) : "Hiç"}
                      </td>
                      <td className="n text-[var(--muted)]" data-label="Eklendi">
                        {trDate(car.createdAt)}
                      </td>
                      <td>
                        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                          {result && (
                            <Pill tone={result.tone} dot>
                              {result.label}
                            </Pill>
                          )}
                          {(!result || result.retry) && (
                            <button type="button" onClick={() => handleVerify(car._id)} disabled={verifying} className="btn btn-secondary btn-sm" title="Kaynağına bakar; kalkmışsa arşive alır">
                              {verifying ? "Bakılıyor…" : result ? "Yeniden dene" : "Kaynağında dene"}
                            </button>
                          )}
                          {!result?.archived && (
                            <button type="button" onClick={() => handleManualArchive(car._id)} disabled={verifying} className="btn btn-secondary btn-sm" title="Denemeden arşive al">
                              <Icon name="archive" size={15} />
                              Arşivle
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {pagination.totalPages > 1 && <Pager page={pagination.page} pages={pagination.totalPages} busy={loading} onGo={(page) => loadListings(page, sourceFilter, sortBy)} />}
      </Panel>
    </>
  );
}
