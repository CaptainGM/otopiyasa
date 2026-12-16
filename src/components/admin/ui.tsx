import type { KeyboardEvent, ReactNode } from "react";
import { Icon, type IconName } from "@/components/Icon";

/**
 * Yönetim panelinin ortak parçaları: kart, sayaç, sekme dizisi, durum hapı, boş durum, sayfalama. Bütün bölümler bunları kullanır ki
 * panel tek elden çıkmış görünsün; renkler globals.css değişkenlerinden gelir (aydınlık tema dahil).
 */

export type Tone = "ok" | "bad" | "warn" | "info" | "mute";

export const fmt = (n: number) => n.toLocaleString("tr-TR");

export const SOURCE_NAMES: Record<string, string> = {
  arabam: "Arabam",
  otokoc: "Otokoç",
  dod: "DOD",
  otoplus: "Otoplus",
  otomerkezi: "Otomerkezi",
  carvak: "Carvak",
  vavacars: "VavaCars",
  ikinciyeni: "İkinciyeni",
  user: "Üye ilanı",
  "arabam-sitemap": "Arabam site haritası",
};

export function Panel({
  icon,
  title,
  note,
  actions,
  children,
  id,
  flush = false,
}: {
  icon?: IconName;
  title: ReactNode;
  note?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  id?: string;
  /** Gövde kenarlara dayanır (tablo). */
  flush?: boolean;
}) {
  return (
    <section id={id} className="card min-w-0 scroll-mt-32 overflow-hidden">
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 px-4 pb-4 pt-4 sm:px-5 sm:pt-5">
        <div className="flex min-w-0 items-start gap-3">
          {icon && (
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] text-[var(--accent)]">
              <Icon name={icon} size={18} />
            </span>
          )}
          <div className="min-w-0">
            <h2 className="text-[17px] font-semibold leading-snug text-[var(--text)]">{title}</h2>
            {note && <p className="mt-0.5 max-w-[72ch] text-pretty text-[13px] leading-relaxed text-[var(--muted)]">{note}</p>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2 max-sm:has-[form]:w-full">{actions}</div>}
      </header>
      {children && <div className={flush ? "" : "px-4 pb-4 sm:px-5 sm:pb-5"}>{children}</div>}
    </section>
  );
}

export function Pill({ tone, dot = false, live = false, children, title }: { tone: Tone; dot?: boolean; live?: boolean; children: ReactNode; title?: string }) {
  return (
    <span className="tone-pill whitespace-nowrap" data-tone={tone} title={title}>
      {(dot || live) && (
        <span className="relative flex h-1.5 w-1.5">
          {live && <span className="absolute inset-0 animate-ping rounded-full bg-[var(--tone)] opacity-60 motion-reduce:hidden" />}
          <span className="relative h-1.5 w-1.5 rounded-full bg-[var(--tone)]" />
        </span>
      )}
      {children}
    </span>
  );
}

/** Tek sayaç. `href` verilirse tamamı bağlantı olur. */
export function Kpi({
  label,
  value,
  note,
  tone,
  href,
  valueId,
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  tone?: Tone;
  href?: string;
  /** Sayaç başka bir bölümden canlı güncelleniyorsa (bkz. DaemonStatsPanel). */
  valueId?: string;
}) {
  const body = (
    <>
      <span className="flex items-center justify-between gap-2 text-[13px] text-[var(--muted)]">
        <span className="flex items-center gap-2">
          {tone && <span aria-hidden className="h-2 w-2 rounded-full bg-[var(--tone)]" />}
          {label}
        </span>
        {href && <Icon name="chevronRight" size={15} className="text-[var(--faint)]" />}
      </span>
      <span id={valueId} className="num mt-2 block text-[26px] font-semibold leading-none text-[var(--text)]">
        {value}
      </span>
      {note && <span className="mt-2 block text-xs leading-snug text-[var(--muted)]">{note}</span>}
    </>
  );
  const cls = "block min-w-0 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] p-4 transition";
  return href ? (
    <a href={href} data-tone={tone} className={`${cls} hover:border-[var(--border-strong)] hover:bg-[var(--card-hover)]`}>
      {body}
    </a>
  ) : (
    <div data-tone={tone} className={cls}>
      {body}
    </div>
  );
}

export function Seg<T extends string>({
  options,
  value,
  onChange,
  label,
  disabled,
}: {
  options: Array<{ value: T; label: ReactNode; count?: number; title?: string }>;
  value: T | null;
  onChange: (value: T) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          disabled={disabled}
          title={option.title}
          onClick={() => onChange(option.value)}
        >
          {option.label}
          {option.count !== undefined && <span className="num text-[11px] font-medium text-[var(--muted)]">{fmt(option.count)}</span>}
        </button>
      ))}
    </div>
  );
}

