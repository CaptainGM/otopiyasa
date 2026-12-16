"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AdminDeleteCarButton } from "@/components/AdminDeleteCarButton";
import { Empty, fmt, Panel, Pill, Seg, Skeleton, SOURCE_NAMES, trDate, trDateTime, type Tone } from "@/components/admin/ui";
import { formatPrice } from "@/lib/utils";

interface AdminCarItem {
  _id: string;
  title: string;
  price: number;
  city: string;
  sourceSite?: string;
  externalId?: string;
  status?: string;
  moderationStatus?: "approved" | "pending" | "rejected";
  rejectionReason?: string;
  viewCount?: number;
  owner?: {
    name: string;
    email: string;
    phone: string;
  } | null;
  createdAt?: string;
  updatedAt?: string;
}

interface Counts {
  all: number;
  user: number;
  pending: number;
  rejected: number;
}

type Filter = "all" | "user" | "pending" | "rejected";

const FILTERS: Record<Filter, { label: string; note: string; empty: string }> = {
  all: { label: "Bütün ilanlar", note: "Son eklenen ya da güncellenen 50 ilan.", empty: "Aktif ilan bulunamadı" },
  user: { label: "Üye ilanları", note: "Üyelerin siteden verdiği ilanlar.", empty: "Üyelerin verdiği ilan yok" },
  pending: { label: "Onay bekleyen", note: "Yayına çıkmadan önce karar bekleyen üye ilanları.", empty: "Onay bekleyen ilan yok" },
  rejected: { label: "Reddedilen", note: "Kurala uymadığı için yayına alınmayan ilanlar.", empty: "Reddedilmiş ilan yok" },
};

const MODERATION: Record<string, { label: string; tone: Tone }> = {
  approved: { label: "Onaylı", tone: "ok" },
  pending: { label: "Onay bekliyor", tone: "warn" },
  rejected: { label: "Reddedildi", tone: "bad" },
};

/** İlan listesi: son güncellenenler, üyelerin ilanları, onay bekleyenler ve reddedilenler. */
export function AdminCarsTable() {
  const [filter, setFilter] = useState<Filter>("all");
  const [cars, setCars] = useState<AdminCarItem[]>([]);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyCarId, setBusyCarId] = useState<string | null>(null);

  function load(next: Filter) {
    setLoading(true);
    fetch(`/api/admin/listings?limit=50&filter=${next}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.cars) setCars(data.cars);
        if (data?.counts) setCounts(data.counts);
      })
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    load(filter);
  }, [filter]);

  async function handleModerate(carId: string, action: "approve" | "reject") {
    let reason = "";
    if (action === "reject") {
      const input = window.prompt("İlanın reddedilme sebebi (kullanıcıya profilinde gösterilir):");
      if (input === null) return; // iptal edildi
      reason = input.trim();
    }

    setBusyCarId(carId);
    try {
      const res = await fetch("/api/admin/listings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ carId, action, reason }),
      });
      if (res.ok) {
        setCars((prev) =>
          prev.map((c) =>
            c._id === carId
              ? {
                  ...c,
                  moderationStatus: action === "approve" ? "approved" : "rejected",
                  rejectionReason: reason,
                  status: action === "approve" ? "active" : c.status,
                }
              : c
          )
        );
        load(filter);
      } else {
        const err = await res.json().catch(() => ({}));
        alert(err.error || "İşlem başarısız.");
      }
    } finally {
      setBusyCarId(null);
    }
  }

  const member = filter !== "all";
  return (
    <Panel
      icon="car"
      title={FILTERS[filter].label}
      note={FILTERS[filter].note}
      actions={<Seg label="İlan süzgeci" value={filter} onChange={setFilter} options={(Object.keys(FILTERS) as Filter[]).map((value) => ({ value, label: FILTERS[value].label, count: counts?.[value] }))} />}
      flush
    >
      {loading && cars.length === 0 ? (
        <div className="px-4 pb-5 sm:px-5">
          <Skeleton rows={8} />
        </div>
      ) : cars.length === 0 ? (
        <div className="px-4 pb-5 sm:px-5">
          <Empty icon="car" title={FILTERS[filter].empty} />
        </div>
      ) : (
        <div className={`overflow-x-auto border-t border-[var(--border)] transition ${loading ? "opacity-50" : ""}`}>
          <table className="admin-table stack">
            <thead>
              <tr>
                <th>İlan</th>
                {member && <th>Üye</th>}
                <th>{member ? "Durum" : "Kaynak"}</th>
                <th className="n">Fiyat</th>
                <th className="n">Bakılma</th>
                <th className="n">{member ? "Eklendi" : "Son güncelleme"}</th>
                <th className="n">İşlem</th>
              </tr>
            </thead>
            <tbody>
              {cars.map((car) => {
                const isUser = car.sourceSite === "user";
                const state = MODERATION[car.moderationStatus ?? "approved"] ?? MODERATION.approved;
                const busy = busyCarId === car._id;
                return (
                  <tr key={car._id}>
                    <td className="sm:min-w-[240px]">
                      <Link href={`/cars/${car._id}`} target="_blank" className="font-semibold leading-snug [overflow-wrap:anywhere] hover:text-[var(--accent)]">
                        {car.title}
                      </Link>
                      {car.city && <p className="text-xs text-[var(--muted)]">{car.city}</p>}
                    </td>
                    {member && (
                      <td data-label="Üye">
                        <span className="block [overflow-wrap:anywhere]">
                          {car.owner?.name || "Kayıtlı üye"}
                          {car.owner && <span className="block text-xs text-[var(--muted)]">{[car.owner.email, car.owner.phone].filter(Boolean).join(", ")}</span>}
                        </span>
                      </td>
                    )}
                    <td data-label={member ? "Durum" : "Kaynak"}>
                      {member ? (
                        <span className="inline-flex flex-col items-start gap-1 max-sm:items-end">
                          <Pill tone={state.tone} dot>
                            {car.status === "removed" ? "Arşivde" : state.label}
                          </Pill>
                          {car.moderationStatus === "rejected" && car.rejectionReason && <span className="max-w-[26ch] text-xs text-[var(--muted)]">{car.rejectionReason}</span>}
                        </span>
                      ) : (
                        (SOURCE_NAMES[car.sourceSite ?? ""] ?? car.sourceSite ?? "—")
                      )}
                    </td>
                    <td className="n" data-label="Fiyat">
                      {formatPrice(car.price)}
                    </td>
                    <td className="n text-[var(--muted)]" data-label="Bakılma">
                      {fmt(car.viewCount ?? 0)}
                    </td>
                    <td className="n text-[var(--muted)]" data-label={member ? "Eklendi" : "Son güncelleme"}>
                      {member ? trDate(car.createdAt) : trDateTime(car.updatedAt)}
                    </td>
                    <td>
                      <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                        {isUser && (car.moderationStatus === "pending" || car.moderationStatus === "rejected") && (
                          <button type="button" disabled={busy} onClick={() => handleModerate(car._id, "approve")} data-tone="ok" className="btn btn-tone btn-sm">
                            {car.moderationStatus === "pending" ? "Onayla" : "Yayına al"}
                          </button>
                        )}
                        {isUser && car.moderationStatus === "pending" && (
                          <button type="button" disabled={busy} onClick={() => handleModerate(car._id, "reject")} className="btn btn-secondary btn-sm">
                            Reddet
                          </button>
                        )}
                        <AdminDeleteCarButton carId={car._id} title={car.title} onDeleted={() => setCars((prev) => prev.filter((c) => c._id !== car._id))} />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
