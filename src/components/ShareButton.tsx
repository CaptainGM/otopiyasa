"use client";

import { useState } from "react";
import { Icon } from "@/components/Icon";

/**
 * Paylaş düğmesi. `summary` verilirse paylaşılan mesaj yalnızca başlık + bağlantı değil, aracın özetini de taşır (fiyat ve piyasa
 * konumu, km, yakıt, vites, şehir, boya/değişen; bkz. lib/share-summary.ts): WhatsApp'ta alan kişi bağlantıyı açmadan aracı görür.
 */
export function ShareButton({ title, summary, url }: { title: string; summary?: string; url?: string }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<"link" | "summary" | null>(null);

  const pageUrl = () => url || window.location.href;
  const fullText = () => (summary ? `${summary}\n🔗 ${pageUrl()}` : `${title} — ${pageUrl()}`);

  async function share() {
    if (typeof navigator !== "undefined" && "share" in navigator) {
      try {
        await navigator.share(summary ? { title, text: summary, url: pageUrl() } : { title, url: pageUrl() });
        return;
      } catch {
      
      }
    }
    setOpen((v) => !v);
  }

  async function copy(kind: "link" | "summary") {
    try {
      await navigator.clipboard.writeText(kind === "summary" ? fullText() : pageUrl());
      setCopied(kind);
      setTimeout(() => setCopied(null), 2000);
    } catch {
 
    }
  }

  const whatsappHref = typeof window !== "undefined" ? `https://wa.me/?text=${encodeURIComponent(fullText())}` : "#";

  return (
    <div className="relative">
      <button onClick={share} className="btn btn-secondary">
        <Icon name="share" size={16} />
        Paylaş
      </button>
      {open && (
        <div className="absolute z-10 mt-2 w-56 space-y-1 rounded-xl border border-[var(--border-strong)] bg-[var(--menu-bg)] p-2 shadow-xl">
          <a
            href={whatsappHref}
            target="_blank"
            rel="noreferrer"
            className="block rounded-lg px-3 py-2 text-sm text-slate-200 hover:bg-white/5"
          >
            WhatsApp&apos;ta paylaş
          </a>
          {summary && (
            <button
              onClick={() => copy("summary")}
              className="block w-full rounded-lg px-3 py-2 text-left text-sm text-slate-200 hover:bg-white/5"
            >
              {copied === "summary" ? "Kopyalandı ✓" : "Özeti kopyala"}
            </button>
          )}
          <button
            onClick={() => copy("link")}
            className="block w-full rounded-lg px-3 py-2 text-left text-sm text-slate-200 hover:bg-white/5"
          >
            {copied === "link" ? "Kopyalandı ✓" : "Bağlantıyı kopyala"}
          </button>
        </div>
      )}
    </div>
  );
}
