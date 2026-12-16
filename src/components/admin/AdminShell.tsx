"use client";

import Link from "next/link";
import { Children, isValidElement, useEffect, useRef, useState, useTransition, type ReactElement, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/Icon";
import { fmt, Pill } from "@/components/admin/ui";

interface SectionProps {
  id: string;
  label: string;
  /** Bölüm başlığının altındaki açıklama. */
  note: string;
  icon: IconName;
  group: string;
  /** Bekleyen iş sayısı (0 ise görünmez). */
  badge?: number;
  children: ReactNode;
}

export interface AdminLink {
  href: string;
  label: string;
  icon: IconName;
  count: number;
  countId?: string;
}

/**
 * Yönetim panelinin bir bölümü. Yalnızca tanımlama taşır: AdminShell çocuğun props'unu okuyup menüyü ve içeriği çizer.
 * İçerik sunucuda üretilir; bölüm değişince gizlenir (hidden), durumu kaybolmaz.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function AdminSection(_props: SectionProps) {
  return null;
}

/** Eski bağlantılar: #admin-comments yorumların olduğu bölümü açar. */
const HASH_TO_SECTION: Record<string, string> = { "admin-comments": "mod" };

/** Panelin iskeleti: geniş ekranda solda gruplu menü, dar ekranda üstte kaydırılan sekmeler; sağda açık bölüm. */
export function AdminShell({ children, links, issueCount }: { children: ReactNode; links: AdminLink[]; issueCount: number }) {
  const sections = Children.toArray(children).filter(isValidElement) as ReactElement<SectionProps>[];
  const ids = sections.map((section) => section.props.id);
  const first = ids[0];
  const [active, setActive] = useState(first);
  const [visited, setVisited] = useState<Set<string>>(() => new Set([first]));
  const [, startTransition] = useTransition();
  const stripRef = useRef<HTMLDivElement>(null);

  function select(id: string) {
    if (!ids.includes(id)) return;
    setVisited((prev) => new Set(prev).add(id));
    startTransition(() => setActive(id));
    const url = new URL(window.location.href);
    url.searchParams.set("tab", id);
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }

  useEffect(() => {
    const hashSection = () => HASH_TO_SECTION[window.location.hash.slice(1)];
    const scrollToHash = () => window.setTimeout(() => document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: "start" }), 0);
    const start = hashSection() ?? new URLSearchParams(window.location.search).get("tab") ?? first;
    if (ids.includes(start)) {
      setActive(start);
      setVisited((prev) => new Set(prev).add(start));
    }
    if (hashSection()) scrollToHash();
    const onHash = () => {
      const target = hashSection();
      if (!target || !ids.includes(target)) return;
      select(target);
      scrollToHash();
    };
    window.addEventListener("hashchange", onHash);

    // İlk bölüm incelenirken diğerleri sırayla arka planda hazırlanır; tıklanınca bekletmeden açılır.
    const queue = ids.filter((id) => id !== start);
    let timer: number | undefined;
    const prewarm = () => {
      const next = queue.shift();
      if (!next) return;
      setVisited((prev) => new Set(prev).add(next));
      timer = window.setTimeout(prewarm, 450);
    };
    timer = window.setTimeout(prewarm, 800);

    return () => {
      window.removeEventListener("hashchange", onHash);
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Telefonda seçilen sekme görünür alana kaydırılır.
  useEffect(() => {
    const strip = stripRef.current;
    const tab = strip?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (strip && tab) strip.scrollTo({ left: tab.offsetLeft - strip.clientWidth / 2 + tab.clientWidth / 2, behavior: "smooth" });
  }, [active]);

  const groups = [...new Set(sections.map((section) => section.props.group))];
  const current = sections.find((section) => section.props.id === active) ?? sections[0];

  return (
    <div className="pb-10 lg:grid lg:grid-cols-[216px_minmax(0,1fr)] lg:gap-8">
      <aside className="hidden lg:block">
        <nav aria-label="Yönetim bölümleri" className="sticky top-32 space-y-5">
          <div className="px-3">
            <p className="font-display text-lg font-semibold text-[var(--text)]">Yönetim</p>
            <div className="mt-2">
              <Pill tone={issueCount === 0 ? "ok" : "bad"} live={issueCount === 0} dot>
                {issueCount === 0 ? "Sistem sağlıklı" : `${issueCount} sorun var`}
              </Pill>
            </div>
          </div>
          {groups.map((group) => (
            <div key={group}>
              <p className="mb-1.5 px-3 text-xs font-medium text-[var(--faint)]">{group}</p>
              <ul className="space-y-0.5">
                {sections
                  .filter((section) => section.props.group === group)
                  .map(({ props }) => {
                    const selected = props.id === active;
                    return (
                      <li key={props.id}>
                        <button
                          type="button"
                          aria-current={selected ? "page" : undefined}
                          onClick={() => select(props.id)}
                          className={`flex w-full items-center gap-3 rounded-[10px] px-3 py-2 text-left text-sm font-medium transition ${
                            selected
                              ? "bg-[var(--card)] text-[var(--text)] shadow-[inset_0_0_0_1px_var(--border)]"
                              : "text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                          }`}
                        >
                          <Icon name={props.icon} size={18} className={selected ? "text-[var(--accent)]" : ""} />
                          <span className="min-w-0 flex-1">{props.label}</span>
                          <Badge count={props.badge} />
                        </button>
                      </li>
                    );
                  })}
              </ul>
            </div>
          ))}
          <div>
            <p className="mb-1.5 px-3 text-xs font-medium text-[var(--faint)]">Sayfalar</p>
            <ul className="space-y-0.5">
              {links.map((link) => (
                <li key={link.href}>
                  <Link href={link.href} className="flex items-center gap-3 rounded-[10px] px-3 py-2 text-sm font-medium text-[var(--muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--text)]">
                    <Icon name={link.icon} size={18} />
                    <span className="min-w-0 flex-1">{link.label}</span>
                    <span id={link.countId} className="num text-xs">
                      {fmt(link.count)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </nav>
      </aside>

      <div className="min-w-0">
        <div className="mb-5 flex items-center justify-between gap-3 lg:hidden">
          <p className="font-display text-lg font-semibold text-[var(--text)]">Yönetim</p>
          <Pill tone={issueCount === 0 ? "ok" : "bad"} live={issueCount === 0} dot>
            {issueCount === 0 ? "Sistem sağlıklı" : `${issueCount} sorun var`}
          </Pill>
        </div>
        <div
          ref={stripRef}
          role="tablist"
          aria-label="Yönetim bölümleri"
          className="relative -mx-4 mb-6 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] lg:hidden [&::-webkit-scrollbar]:hidden"
        >
          {sections.map(({ props }) => {
            const selected = props.id === active;
            return (
              <button
                key={props.id}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`admin-panel-${props.id}`}
                onClick={() => select(props.id)}
                className={`flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-2 text-[13px] font-semibold transition ${
                  selected
                    ? "border-transparent bg-[var(--accent)] text-[var(--accent-ink)]"
                    : "border-[var(--border)] bg-[var(--card)] text-[var(--muted)]"
                }`}
              >
                <Icon name={props.icon} size={16} />
                {props.label}
                <Badge count={props.badge} />
              </button>
            );
          })}
        </div>

        <header className="mb-5">
          <h1 className="text-[26px] font-semibold leading-tight text-[var(--text)]">{current.props.label}</h1>
          <p className="mt-1 max-w-[70ch] text-sm leading-relaxed text-[var(--muted)]">{current.props.note}</p>
        </header>

        {sections.map(({ props }) => (
          <div key={props.id} id={`admin-panel-${props.id}`} hidden={props.id !== active} className="space-y-5">
            {visited.has(props.id) ? props.children : null}
          </div>
        ))}

        <div className="mt-8 flex flex-wrap gap-2 lg:hidden">
          {links.map((link) => (
            <Link key={link.href} href={link.href} className="btn btn-secondary btn-sm">
              <Icon name={link.icon} size={16} />
              {link.label}
              <span className="num text-[var(--muted)]">{fmt(link.count)}</span>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}

function Badge({ count }: { count?: number }) {
  if (!count) return null;
  return <span className="num rounded-full bg-[var(--pricey)] px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white">{count}</span>;
}
