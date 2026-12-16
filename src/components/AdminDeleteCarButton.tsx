"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/Icon";

export function AdminDeleteCarButton({ carId, title, onDeleted }: { carId: string; title: string; onDeleted?: () => void }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  async function handleDelete() {
    if (!window.confirm(`"${title}" ilanını silmek istediğine emin misin?`)) return;
    setLoading(true);
    try {
      const response = await fetch(`/api/cars/${carId}`, { method: "DELETE" });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        window.alert(data.error || "Silme başarısız.");
        return;
      }
      onDeleted?.();
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <button type="button" onClick={handleDelete} disabled={loading} data-tone="bad" className="btn btn-tone btn-sm">
      <Icon name="trash" size={15} />
      {loading ? "Siliniyor…" : "Sil"}
    </button>
  );
}
