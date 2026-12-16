import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "@/components/Icon";

/** Yönetim listelerinin ilan satırı: küçük fotoğraf, başlık, altında bilgi satırı, sağda düğmeler. */
export function CarRow({ href, title, imageUrl, meta, children, listingUrl, actions }: { href?: string; title: string; imageUrl?: string | null; meta?: ReactNode; children?: ReactNode; listingUrl?: string | null; actions?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 py-3 first:pt-0 last:pb-0 sm:flex-nowrap">
      <div className="flex min-w-0 flex-1 basis-full items-start gap-3 sm:basis-auto">
        <Thumb src={imageUrl} />
        <div className="min-w-0 flex-1">
          {href ? (
            <Link href={href} target="_blank" className="text-sm font-semibold leading-snug text-[var(--text)] [overflow-wrap:anywhere] hover:text-[var(--accent)]">
              {title}
            </Link>
          ) : (
            <p className="text-sm font-semibold leading-snug text-[var(--text)] [overflow-wrap:anywhere]">{title}</p>
          )}
          {meta && <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--muted)]">{meta}</p>}
          {children}
        </div>
      </div>
      {(actions || listingUrl) && (
        <div className="flex shrink-0 flex-wrap gap-2">
          {actions}
          {listingUrl && (
            <a href={listingUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">
              Kaynağı aç
              <Icon name="external" size={14} />
            </a>
          )}
        </div>
      )}
    </li>
  );
}

export function Thumb({ src, small = false }: { src?: string | null; small?: boolean }) {
  const size = small ? "h-9 w-12" : "h-14 w-[76px]";
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" loading="lazy" className={`${size} shrink-0 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] object-cover`} />
  ) : (
    <span className={`${size} flex shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-[var(--faint)]`}>
      <Icon name="image" size={18} />
    </span>
  );
}