/** Değer yok. Telefonda (kart görünümünde) satırı hiç çizilmez. */
export const Nil = () => <span className="nil text-[var(--faint)]">—</span>;

/** + yeni (yeşil), − arşive giden (kırmızı), ~ güncellenen (amber). Sıfırlar yazılmaz; hepsi sıfırsa tire. */
export function Delta({ added = 0, removed = 0, updated = 0 }: { added?: number; removed?: number; updated?: number }) {
  if (!added && !removed && !updated) return <Nil />;
  return (
    <span className="inline-flex flex-wrap justify-end gap-x-2">
      {added > 0 && <span className="text-[var(--cheap)]">+{fmt(added)}</span>}
      {removed > 0 && <span className="text-[var(--pricey)]">−{fmt(removed)}</span>}
      {updated > 0 && <span className="text-[var(--warn)]">~{fmt(updated)}</span>}
    </span>
  );
}

/** Kartın içindeki sayaç dizisi: çerçevesiz, yalnız etiket ve sayı. */
export function Figures({ items, columns = "sm:grid-cols-4" }: { items: Array<{ label: string; value: ReactNode; note?: ReactNode; tone?: Tone; text?: boolean }>; columns?: string }) {
  return (
    <dl className={`grid grid-cols-2 gap-x-4 gap-y-4 ${columns}`}>
      {items.map((item) => (
        <div key={item.label} data-tone={item.tone} className="min-w-0">
          <dt className="flex items-center gap-2 text-[13px] text-[var(--muted)]">
            {item.tone && <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-[var(--tone)]" />}
            {item.label}
          </dt>
          <dd className={`mt-1 font-semibold text-[var(--text)] ${item.text ? "text-[15px] leading-snug [overflow-wrap:anywhere]" : "num text-2xl leading-tight"}`}>{item.value ?? <span className="text-[var(--faint)]">—</span>}</dd>
          {item.note && <dd className="mt-0.5 text-xs leading-snug text-[var(--muted)]">{item.note}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** Dokununca ayrıntı açan tablo satırı: fareyle, Enter ya da boşluk tuşuyla açılır. */
export const openRow = (open: () => void) => ({
  "data-click": true,
  tabIndex: 0,
  onClick: open,
  onKeyDown: (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    open();
  },
});

/** Motorun ve bekçinin yazdığı metinlerdeki emojileri atar (panelde simgeyi biz koyarız). */
export const plain = (text: string) => text.replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "").replace(/\s{2,}/g, " ").trim();

function logTone(line: string): Tone | undefined {
  if (/⚠|🛑|❌|hata|\b(429|403)\b/iu.test(line)) return "bad";
  if (/⏸|mola/iu.test(line)) return "warn";
  if (/✅/u.test(line)) return "ok";
  return undefined;
}

/** Motorun ve bekçinin son günlük satırları. */
export function LogBox({ lines, empty }: { lines: string[]; empty: string }) {
  if (lines.length === 0) return <p className="text-[13px] text-[var(--muted)]">{empty}</p>;
  return (
    <ol className="max-h-72 select-text overflow-auto rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 font-[family-name:var(--font-mono)] text-[12px] leading-[1.7]">
      {lines.map((line, index) => {
        const tone = logTone(line);
        return (
          <li key={index} data-tone={tone} className={`break-words ${tone ? "text-[var(--tone)]" : "text-[var(--muted)]"}`}>
            {plain(line)}
          </li>
        );
      })}
    </ol>
  );
}

export function Empty({ icon = "check", title, note }: { icon?: IconName; title: string; note?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-xl border border-dashed border-[var(--border-strong)] px-5 py-9 text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--muted)]">
        <Icon name={icon} size={21} />
      </span>
      <p className="mt-3 text-sm font-semibold text-[var(--text)]">{title}</p>
      {note && <p className="mt-1 max-w-[46ch] text-[13px] leading-relaxed text-[var(--muted)]">{note}</p>}
    </div>
  );
}

export function Skeleton({ rows = 3, height = 44 }: { rows?: number; height?: number }) {
  return (
    <div className="animate-pulse space-y-2.5" aria-label="Yükleniyor">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="rounded-xl bg-[var(--surface-2)]" style={{ height }} />
      ))}
    </div>
  );
}

export function Notice({ tone, icon, children, onClose }: { tone: Tone; icon?: IconName; children: ReactNode; onClose?: () => void }) {
  return (
    <div className="notice" data-tone={tone} role={tone === "bad" ? "alert" : "status"}>
      <Icon name={icon ?? (tone === "ok" ? "check" : tone === "info" || tone === "mute" ? "doc" : "warning")} size={18} />
      <div className="min-w-0 flex-1">{children}</div>
      {onClose && (
        <button type="button" onClick={onClose} aria-label="Kapat" className="-m-1 shrink-0 self-start p-1 text-[var(--muted)] hover:text-[var(--text)]">
          <Icon name="close" size={16} />
        </button>
      )}
    </div>
  );
}

export function SearchBox({
  value,
  onChange,
  onSubmit,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: (value: string) => void;
  placeholder: string;
}) {
  return (
    <form
      role="search"
      className="relative w-full sm:w-64"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit?.(value);
      }}
    >
      <Icon name="search" size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
      <input
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(event) => {
          onChange(event.target.value);
          // Kutunun çarpısı boş değerle change gönderir: liste de sıfırlanır.
          if (event.target.value === "") onSubmit?.("");
        }}
        className="input !rounded-[10px] !py-2 !pl-9 !text-[13px]"
      />
    </form>
  );
}

