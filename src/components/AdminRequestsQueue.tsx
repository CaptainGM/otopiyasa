"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Empty, Notice, Panel, Pill, Seg, Skeleton, trDateTime, type Tone } from "@/components/admin/ui";

type Filter = "active" | "resolved" | "rejected" | "all";

interface AdminRequestItem {
  id: string;
  typeLabel: string;
  subject: string;
  message: string;
  email: string;
  name: string;
  fromAccount: boolean;
  carId: string | null;
  carTitle: string | null;
  status: string;
  statusLabel: string;
  adminNote: string;
  createdAt: string;
  resolvedAt: string | null;
}

const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: "active", label: "Açık" },
  { value: "resolved", label: "Çözüldü" },
  { value: "rejected", label: "Reddedildi" },
  { value: "all", label: "Tümü" },
];

const TONE: Record<string, Tone> = { open: "warn", in_review: "info", resolved: "ok", rejected: "bad" };

/** Genel talep formundan gelen kayıtlar: not düş, durumunu değiştir. Yalnızca yöneticiler. */
export function AdminRequestsQueue() {
  const [filter, setFilter] = useState<Filter>("active");
  const [items, setItems] = useState<AdminRequestItem[] | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function load(next: Filter) {
    setError(null);
    const res = await fetch(`/api/admin/requests?status=${next}`, { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || "Talepler yüklenemedi.");
      return;
    }
    const list = data.items as AdminRequestItem[];
    setItems(list);
    setNotes(Object.fromEntries(list.map((item) => [item.id, item.adminNote])));
  }

  useEffect(() => {
    load(filter);
  }, [filter]);

  async function update(id: string, body: Record<string, string>) {
    setBusy(id);
    try {
      const res = await fetch(`/api/admin/requests/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || "Güncellenemedi.");
        return;
      }
      await load(filter);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Panel
      icon="doc"
      title="Talepler"
      note="Genel formdan gelen hata bildirimi, öneri, KVKK talebi ve diğerleri. Yazdığın notu kullanıcı görmez."
      actions={<Seg label="Durum" value={filter} onChange={setFilter} options={FILTERS} />}
    >
      {error && (
        <div className="mb-4">
          <Notice tone="bad" onClose={() => setError(null)}>
            {error}
          </Notice>
        </div>
      )}
      {items === null ? (
        !error && <Skeleton rows={2} height={120} />
      ) : items.length === 0 ? (
        <Empty icon="doc" title="Bu görünümde talep yok" note="Yeni talep gelince burada ve bildirimlerde görünür." />
      ) : (
        <ul className="divide-y divide-[var(--border)]">
          {items.map((item) => {
            const note = notes[item.id] ?? "";
            const act = (label: string, status: string, tone?: Tone) => (
              <button type="button" disabled={busy === item.id} onClick={() => update(item.id, { status })} data-tone={tone} className={`btn btn-sm ${tone ? "btn-tone" : "btn-secondary"}`}>
                {label}
              </button>
            );
            return (
              <li key={item.id} className="py-5 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Pill tone={TONE[item.status] ?? "mute"} dot>
                    {item.statusLabel}
                  </Pill>
                  <span className="text-[13px] text-[var(--muted)]">
                    {item.typeLabel}, {trDateTime(item.createdAt)}
                  </span>
                </div>
                <h3 className="mt-2 text-base font-semibold leading-snug text-[var(--text)] [overflow-wrap:anywhere]">{item.subject}</h3>
                <p className="mt-0.5 text-[13px] text-[var(--muted)] [overflow-wrap:anywhere]">
                  {item.name || "Ad yazılmamış"}
                  {item.fromAccount && " (üye)"}
                  {item.email && (
                    <>
                      ,{" "}
                      <a href={`mailto:${item.email}`} className="text-[var(--accent)] hover:underline">
                        {item.email}
                      </a>
                    </>
                  )}
                </p>
                <p className="mt-3 max-w-[75ch] whitespace-pre-wrap text-[15px] leading-relaxed text-[var(--text)] [overflow-wrap:anywhere]">{item.message}</p>
                {item.carId && (
                  <Link href={`/cars/${item.carId}`} className="mt-2 inline-block text-sm font-semibold text-[var(--accent)] hover:underline">
                    {item.carTitle || "Silinmiş ilan"}
                  </Link>
                )}
                <textarea
                  value={note}
                  onChange={(e) => setNotes({ ...notes, [item.id]: e.target.value })}
                  rows={2}
                  maxLength={1000}
                  aria-label="Dahili not"
                  placeholder="Dahili not"
                  className="input mt-4 !text-sm"
                />
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {note !== item.adminNote && (
                    <button type="button" disabled={busy === item.id} onClick={() => update(item.id, { adminNote: note })} className="btn btn-primary btn-sm">
                      Notu kaydet
                    </button>
                  )}
                  {item.status === "open" && act("İncelemeye al", "in_review", "info")}
                  {(item.status === "open" || item.status === "in_review") && act("Çözüldü", "resolved", "ok")}
                  {(item.status === "open" || item.status === "in_review") && act("Reddet", "rejected")}
                  {(item.status === "resolved" || item.status === "rejected") && act("Yeniden aç", "open")}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
