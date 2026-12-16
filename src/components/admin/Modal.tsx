"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/Icon";

/** Ayrıntı penceresi: geniş ekranda ortada, telefonda alttan açılan tam genişlik sayfa. Esc, arka plan ve çarpı kapatır. */
export function Modal({ title, note, onClose, toolbar, children }: { title: ReactNode; note?: ReactNode; onClose: () => void; toolbar?: ReactNode; children: ReactNode }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && closeRef.current();
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener("keydown", onKey);
      opener?.focus?.();
    };
  }, []);

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-5" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        className="flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-[20px] border border-[var(--border-strong)] bg-[var(--bg-soft)] shadow-[var(--shadow-lg)] outline-none sm:max-h-[86dvh] sm:rounded-[20px]"
      >
        <header className="flex items-start justify-between gap-4 px-4 pb-3 pt-4 sm:px-6 sm:pt-5">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold leading-snug text-[var(--text)]">{title}</h2>
            {note && <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--muted)]">{note}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Kapat" className="btn btn-secondary btn-sm shrink-0 !px-2">
            <Icon name="close" size={17} />
          </button>
        </header>
        {toolbar && <div className="border-b border-[var(--border)] px-4 pb-3 sm:px-6">{toolbar}</div>}
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">{children}</div>
      </div>
    </div>,
    document.body
  );
}