/** "Sayfa 3 / 12" ve ok düğmeleri. */
export function Pager({ page, pages, onGo, busy, summary }: { page: number; pages: number; onGo: (page: number) => void; busy?: boolean; summary?: ReactNode }) {
  const Btn = ({ to, icon, label, flip }: { to: number; icon: IconName; label: string; flip?: boolean }) => (
    <button type="button" aria-label={label} title={label} disabled={busy || to < 1 || to > pages || to === page} onClick={() => onGo(to)} className="btn btn-secondary btn-sm !px-2">
      <Icon name={icon} size={16} />
      {flip && <Icon name={icon} size={16} className="-ml-[18px]" />}
    </button>
  );
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] px-4 py-3 sm:px-5">
      <p className="text-[13px] text-[var(--muted)]">
        Sayfa <b className="num font-semibold text-[var(--text)]">{fmt(page)}</b> / <span className="num">{fmt(pages)}</span>
        {summary && <> · {summary}</>}
      </p>
      <div className="flex gap-1.5">
        <Btn to={1} icon="chevronLeft" label="İlk sayfa" flip />
        <Btn to={page - 1} icon="chevronLeft" label="Önceki sayfa" />
        <Btn to={page + 1} icon="chevronRight" label="Sonraki sayfa" />
        <Btn to={pages} icon="chevronRight" label="Son sayfa" flip />
      </div>
    </div>
  );
}

/** Sunucuda çizilen listeler için sayfalama: düğme yerine bağlantı. */
export function LinkPager({ page, pages, hrefFor, summary }: { page: number; pages: number; hrefFor: (page: number) => string; summary?: ReactNode }) {
  if (pages <= 1) return null;
  const link = (to: number, label: string, icon: IconName) =>
    to < 1 || to > pages ? null : (
      <a href={hrefFor(to)} className="btn btn-secondary btn-sm">
        {icon === "chevronLeft" && <Icon name={icon} size={15} />}
        {label}
        {icon === "chevronRight" && <Icon name={icon} size={15} />}
      </a>
    );
  return (
    <nav aria-label="Sayfalar" className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] px-4 py-3 sm:px-5">
      <p className="text-[13px] text-[var(--muted)]">
        Sayfa <b className="num font-semibold text-[var(--text)]">{fmt(page)}</b> / <span className="num">{fmt(pages)}</span>
        {summary && <> · {summary}</>}
      </p>
      <div className="flex gap-2">
        {link(page - 1, "Önceki", "chevronLeft")}
        {link(page + 1, "Sonraki", "chevronRight")}
      </div>
    </nav>
  );
}

/** Yönetim alt sayfalarının başlığı: geri bağlantısı, ad, açıklama. */
export function AdminPageHead({ title, note }: { title: string; note: ReactNode }) {
  return (
    <header>
      <a href="/admin" className="inline-flex items-center gap-1 text-[13px] font-semibold text-[var(--muted)] hover:text-[var(--text)]">
        <Icon name="chevronLeft" size={15} /> Yönetim
      </a>
      <h1 className="mt-2 text-[26px] font-semibold leading-tight text-[var(--text)]">{title}</h1>
      <p className="mt-1 max-w-[75ch] text-pretty text-sm leading-relaxed text-[var(--muted)]">{note}</p>
    </header>
  );
}

const TR = "Europe/Istanbul";
export const trDate = (value?: string | Date | null) => (value ? new Date(value).toLocaleDateString("tr-TR", { timeZone: TR, day: "2-digit", month: "2-digit", year: "numeric" }) : "—");
export const trDateTime = (value?: string | Date | null) =>
  value ? new Date(value).toLocaleString("tr-TR", { timeZone: TR, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
export const trTime = (value?: string | Date | null) => (value ? new Date(value).toLocaleTimeString("tr-TR", { timeZone: TR, hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—");
