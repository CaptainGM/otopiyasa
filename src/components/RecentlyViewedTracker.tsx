"use client";

import { useEffect } from "react";
import { addRecentlyViewed } from "@/lib/recently-viewed-store";
import { useViewer } from "@/components/useViewer";

/** İlan sayfasında son baktıklara ekler. İstemcideki oturumdan (useViewer) veya varsayılan "guest" olarak kaydeder. */
export function RecentlyViewedTracker({ carId, owner }: { carId: string; owner?: string }) {
  const { viewer, ready } = useViewer();
  const effectiveOwner = owner || viewer?.id || "guest";

  useEffect(() => {
    // Oturum henüz bilinmiyorsa bekle: yoksa girişli kullanıcının baktığı ilan önce "guest" listesine düşer.
    if (!owner && !ready) return;
    addRecentlyViewed(carId, effectiveOwner);
  }, [carId, effectiveOwner, owner, ready]);

  return null;
}
