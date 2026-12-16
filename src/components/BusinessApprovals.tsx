"use client";

import { useEffect, useState } from "react";
import { Pill, Panel } from "@/components/admin/ui";

interface PendingBusiness {
  _id: string;
  name: string;
  email: string;
  businessName: string;
  businessPhone: string;
}

/** Onay bekleyen işletme hesapları. Başvuru yoksa yer kaplamaz. */
export function BusinessApprovals() {
  const [items, setItems] = useState<PendingBusiness[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/admin/business")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.items) setItems(data.items);
      })
      .finally(() => setLoading(false));
  }, []);

  async function decide(userId: string, approve: boolean) {
    let reason = "";
    if (!approve) {
      reason = prompt("Red sebebi (kullanıcıya iletilir):") || "";
      if (reason === "") return; // iptal
    }
    setBusy(userId);
    try {
      const res = await fetch("/api/admin/business", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, approve, reason }),
      });
      if (res.ok) setItems((prev) => prev.filter((u) => u._id !== userId));
    } finally {
      setBusy(null);
    }
  }

  if (loading || items.length === 0) return null;
  return (
    <Panel icon="shield" title="İşletme başvuruları" note="Onaylanan hesap, ilanlarında işletme adıyla görünür." actions={<Pill tone="warn">{items.length} bekliyor</Pill>}>
      <ul className="divide-y divide-[var(--border)]">
        {items.map((u) => (
          <li key={u._id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <p className="text-sm font-semibold text-[var(--text)]">{u.businessName || "Firma adı yazılmamış"}</p>
              <p className="text-[13px] text-[var(--muted)]">{[u.name, u.email, u.businessPhone].filter(Boolean).join(", ")}</p>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => decide(u._id, true)} disabled={busy === u._id} data-tone="ok" className="btn btn-tone btn-sm">
                Onayla
              </button>
              <button type="button" onClick={() => decide(u._id, false)} disabled={busy === u._id} className="btn btn-secondary btn-sm">
                Reddet
              </button>
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
